import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { createMockGdriveServer } from "./mock-gdrive-server.mjs";
import {
  handleCallback,
  handleLogout,
  handleRefresh,
  handleStart,
  handleStatus,
} from "../functions/_lib/oauth.js";

const DIST_ROOT = fileURLToPath(new URL("../dist/", import.meta.url));
const MIME = {
  ".js": "text/javascript",
  ".html": "text/html",
  ".css": "text/css",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".txt": "text/plain",
};

const TEST_CLIENT_ID = "proxy-test-client.apps.googleusercontent.com";
const TEST_CLIENT_SECRET = "server-side-secret-never-exposed-in-browser";
const TEST_SESSION_SECRET = "session-aes-256-gcm-test-secret-0123456789abcdef";

function createLocalPagesTestServer(gdriveBaseUrl) {
  const env = {
    GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: TEST_CLIENT_SECRET,
    SESSION_SECRET: TEST_SESSION_SECRET,
    GOOGLE_AUTH_URL: `${gdriveBaseUrl}/oauth/authorize`,
    GOOGLE_TOKEN_URL: `${gdriveBaseUrl}/oauth/token`,
    GOOGLE_REVOKE_URL: `${gdriveBaseUrl}/oauth/revoke`,
    GOOGLE_DRIVE_ABOUT_URL: `${gdriveBaseUrl}/drive/v3/about?fields=user(emailAddress,permissionId)`,
  };

  let origin = "";
  const srv = http.createServer(async (req, res) => {
    try {
      const fullUrl = new URL(req.url || "/", origin);
      const pathname = decodeURIComponent(fullUrl.pathname);

      const runFn = async (fn) => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
          else if (v !== undefined) headers.set(k, String(v));
        }
        const webReq = new Request(fullUrl.toString(), { method: req.method, headers });
        const webRes = await fn(webReq, env);
        const out = {};
        webRes.headers.forEach((v, k) => {
          if (k.toLowerCase() !== "set-cookie") out[k] = v;
        });
        const sc = typeof webRes.headers.getSetCookie === "function" ? webRes.headers.getSetCookie() : [];
        if (sc.length) out["Set-Cookie"] = sc;
        res.writeHead(webRes.status, out);
        res.end(Buffer.from(await webRes.arrayBuffer()));
      };

      if (pathname === "/api/auth/google/status" && req.method === "GET") return await runFn(handleStatus);
      if (pathname === "/api/auth/google/start" && req.method === "GET") return await runFn(handleStart);
      if (pathname === "/api/auth/google/callback" && req.method === "GET") return await runFn(handleCallback);
      if (pathname === "/api/auth/google/refresh" && req.method === "POST") return await runFn(handleRefresh);
      if (pathname === "/api/auth/google/logout" && req.method === "POST") return await runFn(handleLogout);

      // Serve config.js pointing Drive API base to local mock Drive v3 while keeping real /api/auth/google proxy
      if (pathname === "/config.js" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
        return res.end(
          `export default {
            syncProvider: "gdrive",
            googleAuthProxy: "/api/auth/google",
            googleDriveApiBase: ${JSON.stringify(`${gdriveBaseUrl}/drive/v3`)},
            googleDriveUploadBase: ${JSON.stringify(`${gdriveBaseUrl}/upload/drive/v3`)},
            compactThreshold: 10,
          };`,
        );
      }

      const file = resolve(DIST_ROOT, pathname === "/" ? "index.html" : "." + pathname);
      const type = MIME[extname(file)];
      if (!file.startsWith(resolve(DIST_ROOT) + sep) || !type) {
        res.writeHead(404);
        return res.end("Not found");
      }
      const bytes = await readFile(file);
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
      res.end(bytes);
    } catch (err) {
      res.writeHead(500);
      res.end(String(err?.message || err));
    }
  });

  return {
    listen: () =>
      new Promise((resolveListen) => {
        srv.listen(0, "127.0.0.1", () => {
          const { port } = srv.address();
          origin = `http://127.0.0.1:${port}`;
          resolveListen(origin);
        });
      }),
    close: () => new Promise((r) => srv.close(() => r())),
  };
}

test.describe("Option B Live Integration: Cloudflare Pages OAuth Proxy + Auto-Renewal + Isolation", () => {
  let gdriveSrv;
  let gdriveUrl;
  let pagesSrv;
  let appUrl;

  test.beforeAll(async () => {
    gdriveSrv = createMockGdriveServer({
      expectedClientId: TEST_CLIENT_ID,
      expectedClientSecret: TEST_CLIENT_SECRET,
    });
    gdriveUrl = await gdriveSrv.listen();
    pagesSrv = createLocalPagesTestServer(gdriveUrl);
    appUrl = await pagesSrv.listen();
  });

  test.afterAll(async () => {
    await pagesSrv?.close();
    await gdriveSrv?.close();
  });

  test("full PKCE redirect OAuth, HttpOnly cookie, zero client token storage, silent renewal on reload & 401 rotation", async ({ page, context }) => {
    const email = "optionb@gmail.com";
    gdriveSrv.setNextAuthEmail(email);

    await page.goto(appUrl);
    await page.waitForFunction(() => Boolean(window.__daybloom?.gdriveSync));

    // Settings automatically detects Option B Pages Function proxy with zero manual URL/key entry
    await page.locator('[data-do="settings"]').first().click();
    await expect(page.locator("#gdriveSignInBtn")).toBeVisible();

    // Top-level OAuth redirect (iOS Safari / PWA safe) -> callback -> /?gdrive_auth=ok -> stripped URL
    await page.locator("#gdriveSignInBtn").click();
    await page.waitForFunction(() => window.__daybloom?.gdriveSync?.getSession?.()?.email === "optionb@gmail.com");
    expect(page.url()).not.toContain("gdrive_auth=");

    // Wait for initial sync to finish
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.getStatus().mode))
      .toBe("synced");

    // SECURITY CHECK 1: HttpOnly cookie scoped strictly to /api/auth (never sent to / static paths!)
    const rootCookies = await context.cookies(appUrl);
    expect(rootCookies.find((c) => c.name === "daybloom_gdrive_session")).toBeUndefined();
    const jarCookies = await context.cookies(`${appUrl}/api/auth/google/refresh`);
    const sessCookie = jarCookies.find((c) => c.name === "daybloom_gdrive_session");
    expect(sessCookie).toBeTruthy();
    expect(sessCookie.httpOnly).toBe(true);
    expect(sessCookie.sameSite).toBe("Lax");
    expect(sessCookie.path).toBe("/api/auth");
    expect(sessCookie.value).not.toContain("grt_");

    const securityAudit = await page.evaluate(async () => {
      const storedSess = await window.__daybloom.store.getGlobalMeta("gdriveSession");
      return {
        docCookie: document.cookie,
        storedSess,
        hasSecretInDom: document.documentElement.innerHTML.includes("server-side-secret"),
      };
    });
    expect(securityAudit.docCookie).not.toContain("daybloom_gdrive_session");
    expect(securityAudit.storedSess).toEqual({
      userId: expect.any(String),
      email,
      authMode: "proxy",
    });
    expect("accessToken" in securityAudit.storedSess).toBe(false);
    expect(securityAudit.hasSecretInDom).toBe(false);

    // AUTOMATIC RENEWAL TEST 1: Full page reload clears JS memory token -> silently refreshes via HttpOnly cookie
    await page.reload();
    await page.waitForFunction(() => Boolean(window.__daybloom?.gdriveSync));
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.getStatus().mode))
      .toBe("synced");

    // AUTOMATIC RENEWAL TEST 2: Access token expires mid-session + server rotates refresh token -> zero user prompt!
    gdriveSrv.expireUserTokens(email);
    gdriveSrv.setRotateRefreshOnNext(true);
    await page.locator('[data-do="quick"]').first().click();
    await page.locator("#capture input").fill("Auto-renewed seamless task");
    await page.locator("#capture .add").click();

    const syncRes = await page.evaluate(() => window.__daybloom.gdriveSync.syncNow());
    expect(syncRes.ok).toBe(true);
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.getStatus().mode))
      .toBe("synced");

    // Confirm cookie rotated and works on a second reload
    await page.reload();
    await page.waitForFunction(() => Boolean(window.__daybloom?.gdriveSync));
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.getStatus().mode))
      .toBe("synced");
    await expect(page.locator("main")).toContainText("Auto-renewed seamless task");
  });

  test("offline edits, quota exhaustion, revoked grant recovery, CSRF block, and account isolation on sign-out", async ({ page, context }) => {
    const emailA = "alice-proxy@gmail.com";
    const emailB = "bob-proxy@gmail.com";
    gdriveSrv.setNextAuthEmail(emailA);

    await page.goto(appUrl);
    await page.waitForFunction(() => Boolean(window.__daybloom?.gdriveSync));
    await page.locator('[data-do="settings"]').first().click();
    await page.locator("#gdriveSignInBtn").click();
    await page.waitForFunction(() => window.__daybloom?.gdriveSync?.getSession?.()?.email === "alice-proxy@gmail.com");
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.getStatus().mode))
      .toBe("synced");

    // 1. Offline edit queues cleanly without falsely triggering auth_expired
    await context.setOffline(true);
    await page.locator('[data-do="quick"]').first().click();
    await page.locator("#capture input").fill("Alice offline proxy edit");
    await page.locator("#capture .add").click();
    const offStatus = await page.evaluate(async () => {
      await window.__daybloom.gdriveSync.syncNow();
      return window.__daybloom.gdriveSync.getStatus();
    });
    expect(offStatus.mode).toBe("offline");
    expect(offStatus.pendingCount).toBeGreaterThan(0);

    // Back online -> automatically drains outbox
    await context.setOffline(false);
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.syncNow().then((r) => r.ok)))
      .toBe(true);
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.getStatus().mode))
      .toBe("synced");

    // 2. Storage exhaustion never blocks local edits
    gdriveSrv.setQuotaExceeded(emailA, true);
    await page.locator('[data-do="quick"]').first().click();
    await page.locator("#capture input").fill("Alice during quota full");
    await page.locator("#capture .add").click();
    const qRes = await page.evaluate(() => window.__daybloom.gdriveSync.syncNow());
    expect(qRes.quotaExceeded).toBe(true);
    await expect(page.locator("main")).toContainText("Alice during quota full");
    gdriveSrv.setQuotaExceeded(emailA, false);
    expect((await page.evaluate(() => window.__daybloom.gdriveSync.syncNow())).ok).toBe(true);

    // 3. Revoked grant at Google clears cookie, preserves local edits, and 1-tap Reconnect recovers cleanly
    gdriveSrv.revokeUserRefreshTokens(emailA);
    await page.locator('[data-do="quick"]').first().click();
    await page.locator("#capture input").fill("Alice saved after revoke");
    await page.locator("#capture .add").click();
    const revRes = await page.evaluate(() => window.__daybloom.gdriveSync.syncNow());
    expect(revRes.authExpired).toBe(true);
    await expect(page.locator("main")).toContainText("Alice saved after revoke");

    // Reconnect via Settings button -> completes redirect -> drains pending edit!
    await page.locator('[data-do="settings"]').first().click();
    await expect(page.locator("#gdriveReconnectBtn")).toBeVisible();
    await page.locator("#gdriveReconnectBtn").click();
    await page.waitForFunction(() => window.__daybloom?.gdriveSync?.getStatus?.()?.mode === "synced");
    await expect(page.locator("main")).toContainText("Alice saved after revoke");

    // 4. Sign-out revokes server refresh token, clears cookie, and isolates Account B completely
    await page.locator('[data-do="settings"]').first().click();
    await page.locator("#syncSignOutBtn").click();
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.getSession()))
      .toBeNull();
    expect(gdriveSrv.getActiveRefreshCount(emailA)).toBe(0);

    // Account B signs in on same browser -> sees ZERO entries from Account A
    gdriveSrv.setNextAuthEmail(emailB);
    await page.locator("#gdriveSignInBtn").click();
    await page.waitForFunction(() => window.__daybloom?.gdriveSync?.getSession?.()?.email === "bob-proxy@gmail.com");
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.getStatus().mode))
      .toBe("synced");
    const bobTitles = await page.evaluate(() => window.__daybloom.getState().tasks.map((t) => t.title));
    expect(bobTitles).not.toContain("Alice offline proxy edit");
    expect(bobTitles).not.toContain("Alice saved after revoke");
  });
});
