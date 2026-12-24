// Daybloom — Stateless Cloudflare Pages Function Google OAuth2 Proxy (Option B)
// - Keeps GOOGLE_CLIENT_SECRET and Google refresh_token strictly server-side
// - Seals refresh tokens inside an AES-256-GCM encrypted HttpOnly cookie (zero DB needed)
// - Enforces PKCE (S256), CSRF state verification, same-origin checks, and minimum scope:
//   https://www.googleapis.com/auth/drive.appdata ONLY.

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";

const SESSION_COOKIE = "daybloom_gdrive_session";
const TX_COOKIE = "daybloom_oauth_tx";
const SESSION_MAX_AGE = 60 * 60 * 24 * 180; // 180 days
const TX_MAX_AGE = 60 * 10; // 10 minutes

const DEFAULT_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const DEFAULT_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const DEFAULT_ABOUT_URL = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private, max-age=0",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
  Vary: "Origin, Cookie",
};

function toBase64Url(bytes) {
  let bin = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str) {
  const clean = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const bin = atob(clean + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomToken(numBytes = 24) {
  const buf = new Uint8Array(numBytes);
  crypto.getRandomValues(buf);
  return toBase64Url(buf);
}

function constantTimeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

async function deriveAesKey(secret) {
  const raw = new TextEncoder().encode(`daybloom-v1-oauth:${String(secret || "")}`);
  const hash = await crypto.subtle.digest("SHA-256", raw);
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function sealPayload(obj, secret) {
  if (!secret || String(secret).length < 16) {
    throw new Error("SESSION_SECRET must be at least 16 characters");
  }
  const key = await deriveAesKey(secret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plain = new TextEncoder().encode(JSON.stringify(obj));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  const combined = new Uint8Array(iv.length + cipher.length);
  combined.set(iv, 0);
  combined.set(cipher, iv.length);
  return toBase64Url(combined);
}

export async function unsealPayload(token, secret) {
  if (!token || !secret || String(secret).length < 16) return null;
  try {
    const combined = fromBase64Url(token);
    if (combined.length < 13) return null;
    const iv = combined.subarray(0, 12);
    const cipher = combined.subarray(12);
    const key = await deriveAesKey(secret);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader) {
  const out = {};
  for (const part of String(cookieHeader || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (name) out[name] = val;
  }
  return out;
}

function buildCookie(name, value, { maxAge, secure, path = "/api/auth" }) {
  const attrs = [
    `${name}=${value}`,
    `Path=${path}`,
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
  ];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

function isSecureOrigin(url) {
  return url.protocol === "https:";
}

function isSameOriginPost(request, reqUrl) {
  const origin = request.headers.get("origin");
  if (origin) return origin === reqUrl.origin;
  const fetchSite = (request.headers.get("sec-fetch-site") || "").toLowerCase();
  if (fetchSite) return fetchSite === "same-origin";
  // Allow non-browser/direct same-host calls only on loopback test origins
  return reqUrl.hostname === "127.0.0.1" || reqUrl.hostname === "localhost";
}

function jsonResponse(status, obj, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...NO_STORE_HEADERS,
    ...extraHeaders,
  });
  return new Response(JSON.stringify(obj), { status, headers });
}

function getEnvConfig(env = {}) {
  const clientId = String(env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || "").trim();
  const sessionSecret = String(env.SESSION_SECRET || "").trim();
  const configured = Boolean(clientId && clientSecret && sessionSecret.length >= 16);
  return {
    configured,
    clientId,
    clientSecret,
    sessionSecret,
    authUrl: String(env.GOOGLE_AUTH_URL || DEFAULT_AUTH_URL).trim(),
    tokenUrl: String(env.GOOGLE_TOKEN_URL || DEFAULT_TOKEN_URL).trim(),
    revokeUrl: String(env.GOOGLE_REVOKE_URL || DEFAULT_REVOKE_URL).trim(),
    aboutUrl: String(env.GOOGLE_DRIVE_ABOUT_URL || DEFAULT_ABOUT_URL).trim(),
  };
}

async function createPkceChallenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return toBase64Url(digest);
}

export async function handleStatus(request, env) {
  const cfg = getEnvConfig(env);
  if (!cfg.configured) {
    return jsonResponse(200, { configured: false, authenticated: false, user: null });
  }
  const cookies = parseCookies(request.headers.get("cookie"));
  const sess = await unsealPayload(cookies[SESSION_COOKIE], cfg.sessionSecret);
  if (!sess?.refreshToken || !sess?.userId) {
    return jsonResponse(200, { configured: true, authenticated: false, user: null });
  }
  return jsonResponse(200, {
    configured: true,
    authenticated: true,
    user: { userId: sess.userId, email: sess.email || "" },
  });
}

export async function handleStart(request, env) {
  const reqUrl = new URL(request.url);
  const cfg = getEnvConfig(env);
  if (!cfg.configured) {
    return jsonResponse(503, {
      ok: false,
      code: "NOT_CONFIGURED",
      error: "Google Drive sync proxy is not configured on this server.",
    });
  }

  const state = randomToken(24);
  const codeVerifier = randomToken(32);
  const codeChallenge = await createPkceChallenge(codeVerifier);
  const redirectUri = `${reqUrl.origin}/api/auth/google/callback`;

  const txToken = await sealPayload(
    { state, codeVerifier, redirectUri, ts: Date.now() },
    cfg.sessionSecret,
  );

  const authTarget = new URL(cfg.authUrl);
  authTarget.searchParams.set("client_id", cfg.clientId);
  authTarget.searchParams.set("redirect_uri", redirectUri);
  authTarget.searchParams.set("response_type", "code");
  authTarget.searchParams.set("scope", DRIVE_SCOPE);
  authTarget.searchParams.set("access_type", "offline");
  authTarget.searchParams.set("prompt", "consent select_account");
  authTarget.searchParams.set("include_granted_scopes", "false");
  authTarget.searchParams.set("code_challenge", codeChallenge);
  authTarget.searchParams.set("code_challenge_method", "S256");
  authTarget.searchParams.set("state", state);

  const headers = new Headers({
    Location: authTarget.toString(),
    ...NO_STORE_HEADERS,
  });
  headers.append(
    "Set-Cookie",
    buildCookie(TX_COOKIE, txToken, { maxAge: TX_MAX_AGE, secure: isSecureOrigin(reqUrl) }),
  );
  return new Response(null, { status: 302, headers });
}

export async function handleCallback(request, env) {
  const reqUrl = new URL(request.url);
  const cfg = getEnvConfig(env);
  const secure = isSecureOrigin(reqUrl);

  const redirectWithResult = (statusParam, reason = "", sessionCookieValue = null) => {
    const dest = new URL("/", reqUrl.origin);
    dest.searchParams.set("gdrive_auth", statusParam);
    if (reason) dest.searchParams.set("reason", reason);
    const headers = new Headers({
      Location: dest.toString(),
      ...NO_STORE_HEADERS,
    });
    // Always clear one-time transaction cookie
    headers.append("Set-Cookie", buildCookie(TX_COOKIE, "", { maxAge: 0, secure }));
    if (sessionCookieValue) {
      headers.append(
        "Set-Cookie",
        buildCookie(SESSION_COOKIE, sessionCookieValue, { maxAge: SESSION_MAX_AGE, secure }),
      );
    }
    return new Response(null, { status: 302, headers });
  };

  if (!cfg.configured) return redirectWithResult("error", "not_configured");

  const oauthErr = reqUrl.searchParams.get("error");
  if (oauthErr) return redirectWithResult("cancelled", oauthErr);

  const code = reqUrl.searchParams.get("code") || "";
  const state = reqUrl.searchParams.get("state") || "";
  if (!code || !state) return redirectWithResult("error", "missing_params");

  const cookies = parseCookies(request.headers.get("cookie"));
  const tx = await unsealPayload(cookies[TX_COOKIE], cfg.sessionSecret);
  if (!tx || !constantTimeEqual(tx.state, state) || Date.now() - Number(tx.ts || 0) > TX_MAX_AGE * 1000) {
    return redirectWithResult("error", "invalid_state");
  }

  try {
    const form = new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: tx.redirectUri,
      grant_type: "authorization_code",
      code_verifier: tx.codeVerifier,
    });
    const tokRes = await fetch(cfg.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const tokData = await tokRes.json().catch(() => ({}));
    if (!tokRes.ok || !tokData.access_token) {
      return redirectWithResult("error", "token_exchange_failed");
    }

    // Reuse existing refresh token if Google omitted refresh_token on re-consent
    const existingSess = await unsealPayload(cookies[SESSION_COOKIE], cfg.sessionSecret);
    const refreshToken = tokData.refresh_token || existingSess?.refreshToken || "";
    if (!refreshToken) {
      return redirectWithResult("error", "missing_refresh_token");
    }

    // Identify user strictly via drive.appdata scope (zero extra email/profile scopes)
    const aboutRes = await fetch(cfg.aboutUrl, {
      headers: { Authorization: `Bearer ${tokData.access_token}` },
    });
    const aboutData = await aboutRes.json().catch(() => ({}));
    if (!aboutRes.ok || !aboutData?.user) {
      return redirectWithResult("error", "profile_lookup_failed");
    }
    const userId = String(aboutData.user.permissionId || aboutData.user.emailAddress || "");
    const email = String(aboutData.user.emailAddress || "");
    if (!userId) return redirectWithResult("error", "missing_user_id");

    const sealedSession = await sealPayload(
      { refreshToken, userId, email, issuedAt: Date.now() },
      cfg.sessionSecret,
    );
    return redirectWithResult("ok", "", sealedSession);
  } catch {
    return redirectWithResult("error", "upstream_unavailable");
  }
}

export async function handleRefresh(request, env) {
  const reqUrl = new URL(request.url);
  if (!isSameOriginPost(request, reqUrl)) {
    return jsonResponse(403, { ok: false, code: "FORBIDDEN_ORIGIN", error: "Cross-origin request blocked." });
  }
  const cfg = getEnvConfig(env);
  if (!cfg.configured) {
    return jsonResponse(503, { ok: false, code: "NOT_CONFIGURED", error: "Google Drive proxy not configured." });
  }

  const secure = isSecureOrigin(reqUrl);
  const cookies = parseCookies(request.headers.get("cookie"));
  const sess = await unsealPayload(cookies[SESSION_COOKIE], cfg.sessionSecret);
  if (!sess?.refreshToken || !sess?.userId) {
    return jsonResponse(401, { ok: false, code: "NO_SESSION", error: "Not signed in to Google Drive." });
  }

  try {
    const form = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: sess.refreshToken,
      grant_type: "refresh_token",
    });
    const tokRes = await fetch(cfg.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const tokData = await tokRes.json().catch(() => ({}));

    if (!tokRes.ok || !tokData.access_token) {
      const errCode = String(tokData.error || "");
      if (tokRes.status === 400 || tokRes.status === 401 || errCode === "invalid_grant") {
        // Authorization revoked or expired in Testing mode — clear dead cookie so client shows Reconnect
        const headers = new Headers({
          "Content-Type": "application/json; charset=utf-8",
          ...NO_STORE_HEADERS,
        });
        headers.append("Set-Cookie", buildCookie(SESSION_COOKIE, "", { maxAge: 0, secure }));
        return new Response(
          JSON.stringify({
            ok: false,
            code: "AUTH_REVOKED",
            error: "Google Drive authorization expired. Reconnect to resume syncing.",
          }),
          { status: 401, headers },
        );
      }
      // Transient upstream error — DO NOT clear cookie!
      return jsonResponse(502, {
        ok: false,
        code: "UPSTREAM_ERROR",
        error: "Google authentication service temporarily unavailable.",
      });
    }

    const headers = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      ...NO_STORE_HEADERS,
    });
    // If Google rotated refresh_token, seamlessly re-seal the HttpOnly cookie
    if (tokData.refresh_token && tokData.refresh_token !== sess.refreshToken) {
      const rotated = await sealPayload(
        { ...sess, refreshToken: tokData.refresh_token, rotatedAt: Date.now() },
        cfg.sessionSecret,
      );
      headers.append(
        "Set-Cookie",
        buildCookie(SESSION_COOKIE, rotated, { maxAge: SESSION_MAX_AGE, secure }),
      );
    }

    return new Response(
      JSON.stringify({
        ok: true,
        access_token: tokData.access_token,
        expires_in: Number(tokData.expires_in || 3600),
        user: { userId: sess.userId, email: sess.email || "" },
      }),
      { status: 200, headers },
    );
  } catch {
    return jsonResponse(502, {
      ok: false,
      code: "UPSTREAM_ERROR",
      error: "Could not reach Google authentication servers.",
    });
  }
}

export async function handleLogout(request, env) {
  const reqUrl = new URL(request.url);
  if (!isSameOriginPost(request, reqUrl)) {
    return jsonResponse(403, { ok: false, code: "FORBIDDEN_ORIGIN", error: "Cross-origin request blocked." });
  }
  const cfg = getEnvConfig(env);
  const secure = isSecureOrigin(reqUrl);
  const cookies = parseCookies(request.headers.get("cookie"));

  if (cfg.configured && cookies[SESSION_COOKIE]) {
    const sess = await unsealPayload(cookies[SESSION_COOKIE], cfg.sessionSecret);
    if (sess?.refreshToken) {
      // Best-effort token revocation at Google so signed-out cookie cannot be reused
      try {
        await fetch(cfg.revokeUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: sess.refreshToken }).toString(),
        });
      } catch {
        // Proceed with local cookie clearing even if Google revoke endpoint is unreachable
      }
    }
  }

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...NO_STORE_HEADERS,
  });
  headers.append("Set-Cookie", buildCookie(SESSION_COOKIE, "", { maxAge: 0, secure }));
  headers.append("Set-Cookie", buildCookie(TX_COOKIE, "", { maxAge: 0, secure }));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
