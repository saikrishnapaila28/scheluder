// Daybloom — User-Owned Google Drive `appDataFolder` Sync Engine (Option B: Proxy + Automatic Renewal)
// Stores compressed, versioned snapshots + immutable per-device operation logs +
// separate compressed vision photos strictly inside the user's private Drive appDataFolder.
//
// Security & Privacy:
// - Requests ONLY the minimum scope: https://www.googleapis.com/auth/drive.appdata
// - Option B (default in production): Cloudflare Pages Function OAuth Proxy holds GOOGLE_CLIENT_SECRET
//   and seals Google refresh tokens inside an AES-256-GCM HttpOnly cookie. Short-lived access tokens
//   live strictly in JS memory and renew automatically across Android, iOS, iPadOS, and desktop.
// - Never blocks local offline planner access on expired auth (401), quota exhaustion (403),
//   rate limits (429), or network loss. Pending ops remain safely queued in IndexedDB.

import { hydrateState, uid } from "./model.js";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const DEFAULT_DRIVE_BASE = "https://www.googleapis.com/drive/v3";
const DEFAULT_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const DEFAULT_AUTH_PROXY = "/api/auth/google";
const COMPACT_OP_THRESHOLD = 20;
const RETAIN_SNAPSHOTS = 2;

function isAllowedApiBase(urlStr) {
  try {
    const u = new URL(urlStr, typeof location !== "undefined" ? location.origin : "https://localhost");
    if (u.protocol === "https:") return true;
    return (
      u.protocol === "http:" &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

export async function gzipJson(obj) {
  const rawBytes = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream === "undefined") {
    return { bytes: rawBytes, gzipped: false, mime: "application/json" };
  }
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  writer.write(rawBytes);
  writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return { bytes: new Uint8Array(buf), gzipped: true, mime: "application/gzip" };
}

export async function gunzipJson(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const looksGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (looksGzip && typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("gzip");
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const text = await new Response(ds.readable).text();
    return JSON.parse(text);
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function buildMultipartRelated(metadataObj, contentBytes, contentType) {
  const boundary = `daybloom_${uid()}_${Date.now().toString(36)}`;
  const enc = new TextEncoder();
  const part1 = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadataObj)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
  );
  const tail = enc.encode(`\r\n--${boundary}--`);
  const out = new Uint8Array(part1.length + contentBytes.length + tail.length);
  out.set(part1, 0);
  out.set(contentBytes, part1.length);
  out.set(tail, part1.length + contentBytes.length);
  return {
    body: out,
    contentType: `multipart/related; boundary=${boundary}`,
  };
}

function loadGisScript() {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser required"));
  if (window.google?.accounts?.oauth2?.initTokenClient) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-daybloom-gis="1"]');
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Could not load Google Sign-In")));
      return;
    }
    const sc = document.createElement("script");
    sc.src = "https://accounts.google.com/gsi/client";
    sc.async = true;
    sc.defer = true;
    sc.dataset.daybloomGis = "1";
    sc.onload = () => resolve();
    sc.onerror = () => reject(new Error("Could not load Google Sign-In"));
    document.head.append(sc);
  });
}

function parseSnapshotFile(file) {
  const m = /^snapshot-v(\d+)-([a-z0-9_-]+)-([a-z0-9_-]+)\.json(\.gz)?$/i.exec(file.name || "");
  if (!m) return null;
  return {
    id: file.id,
    name: file.name,
    lamport: Number(m[1]) || 0,
    deviceId: m[2],
    snapId: m[3],
    gzipped: Boolean(m[4]),
    size: Number(file.size || 0),
    modifiedTime: file.modifiedTime || "",
  };
}

function parseOpFile(file) {
  const m = /^ops-v(\d+)-([a-z0-9_-]+)-([a-z0-9_-]+)\.json(\.gz)?$/i.exec(file.name || "");
  if (!m) return null;
  return {
    id: file.id,
    name: file.name,
    lamport: Number(m[1]) || 0,
    deviceId: m[2],
    batchId: m[3],
    gzipped: Boolean(m[4]),
    size: Number(file.size || 0),
    modifiedTime: file.modifiedTime || "",
  };
}

function parsePhotoFile(file) {
  const m = /^photo-([a-z0-9_-]+)\.(webp|png|jpg|jpeg)$/i.exec(file.name || "");
  if (!m) return null;
  return {
    id: file.id,
    name: file.name,
    photoId: m[1],
    ext: m[2].toLowerCase(),
    size: Number(file.size || 0),
  };
}

export function createGoogleDriveSyncEngine({
  store,
  summarizeLocalData,
  mergeStates,
  notify = () => {},
  onStatusChange = () => {},
  onStatePulled = () => {},
  promptMergeChoice = async () => "merge",
  canActivateProvider = async () => ({ ok: true }),
  onProviderActivated = async () => {},
  onProviderDeactivated = async () => {},
} = {}) {
  let config = null; // { authMode: "proxy"|"gis"|"mock", authProxyBase, googleClientId, apiBase, uploadBase, mockAuthUrl, compactThreshold }
  let session = null; // { userId, email, authMode, accessToken? (only for gis/mock), expiresAt? }
  // In Option B proxy mode, access tokens are held strictly in memory (never written to IndexedDB)
  let memAccessToken = "";
  let memTokenExpiresAt = 0;
  let refreshInFlight = null;
  let deviceId = "";
  let status = {
    provider: "gdrive",
    mode: "local", // local | offline | syncing | synced | pending | auth_expired | quota_exceeded | error
    email: "",
    userId: "",
    pendingCount: 0,
    lastSyncAt: 0,
    lastError: "",
    conflicts: [],
    storageBytes: 0,
    driveQuota: null,
  };
  let syncing = false;
  let syncQueued = false;
  let inFlightPromise = null;
  let retryDelayMs = 1500;
  let retryTimer = 0;
  let debounceTimer = 0;
  let lastFocusSync = 0;
  let destroyed = false;

  const setStatus = (patch) => {
    status = { ...status, ...patch };
    onStatusChange({ ...status });
  };

  async function ensureDeviceId() {
    if (deviceId) return deviceId;
    const saved = await store.getGlobalMeta("deviceId");
    if (typeof saved === "string" && saved.length >= 6) {
      deviceId = saved;
      return deviceId;
    }
    deviceId = `dev_${uid()}`;
    await store.setGlobalMeta("deviceId", deviceId);
    return deviceId;
  }

  async function refreshPendingCount() {
    const scope = store.getScope();
    if (!scope || !scope.startsWith("gdrive:")) {
      setStatus({ pendingCount: 0 });
      return 0;
    }
    const pending = await store.getOutboxOps(scope, 200);
    setStatus({ pendingCount: pending.length });
    return pending.length;
  }

  async function probeAuthProxy(proxyBase) {
    if (typeof fetch === "undefined" || (typeof navigator !== "undefined" && !navigator.onLine)) {
      return { reachable: false, configured: false };
    }
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 2500) : 0;
    try {
      const res = await fetch(`${proxyBase}/status`, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        signal: ctrl?.signal,
      });
      if (!res.ok) return { reachable: true, configured: false };
      const data = await res.json().catch(() => ({}));
      return {
        reachable: true,
        configured: Boolean(data?.configured),
        authenticated: Boolean(data?.authenticated),
        user: data?.user || null,
      };
    } catch {
      return { reachable: false, configured: false };
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadConfig() {
    let raw = null;
    if (
      typeof window !== "undefined" &&
      (window.__DAYBLOOM_CONFIG__?.googleClientId || window.__DAYBLOOM_CONFIG__?.googleAuthProxy)
    ) {
      raw = window.__DAYBLOOM_CONFIG__;
    }
    if (!raw) {
      const saved = await store.getGlobalMeta("gdriveConfig");
      if (saved?.googleClientId || saved?.googleAuthProxy) raw = saved;
    }
    if (!raw) {
      try {
        const mod = await import("./config.js");
        if (mod?.default) raw = mod.default;
      } catch {}
    }

    const apiBase = String(raw?.googleDriveApiBase || DEFAULT_DRIVE_BASE).trim().replace(/\/+$/, "");
    const uploadBase = String(raw?.googleDriveUploadBase || DEFAULT_UPLOAD_BASE).trim().replace(/\/+$/, "");
    const compactThreshold = Math.max(2, Number(raw?.compactThreshold) || COMPACT_OP_THRESHOLD);

    if (!isAllowedApiBase(apiBase) || !isAllowedApiBase(uploadBase)) {
      config = null;
      return null;
    }

    // 1. Explicit mock or GIS client ID overrides (used by tests or pure static SPA setups)
    const cleanCid =
      raw?.googleClientId && !String(raw.googleClientId).includes("YOUR_GOOGLE_CLIENT_ID")
        ? String(raw.googleClientId).trim()
        : "";
    const mockAuthUrl = raw?.googleMockAuthUrl ? String(raw.googleMockAuthUrl).trim().replace(/\/+$/, "") : "";

    if (mockAuthUrl && cleanCid && isAllowedApiBase(mockAuthUrl)) {
      config = {
        authMode: "mock",
        authProxyBase: "",
        googleClientId: cleanCid,
        apiBase,
        uploadBase,
        mockAuthUrl,
        compactThreshold,
      };
      return config;
    }

    // 2. Option B: Cloudflare Pages Function OAuth Refresh Proxy (preferred production mode)
    const proxyBase = String(raw?.googleAuthProxy || DEFAULT_AUTH_PROXY).trim().replace(/\/+$/, "");
    if (proxyBase && isAllowedApiBase(proxyBase)) {
      const probe = await probeAuthProxy(proxyBase);
      const savedSess = await store.getGlobalMeta("gdriveSession");
      if (probe.configured || (!probe.reachable && savedSess?.authMode === "proxy")) {
        config = {
          authMode: "proxy",
          authProxyBase: proxyBase,
          googleClientId: cleanCid,
          apiBase,
          uploadBase,
          mockAuthUrl: "",
          compactThreshold,
        };
        return config;
      }
    }

    // 3. Fallback: direct browser GIS client ID (Option A) if explicitly provided
    if (cleanCid) {
      config = {
        authMode: "gis",
        authProxyBase: "",
        googleClientId: cleanCid,
        apiBase,
        uploadBase,
        mockAuthUrl: "",
        compactThreshold,
      };
      return config;
    }

    config = null;
    return null;
  }

  async function saveRuntimeConfig(nextRaw) {
    if (!nextRaw || (!nextRaw.googleClientId && !nextRaw.googleAuthProxy)) {
      await store.setGlobalMeta("gdriveConfig", null);
      await loadConfig();
      if (!config) setStatus({ mode: "local", lastError: "" });
      return { ok: true, cleared: true };
    }
    const apiBase = String(nextRaw.googleDriveApiBase || DEFAULT_DRIVE_BASE).trim().replace(/\/+$/, "");
    const uploadBase = String(nextRaw.googleDriveUploadBase || DEFAULT_UPLOAD_BASE).trim().replace(/\/+$/, "");
    if (!isAllowedApiBase(apiBase) || !isAllowedApiBase(uploadBase)) {
      return { ok: false, error: "Enter valid HTTPS Google Drive API URLs." };
    }
    const nextCfg = {
      googleClientId: String(nextRaw.googleClientId || "").trim(),
      googleAuthProxy: String(nextRaw.googleAuthProxy || "").trim().replace(/\/+$/, ""),
      googleDriveApiBase: apiBase,
      googleDriveUploadBase: uploadBase,
      googleMockAuthUrl: nextRaw.googleMockAuthUrl ? String(nextRaw.googleMockAuthUrl).trim().replace(/\/+$/, "") : "",
      compactThreshold: Math.max(2, Number(nextRaw.compactThreshold) || COMPACT_OP_THRESHOLD),
    };
    await store.setGlobalMeta("gdriveConfig", nextCfg);
    await loadConfig();
    return { ok: true, config };
  }

  async function saveSession(nextSess) {
    session = nextSess || null;
    if (!session) {
      memAccessToken = "";
      memTokenExpiresAt = 0;
      await store.setGlobalMeta("gdriveSession", null);
      return;
    }
    if (session.authMode === "proxy") {
      // Never persist bearer access tokens in IndexedDB for proxy sessions; refresh cookie is HttpOnly server-side
      const persisted = {
        userId: session.userId,
        email: session.email || "",
        authMode: "proxy",
      };
      await store.setGlobalMeta("gdriveSession", persisted);
    } else {
      await store.setGlobalMeta("gdriveSession", session);
    }
  }

  function currentAccessToken() {
    if (config?.authMode === "proxy" || session?.authMode === "proxy") {
      return memAccessToken;
    }
    return session?.accessToken || "";
  }

  function isTokenExpired() {
    const nowSec = Math.floor(Date.now() / 1000);
    if (config?.authMode === "proxy" || session?.authMode === "proxy") {
      return !memAccessToken || !memTokenExpiresAt || memTokenExpiresAt - nowSec <= 90;
    }
    if (!session?.accessToken) return true;
    return Boolean(session.expiresAt && session.expiresAt - nowSec <= 30);
  }

  async function ensureProxyAccessToken({ force = false } = {}) {
    if (!config || config.authMode !== "proxy") {
      return { ok: false, error: "Proxy mode not active" };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (!force && memAccessToken && memTokenExpiresAt - nowSec > 90) {
      return { ok: true, accessToken: memAccessToken, user: session ? { userId: session.userId, email: session.email } : null };
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return { ok: false, offline: true, transient: true, error: "Offline — pending edits stay safe locally." };
    }
    if (refreshInFlight) return refreshInFlight;

    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${config.authProxyBase}/refresh`, {
          method: "POST",
          credentials: "include",
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.ok && data.access_token) {
          memAccessToken = data.access_token;
          memTokenExpiresAt = Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600);
          return {
            ok: true,
            accessToken: memAccessToken,
            user: data.user || null,
          };
        }
        if (res.status === 401 || data?.code === "AUTH_REVOKED" || data?.code === "NO_SESSION") {
          memAccessToken = "";
          memTokenExpiresAt = 0;
          return {
            ok: false,
            authExpired: true,
            error: data?.error || "Google Drive authorization expired. Tap Reconnect to sync.",
          };
        }
        // Transient upstream/server outage: NEVER clear session or force re-login
        return {
          ok: false,
          transient: true,
          error: data?.error || "Google auth temporarily unavailable — retrying automatically.",
        };
      } catch {
        return {
          ok: false,
          transient: true,
          offline: typeof navigator !== "undefined" && !navigator.onLine,
          error: "Could not reach sync server — local edits stay safe.",
        };
      } finally {
        refreshInFlight = null;
      }
    })();

    return refreshInFlight;
  }

  async function requestDirectAccessToken({ interactive = true, mockEmail = "" } = {}) {
    if (!config?.googleClientId) {
      return { ok: false, error: "Google Drive sync is not configured." };
    }
    if (config.authMode === "mock" && config.mockAuthUrl && isAllowedApiBase(config.mockAuthUrl)) {
      const res = await fetch(`${config.mockAuthUrl}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: config.googleClientId,
          scope: DRIVE_SCOPE,
          email: mockEmail || session?.email || "user@gmail.com",
          interactive,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.access_token) {
        return { ok: false, error: data.error || "Authorization cancelled or expired." };
      }
      return {
        ok: true,
        accessToken: data.access_token,
        expiresAt: Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
      };
    }

    await loadGisScript();
    return new Promise((resolve) => {
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: config.googleClientId,
        scope: DRIVE_SCOPE,
        hint: session?.email || undefined,
        callback: (resp) => {
          if (resp?.error || !resp?.access_token) {
            resolve({ ok: false, error: resp?.error_description || resp?.error || "Authorization required" });
            return;
          }
          resolve({
            ok: true,
            accessToken: resp.access_token,
            expiresAt: Math.floor(Date.now() / 1000) + Number(resp.expires_in || 3600),
          });
        },
        error_callback: (err) => {
          resolve({ ok: false, error: err?.message || "Popup closed or blocked" });
        },
      });
      client.requestAccessToken({ prompt: interactive ? "" : "none" });
    });
  }

  async function driveFetch(path, { method = "GET", body, headers = {}, isUpload = false, _retried = false } = {}) {
    if (!config) throw new Error("Google Drive sync is not configured.");

    // Automatic silent renewal for Option B proxy sessions
    if (config.authMode === "proxy") {
      if (isTokenExpired()) {
        const ref = await ensureProxyAccessToken({ force: _retried });
        if (!ref.ok) {
          if (ref.authExpired) {
            setStatus({ mode: "auth_expired", lastError: ref.error });
            const err = new Error(ref.error);
            err.code = "AUTH_EXPIRED";
            throw err;
          }
          const err = new Error(ref.error || "Network unavailable");
          err.code = ref.offline ? "OFFLINE" : "TRANSIENT";
          throw err;
        }
      }
    }

    const tok = currentAccessToken();
    if (!tok) {
      const err = new Error("Reconnect Google Drive to resume syncing.");
      err.code = "AUTH_EXPIRED";
      throw err;
    }

    const base = isUpload ? config.uploadBase : config.apiBase;
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${tok}`,
        ...headers,
      },
      body,
    });

    if (res.status === 401) {
      // Option B: attempt one automatic silent token refresh before surfacing auth_expired
      if (config.authMode === "proxy" && !_retried) {
        memAccessToken = "";
        memTokenExpiresAt = 0;
        const ref = await ensureProxyAccessToken({ force: true });
        if (ref.ok) {
          return driveFetch(path, { method, body, headers, isUpload, _retried: true });
        }
        if (ref.transient) {
          const err = new Error(ref.error || "Temporary auth retry failure");
          err.code = ref.offline ? "OFFLINE" : "TRANSIENT";
          throw err;
        }
      }
      setStatus({
        mode: "auth_expired",
        lastError: "Google authorization expired. Local changes are safe — tap Reconnect to sync.",
      });
      const err = new Error("Google authorization expired");
      err.code = "AUTH_EXPIRED";
      throw err;
    }

    if (res.status === 403 || res.status === 429) {
      const txt = await res.clone().text().catch(() => "");
      if (/storageQuotaExceeded|quotaExceeded/i.test(txt)) {
        setStatus({
          mode: "quota_exceeded",
          lastError: "Your Google Drive storage is full. Free space or prune old snapshots — local changes remain safe.",
        });
        const err = new Error("Google Drive storage quota exceeded");
        err.code = "QUOTA_EXCEEDED";
        throw err;
      }
      const err = new Error(`Google Drive rate limited (${res.status})`);
      err.code = "RATE_LIMITED";
      throw err;
    }
    return res;
  }

  async function fetchDriveAbout() {
    const res = await driveFetch("/about?fields=user(emailAddress,permissionId),storageQuota");
    if (!res.ok) throw new Error(`Drive profile check failed (${res.status})`);
    return res.json();
  }

  async function listAppDataFiles() {
    const files = [];
    let pageToken = "";
    let safety = 0;
    while (safety++ < 20) {
      const q = new URLSearchParams({
        spaces: "appDataFolder",
        fields: "nextPageToken,files(id,name,size,modifiedTime,mimeType)",
        pageSize: "100",
      });
      if (pageToken) q.set("pageToken", pageToken);
      const res = await driveFetch(`/files?${q.toString()}`);
      if (!res.ok) throw new Error(`Could not list Drive appDataFolder (${res.status})`);
      const data = await res.json();
      if (Array.isArray(data.files)) files.push(...data.files);
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return files;
  }

  async function downloadFileBuffer(fileId) {
    const res = await driveFetch(`/files/${encodeURIComponent(fileId)}?alt=media`);
    if (!res.ok) throw new Error(`Could not download Drive file (${res.status})`);
    return res.arrayBuffer();
  }

  async function uploadAppDataFile(name, bytes, mimeType) {
    const { body, contentType } = buildMultipartRelated(
      { name, parents: ["appDataFolder"] },
      bytes,
      mimeType,
    );
    const res = await driveFetch("/files?uploadType=multipart&fields=id,name,size,modifiedTime", {
      method: "POST",
      headers: { "Content-Type": contentType },
      body,
      isUpload: true,
    });
    if (!res.ok) throw new Error(`Drive upload failed (${res.status})`);
    return res.json();
  }

  async function deleteDriveFile(fileId) {
    const res = await driveFetch(`/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Drive delete failed (${res.status})`);
    }
  }

  async function activateGdriveAccount(nextSess, driveQuota = null) {
    await saveSession(nextSess);
    await onProviderActivated("gdrive");

    const targetScope = `gdrive:${nextSess.userId}`;
    await store.setScope(targetScope);

    const personalState = await store.peekScopeState("personal");
    const summary = personalState ? summarizeLocalData(personalState) : { total: 0 };
    const mergedMap = (await store.getGlobalMeta("mergedGdriveUsers")) || {};

    if (summary.total > 0 && !mergedMap[nextSess.userId]) {
      const choice = await promptMergeChoice(summary, nextSess.email);
      if (choice === "merge") {
        await store.mergeFromScope("personal", mergeStates);
        mergedMap[nextSess.userId] = Date.now();
        await store.setGlobalMeta("mergedGdriveUsers", mergedMap);
        onStatePulled(store.getState());
        notify(`Merged ${summary.total} local items into Google Drive.`);
      } else if (choice === "cloud") {
        mergedMap[nextSess.userId] = Date.now();
        await store.setGlobalMeta("mergedGdriveUsers", mergedMap);
      } else {
        await signOut({ discardPending: true, silent: true });
        return { ok: false, cancelled: true };
      }
    }

    onStatePulled(store.getState());
    setStatus({
      mode: navigator.onLine ? "syncing" : "offline",
      email: nextSess.email,
      userId: nextSess.userId,
      driveQuota,
      lastError: "",
    });
    await refreshPendingCount();
    if (navigator.onLine) await syncNow();
    return { ok: true, session: nextSess };
  }

  async function signIn({ mockEmail = "" } = {}) {
    const guard = await canActivateProvider("gdrive");
    if (!guard.ok) return guard;

    if (!config) await loadConfig();
    if (!config) return { ok: false, error: "Google Drive sync is not configured." };

    // Option B: Top-level PKCE redirect through Cloudflare Pages Function (iOS Safari / PWA safe!)
    if (config.authMode === "proxy") {
      if (typeof window !== "undefined") {
        window.location.assign(`${config.authProxyBase}/start`);
      }
      return { ok: true, redirecting: true };
    }

    // Fallback Option A / Mock mode
    const tokRes = await requestDirectAccessToken({ interactive: true, mockEmail });
    if (!tokRes.ok) return tokRes;

    const prevSession = session;
    session = {
      userId: prevSession?.userId || "",
      email: prevSession?.email || "",
      authMode: config.authMode,
      accessToken: tokRes.accessToken,
      expiresAt: tokRes.expiresAt,
    };

    try {
      const about = await fetchDriveAbout();
      const permId = about?.user?.permissionId || about?.user?.emailAddress || uid();
      const email = about?.user?.emailAddress || mockEmail || "Google account";
      const nextSess = {
        userId: String(permId),
        email: String(email),
        authMode: config.authMode,
        accessToken: tokRes.accessToken,
        expiresAt: tokRes.expiresAt,
      };
      return await activateGdriveAccount(nextSess, about?.storageQuota || null);
    } catch (err) {
      session = prevSession;
      return { ok: false, error: err?.message || "Could not connect Google Drive." };
    }
  }

  async function reconnect({ mockEmail = "" } = {}) {
    if (!config) await loadConfig();
    if (config?.authMode === "proxy") {
      // Try one silent refresh first in case cookie is still valid; otherwise redirect to OAuth start
      const ref = await ensureProxyAccessToken({ force: true });
      if (ref.ok) {
        setStatus({ mode: "pending", lastError: "" });
        return await syncNow();
      }
      if (typeof window !== "undefined") {
        window.location.assign(`${config.authProxyBase}/start`);
      }
      return { ok: true, redirecting: true };
    }

    const tokRes = await requestDirectAccessToken({ interactive: true, mockEmail });
    if (!tokRes.ok) return tokRes;
    const updated = {
      ...(session || {}),
      accessToken: tokRes.accessToken,
      expiresAt: tokRes.expiresAt,
    };
    await saveSession(updated);
    setStatus({ mode: "pending", lastError: "" });
    return await syncNow();
  }

  async function signOut({ discardPending = false, silent = false } = {}) {
    const oldUid = session?.userId || "";
    const oldScope = oldUid ? `gdrive:${oldUid}` : "";
    const wasProxy = config?.authMode === "proxy" || session?.authMode === "proxy";

    if (oldScope) {
      const pending = await store.getOutboxOps(oldScope, 200);
      if (pending.length && navigator.onLine && config && !discardPending) {
        if (wasProxy || !isTokenExpired()) await syncNow();
      }
      const remaining = await store.getOutboxOps(oldScope, 200);
      if (remaining.length && !discardPending) {
        return { ok: false, needsConfirm: true, pendingCount: remaining.length };
      }
    }

    if (wasProxy && config?.authProxyBase && navigator.onLine) {
      try {
        await fetch(`${config.authProxyBase}/logout`, {
          method: "POST",
          credentials: "include",
          cache: "no-store",
        });
      } catch {
        // Always complete local cleanup even if network call fails
      }
    }

    clearTimeout(retryTimer);
    clearTimeout(debounceTimer);
    await saveSession(null);
    await store.setScope("personal");
    if (oldScope) await store.purgeScopeCache(oldScope);
    await onProviderDeactivated("gdrive");
    setStatus({
      mode: "local",
      email: "",
      userId: "",
      pendingCount: 0,
      lastError: "",
      conflicts: [],
      storageBytes: 0,
      driveQuota: null,
    });
    onStatePulled(store.getState());
    if (!silent) notify("Disconnected Google Drive. Switched cleanly to local planner.");
    return { ok: true };
  }

  async function syncGoalPhotos(files) {
    const remotePhotos = new Map();
    for (const f of files) {
      const parsed = parsePhotoFile(f);
      if (parsed) remotePhotos.set(parsed.photoId, parsed);
    }
    const state = store.getState();
    const activePhotoIds = new Set();
    for (const g of Array.isArray(state?.goals) ? state.goals : []) {
      if (!g?.photoId) continue;
      activePhotoIds.add(g.photoId);
      const localRec = await store.getPhotoRecord(g.photoId);
      if (localRec?.dataUrl && !remotePhotos.has(g.photoId)) {
        try {
          const blob = await (await fetch(localRec.dataUrl)).blob();
          if (blob.size > 3 * 1024 * 1024) continue;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const ext = blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : "jpg";
          await uploadAppDataFile(`photo-${g.photoId}.${ext}`, bytes, blob.type || "image/jpeg");
        } catch {}
      } else if (!localRec && remotePhotos.has(g.photoId)) {
        try {
          const pf = remotePhotos.get(g.photoId);
          const buf = await downloadFileBuffer(pf.id);
          const mime = pf.ext === "png" ? "image/png" : pf.ext === "webp" ? "image/webp" : "image/jpeg";
          const blob = new Blob([buf], { type: mime });
          const dataUrl = await new Promise((resolve) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result || ""));
            r.onerror = () => resolve("");
            r.readAsDataURL(blob);
          });
          if (dataUrl) {
            await store.savePhoto(g.photoId, dataUrl);
            onStatePulled(store.getState());
          }
        } catch {}
      }
    }

    const scopeMeta = (await store.getScopeMeta(store.getScope())) || {};
    const revMap = scopeMeta.syncRevs || {};
    const hasDeletedGoals = Object.entries(revMap).some(([k, v]) => k.startsWith("goals:") && v?.deleted);
    if (hasDeletedGoals) {
      for (const [pid, pf] of remotePhotos) {
        if (!activePhotoIds.has(pid)) {
          try {
            await deleteDriveFile(pf.id);
          } catch {}
        }
      }
    }
  }

  async function compactNow(existingFiles = null) {
    if (!session?.userId || !config) return { ok: false, error: "Not connected" };
    const scope = `gdrive:${session.userId}`;
    const devId = await ensureDeviceId();
    const files = existingFiles || (await listAppDataFiles());
    const snapFiles = files.map(parseSnapshotFile).filter(Boolean).sort((a, b) => b.lamport - a.lamport);
    const opFiles = files.map(parseOpFile).filter(Boolean).sort((a, b) => a.lamport - b.lamport);

    const curMeta = (await store.getScopeMeta(scope)) || {};
    const nextLamport = Number(curMeta.syncCursor || 0) + 1;
    const cleanState = structuredClone(store.getState());
    for (const g of cleanState.goals || []) {
      if (g) g.photo = "";
    }

    const snapPayload = {
      formatVersion: 1,
      schemaVersion: cleanState.schemaVersion || 2,
      lamport: nextLamport,
      createdAt: new Date().toISOString(),
      createdByDevice: devId,
      revMap: curMeta.syncRevs || {},
      coveredOpIds: (curMeta.ackedOpIds || []).slice(-500),
      coveredOpFiles: opFiles.map((f) => f.id),
      state: cleanState,
    };
    const { bytes, gzipped, mime } = await gzipJson(snapPayload);
    const snapName = `snapshot-v${String(nextLamport).padStart(8, "0")}-${devId}-${uid()}.${gzipped ? "json.gz" : "json"}`;

    // SAFE COMPACTION STEP 1: Upload and verify new snapshot FIRST
    const created = await uploadAppDataFile(snapName, bytes, mime);
    if (!created?.id) throw new Error("Snapshot upload did not return file ID");

    // SAFE COMPACTION STEP 2: Update local cursor metadata before pruning superseded remote files
    await store.applyRemoteBatch(scope, [], nextLamport);
    const metaAfter = (await store.getScopeMeta(scope)) || { id: `${scope}-meta` };
    const seenAfter = new Set(Array.isArray(metaAfter.gdriveSeenFiles) ? metaAfter.gdriveSeenFiles : []);
    seenAfter.add(created.id);
    for (const ofile of opFiles) seenAfter.add(ofile.id);
    await store.db.meta.put({
      ...metaAfter,
      id: `${scope}-meta`,
      syncCursor: Math.max(Number(metaAfter.syncCursor || 0), nextLamport),
      gdriveSeenFiles: [...seenAfter].slice(-500),
      updatedAt: Date.now(),
    });

    // SAFE COMPACTION STEP 3: Delete superseded op files & keep the 2 newest snapshots for recovery
    for (const ofile of opFiles) {
      await deleteDriveFile(ofile.id).catch(() => {});
    }
    const allSnapsAfter = [{ id: created.id, lamport: nextLamport }, ...snapFiles];
    for (const oldSnap of allSnapsAfter.slice(RETAIN_SNAPSHOTS)) {
      await deleteDriveFile(oldSnap.id).catch(() => {});
    }
    return { ok: true, snapshotId: created.id, lamport: nextLamport };
  }

  async function listSnapshots() {
    if (!session?.userId || !config) return [];
    const files = await listAppDataFiles();
    return files
      .map(parseSnapshotFile)
      .filter(Boolean)
      .sort((a, b) => b.lamport - a.lamport);
  }

  async function recoverSnapshot(fileId) {
    if (!session?.userId || !config) return { ok: false, error: "Not connected" };
    const buf = await downloadFileBuffer(fileId);
    const snap = await gunzipJson(buf);
    if (!snap?.state) return { ok: false, error: "Invalid snapshot payload" };
    const hydrated = hydrateState(snap.state).state;
    const res = await store.restoreBackup(hydrated);
    if (!res.ok) return res;
    onStatePulled(store.getState());
    if (navigator.onLine) {
      await compactNow().catch(() => {});
    }
    return { ok: true, lamport: snap.lamport || 0 };
  }

  async function getStorageSummary() {
    if (!session?.userId || !config) {
      return { ok: false, totalBytes: 0, snapshotCount: 0, opLogCount: 0, photoCount: 0, driveQuota: null };
    }
    const [about, files] = await Promise.all([fetchDriveAbout(), listAppDataFiles()]);
    const snaps = files.map(parseSnapshotFile).filter(Boolean);
    const ops = files.map(parseOpFile).filter(Boolean);
    const photos = files.map(parsePhotoFile).filter(Boolean);
    const totalBytes = files.reduce((sum, f) => sum + Number(f.size || 0), 0);
    setStatus({ storageBytes: totalBytes, driveQuota: about?.storageQuota || null });
    return {
      ok: true,
      totalBytes,
      snapshotCount: snaps.length,
      opLogCount: ops.length,
      photoCount: photos.length,
      snapshots: snaps.sort((a, b) => b.lamport - a.lamport),
      driveQuota: about?.storageQuota || null,
    };
  }

  async function deleteAllCloudData() {
    if (!session?.userId || !config) return { ok: false, error: "Not connected" };
    try {
      const files = await listAppDataFiles();
      for (const f of files) {
        await deleteDriveFile(f.id);
      }
      await signOut({ discardPending: true, silent: true });
      notify("Deleted all Daybloom files from your Google Drive.");
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || "Could not delete Drive files." };
    }
  }

  async function syncNow() {
    if (destroyed) return { ok: false };
    if (!config || !session?.userId) {
      await refreshPendingCount();
      setStatus({ mode: "local" });
      return { ok: false, localOnly: true };
    }
    if (!navigator.onLine) {
      await refreshPendingCount();
      setStatus({ mode: "offline" });
      return { ok: false, offline: true };
    }
    // Non-proxy modes cannot silently renew expired tokens
    if (config.authMode !== "proxy" && isTokenExpired()) {
      setStatus({
        mode: "auth_expired",
        lastError: "Google authorization expired. Tap Reconnect to sync — local edits stay safe.",
      });
      return { ok: false, authExpired: true };
    }
    if (inFlightPromise) {
      syncQueued = true;
      return inFlightPromise;
    }

    syncing = true;
    const scope = `gdrive:${session.userId}`;
    const devId = await ensureDeviceId();
    setStatus({ mode: "syncing", lastError: "" });

    const runPass = async () => {
      try {
        const files = await listAppDataFiles();
        const totalBytes = files.reduce((sum, f) => sum + Number(f.size || 0), 0);
        const curMeta = (await store.getScopeMeta(scope)) || {};
        let localLamport = Number(curMeta.syncCursor || 0);
        const seenFiles = new Set(Array.isArray(curMeta.gdriveSeenFiles) ? curMeta.gdriveSeenFiles : []);

        const snaps = files
          .map(parseSnapshotFile)
          .filter(Boolean)
          .sort((a, b) => b.lamport - a.lamport);
        const latestSnap = snaps[0] || null;
        let stateChanged = false;
        let snapRevMap = null;
        let snapCoveredOpIds = [];

        if (latestSnap && latestSnap.lamport > localLamport && !seenFiles.has(latestSnap.id)) {
          const buf = await downloadFileBuffer(latestSnap.id);
          const snapObj = await gunzipJson(buf);
          if (snapObj?.state) {
            const pendingBefore = await store.getOutboxOps(scope, 500);
            const merged = pendingBefore.length
              ? mergeStates(snapObj.state, store.getState())
              : hydrateState(snapObj.state).state;
            await store.mutate(
              "Apply Drive snapshot",
              (draft) => {
                Object.assign(draft, merged);
              },
              { skipOutbox: true, silentSync: true },
            );
            localLamport = Math.max(localLamport, Number(snapObj.lamport || latestSnap.lamport));
            seenFiles.add(latestSnap.id);
            if (Array.isArray(snapObj.coveredOpFiles)) {
              for (const fid of snapObj.coveredOpFiles) seenFiles.add(fid);
            }
            if (Array.isArray(snapObj.coveredOpIds)) {
              snapCoveredOpIds = snapObj.coveredOpIds;
            }
            if (snapObj.revMap && typeof snapObj.revMap === "object") {
              snapRevMap = snapObj.revMap;
            }
            stateChanged = true;
          }
        }

        const opFiles = files
          .map(parseOpFile)
          .filter((f) => f && !seenFiles.has(f.id))
          .sort((a, b) => a.lamport - b.lamport || a.deviceId.localeCompare(b.deviceId) || a.name.localeCompare(b.name));

        const incomingChanges = [];
        for (const ofile of opFiles) {
          const buf = await downloadFileBuffer(ofile.id);
          const batch = await gunzipJson(buf);
          const ops = Array.isArray(batch?.ops) ? batch.ops : [];
          for (const op of ops) {
            const opLamport = Number(op.lamport || ofile.lamport || localLamport + 1);
            localLamport = Math.max(localLamport, opLamport);
            const payload = { ...(op.fields || {}) };
            if (op.deltas && Object.keys(op.deltas).length) {
              payload._deltas = op.deltas;
            }
            incomingChanges.push({
              seq: opLamport,
              opId: op.opId,
              entity: op.entity,
              recordId: op.recordId,
              action: op.action || "upsert",
              payload,
              deletedAt: op.deletedAt || null,
              revision: opLamport,
            });
          }
          seenFiles.add(ofile.id);
        }

        if (incomingChanges.length || stateChanged) {
          const applied = await store.applyRemoteBatch(scope, incomingChanges, localLamport);
          if (applied.conflicts?.length) {
            setStatus({ conflicts: [...status.conflicts, ...applied.conflicts].slice(-12) });
            notify("Google Drive update merged (local draft preserved on conflict).");
          }
          onStatePulled(store.getState());
        }

        const pending = await store.getOutboxOps(scope, 100);
        let newOpFilesCount = files.map(parseOpFile).filter(Boolean).length;
        if (pending.length) {
          localLamport += 1;
          const batchLamport = localLamport;
          const batchPayload = {
            formatVersion: 1,
            deviceId: devId,
            lamport: batchLamport,
            createdAt: new Date().toISOString(),
            ops: pending.map((row) => ({
              opId: row.opId,
              entity: row.entity,
              recordId: row.recordId,
              action: row.action,
              baseRevision: row.baseRevision || 0,
              lamport: batchLamport,
              fields: row.fields || {},
              deltas: row.deltas || {},
              deletedAt: row.deletedAt || null,
            })),
          };
          const { bytes, gzipped, mime } = await gzipJson(batchPayload);
          const fileName = `ops-v${String(batchLamport).padStart(8, "0")}-${devId}-${uid()}.${gzipped ? "json.gz" : "json"}`;
          const uploaded = await uploadAppDataFile(fileName, bytes, mime);
          if (uploaded?.id) {
            seenFiles.add(uploaded.id);
            newOpFilesCount += 1;
            await store.ackOutboxOps(
              scope,
              pending.map((x) => x.seq),
              pending.map((x) => x.opId),
            );
            await store.applyRemoteBatch(scope, [], batchLamport);
          }
        }

        const latestMeta = (await store.getScopeMeta(scope)) || { id: `${scope}-meta` };
        const mergedAcked = [
          ...new Set([
            ...(Array.isArray(latestMeta.ackedOpIds) ? latestMeta.ackedOpIds : []),
            ...snapCoveredOpIds,
          ]),
        ].slice(-400);
        await store.db.meta.put({
          ...latestMeta,
          id: `${scope}-meta`,
          syncCursor: Math.max(Number(latestMeta.syncCursor || 0), localLamport),
          syncRevs: snapRevMap ? { ...snapRevMap, ...(latestMeta.syncRevs || {}) } : latestMeta.syncRevs || {},
          ackedOpIds: mergedAcked,
          gdriveSeenFiles: [...seenFiles].slice(-500),
          updatedAt: Date.now(),
        });

        await syncGoalPhotos(files);

        if (newOpFilesCount >= config.compactThreshold) {
          await compactNow();
        }

        retryDelayMs = 1500;
        clearTimeout(retryTimer);
        const left = await refreshPendingCount();
        setStatus({
          mode: left > 0 ? "pending" : "synced",
          lastSyncAt: Date.now(),
          lastError: "",
          storageBytes: totalBytes,
        });
        return { ok: true };
      } catch (err) {
        const left = await refreshPendingCount();
        if (err?.code === "AUTH_EXPIRED") {
          setStatus({ mode: "auth_expired", pendingCount: left, lastError: err.message });
          return { ok: false, authExpired: true, error: err.message };
        }
        if (err?.code === "QUOTA_EXCEEDED") {
          setStatus({ mode: "quota_exceeded", pendingCount: left, lastError: err.message });
          return { ok: false, quotaExceeded: true, error: err.message };
        }
        const jitter = Math.round(Math.random() * 400);
        retryDelayMs = Math.min(60000, retryDelayMs * 2);
        const isOff = err?.code === "OFFLINE" || !navigator.onLine;
        setStatus({
          mode: isOff ? "offline" : "error",
          lastError: isOff ? "" : err?.message || "Google Drive sync unavailable",
          pendingCount: left,
        });
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          if (!destroyed && navigator.onLine && session && (config?.authMode === "proxy" || !isTokenExpired())) {
            syncNow();
          }
        }, retryDelayMs + jitter);
        return { ok: false, offline: isOff, error: err?.message || "Sync error" };
      } finally {
        syncing = false;
        inFlightPromise = null;
        if (syncQueued && !destroyed && navigator.onLine && session && (config?.authMode === "proxy" || !isTokenExpired())) {
          syncQueued = false;
          await syncNow();
        }
      }
    };

    inFlightPromise = runPass();
    return inFlightPromise;
  }

  function scheduleSync(delayMs = 700) {
    if (!session?.userId) return;
    refreshPendingCount();
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => syncNow(), delayMs);
  }

  async function consumeProxyCallback() {
    if (typeof location === "undefined") return false;
    const url = new URL(location.href);
    const flag = url.searchParams.get("gdrive_auth");
    if (!flag) return false;
    const reason = url.searchParams.get("reason") || "";
    url.searchParams.delete("gdrive_auth");
    url.searchParams.delete("reason");
    history.replaceState(null, "", url.pathname + url.search + url.hash);

    if (flag !== "ok") {
      if (flag === "cancelled") notify("Google Drive sign-in cancelled.");
      else notify("Could not connect Google Drive" + (reason ? ` (${reason.replaceAll("_", " ")})` : "."));
      return false;
    }

    if (!config || config.authMode !== "proxy") await loadConfig();
    if (!config || config.authMode !== "proxy") return false;

    const guard = await canActivateProvider("gdrive");
    if (!guard.ok) {
      notify(guard.error);
      return false;
    }

    const ref = await ensureProxyAccessToken({ force: true });
    if (!ref.ok || !ref.user?.userId) {
      notify(ref.error || "Could not verify Google Drive session.");
      return false;
    }

    const nextSess = {
      userId: String(ref.user.userId),
      email: String(ref.user.email || "Google account"),
      authMode: "proxy",
    };
    await activateGdriveAccount(nextSess);
    return true;
  }

  async function init() {
    await ensureDeviceId();
    await loadConfig();

    const callbackHandled = await consumeProxyCallback();
    if (!callbackHandled) {
      const savedSess = await store.getGlobalMeta("gdriveSession");
      const activeProv = await store.getGlobalMeta("syncProvider");
      if (savedSess?.userId && activeProv === "gdrive") {
        session = savedSess;
        await store.setScope(`gdrive:${savedSess.userId}`);
        const needsPrompt = config?.authMode !== "proxy" && isTokenExpired();
        setStatus({
          mode: !navigator.onLine ? "offline" : needsPrompt ? "auth_expired" : "pending",
          email: savedSess.email || "",
          userId: savedSess.userId,
        });
        await refreshPendingCount();
        if (navigator.onLine && !needsPrompt) syncNow();
      } else {
        setStatus({ mode: "local" });
      }
    }

    window.addEventListener("online", () => {
      if (session && (config?.authMode === "proxy" || !isTokenExpired())) syncNow();
    });
    window.addEventListener("offline", () => {
      if (session) setStatus({ mode: "offline" });
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && session && navigator.onLine && (config?.authMode === "proxy" || !isTokenExpired())) {
        const now = Date.now();
        if (now - lastFocusSync > 4000) {
          lastFocusSync = now;
          syncNow();
        }
      }
    });
    window.addEventListener("focus", () => {
      if (session && navigator.onLine && (config?.authMode === "proxy" || !isTokenExpired())) {
        const now = Date.now();
        if (now - lastFocusSync > 8000) {
          lastFocusSync = now;
          syncNow();
        }
      }
    });
  }

  function destroy() {
    destroyed = true;
    clearTimeout(retryTimer);
    clearTimeout(debounceTimer);
  }

  return {
    provider: "gdrive",
    init,
    destroy,
    loadConfig,
    saveRuntimeConfig,
    getConfig: () => (config ? { ...config } : null),
    getSession: () => (session ? { ...session } : null),
    getStatus: () => ({ ...status }),
    signIn,
    reconnect,
    signOut,
    syncNow,
    scheduleSync,
    compactNow,
    listSnapshots,
    recoverSnapshot,
    getStorageSummary,
    deleteAllCloudData,
  };
}
