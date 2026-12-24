// Local-first Supabase Auth + Postgres RLS + Private Storage Sync Engine
// Designed for Supabase Free Plan & Cloudflare Pages static hosting.
// Never uses service_role secrets in client code; relies strictly on caller JWT + RLS.

function isAllowedEndpoint(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol === "https:") return true;
    return (
      u.protocol === "http:" &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

function decodeJwtPayload(token) {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return null;
    const norm = part.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(norm));
  } catch {
    return null;
  }
}

export function isServiceRoleKey(key) {
  const payload = decodeJwtPayload(key);
  return payload?.role === "service_role";
}

function toBase64Url(bytes) {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function createPkcePair() {
  const rnd = new Uint8Array(32);
  crypto.getRandomValues(rnd);
  const verifier = toBase64Url(rnd);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return { verifier, challenge: toBase64Url(digest) };
}

export function createSyncEngine({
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
  let config = null;
  let session = null;
  let status = {
    provider: "supabase",
    mode: "local", // local | unconfigured | offline | syncing | synced | pending | error | auth_expired
    email: "",
    userId: "",
    pendingCount: 0,
    lastSyncAt: 0,
    lastError: "",
    conflicts: [],
  };
  let syncing = false;
  let syncQueued = false;
  let inFlightPromise = null;
  let retryDelayMs = 1500;
  let retryTimer = 0;
  let debounceTimer = 0;
  let lastFocusSync = 0;
  let pollSocket = null;
  let destroyed = false;

  const setStatus = (patch) => {
    status = { ...status, ...patch };
    onStatusChange({ ...status });
  };

  async function refreshPendingCount() {
    const scope = store.getScope();
    if (!scope || scope === "personal") {
      setStatus({ pendingCount: 0 });
      return 0;
    }
    const pending = await store.getOutboxOps(scope);
    setStatus({ pendingCount: pending.length });
    return pending.length;
  }

  async function loadConfig() {
    let raw = null;
    if (typeof window !== "undefined" && window.__DAYBLOOM_CONFIG__) {
      raw = window.__DAYBLOOM_CONFIG__;
    }
    if (!raw) {
      try {
        const mod = await import("./config.js");
        if (mod?.default?.supabaseUrl && !String(mod.default.supabaseUrl).includes("YOUR_PROJECT_REF")) {
          raw = mod.default;
        }
      } catch {
        // Optional static config.js absent on clean local builds
      }
    }
    if (!raw) {
      const saved = await store.getGlobalMeta("syncConfig");
      if (saved?.supabaseUrl && saved?.supabaseAnonKey) raw = saved;
    }
    if (
      raw?.supabaseUrl &&
      raw?.supabaseAnonKey &&
      isAllowedEndpoint(raw.supabaseUrl) &&
      !isServiceRoleKey(raw.supabaseAnonKey)
    ) {
      config = {
        supabaseUrl: String(raw.supabaseUrl).replace(/\/+$/, ""),
        supabaseAnonKey: String(raw.supabaseAnonKey).trim(),
        enableGoogleOAuth: raw.enableGoogleOAuth !== false,
      };
    } else {
      config = null;
    }
    return config;
  }

  async function saveRuntimeConfig({ supabaseUrl, supabaseAnonKey, enableGoogleOAuth = true }) {
    const url = String(supabaseUrl || "").trim().replace(/\/+$/, "");
    const key = String(supabaseAnonKey || "").trim();
    if (!url && !key) {
      await store.setGlobalMeta("syncConfig", null);
      config = null;
      setStatus({ mode: "local", lastError: "" });
      return { ok: true, cleared: true };
    }
    if (!isAllowedEndpoint(url)) {
      return { ok: false, error: "Enter a valid HTTPS Supabase project URL." };
    }
    if (!key || isServiceRoleKey(key)) {
      return { ok: false, error: "Use your public Supabase anon/publishable key — never a service_role key." };
    }
    const nextCfg = { supabaseUrl: url, supabaseAnonKey: key, enableGoogleOAuth };
    await store.setGlobalMeta("syncConfig", nextCfg);
    config = nextCfg;
    setStatus({ mode: session ? "pending" : "local", lastError: "" });
    return { ok: true, config: nextCfg };
  }

  async function saveSession(nextSess) {
    session = nextSess || null;
    await store.setGlobalMeta("syncSession", session);
  }

  async function apiFetch(path, { method = "GET", body, headers = {}, auth = true } = {}) {
    if (!config) throw new Error("Cloud sync is not configured.");
    const h = {
      apikey: config.supabaseAnonKey,
      ...headers,
    };
    if (auth) {
      const tok = await ensureValidAccessToken();
      if (!tok) throw new Error("Sign in required.");
      h.Authorization = `Bearer ${tok}`;
    }
    if (body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer)) {
      h["Content-Type"] = h["Content-Type"] || "application/json";
    }
    const res = await fetch(`${config.supabaseUrl}${path}`, {
      method,
      headers: h,
      body:
        body === undefined || body instanceof Blob || body instanceof ArrayBuffer
          ? body
          : JSON.stringify(body),
    });
    return res;
  }

  async function ensureValidAccessToken() {
    if (!session?.accessToken) return "";
    const nowSec = Math.floor(Date.now() / 1000);
    if (!session.expiresAt || session.expiresAt - nowSec > 60) {
      return session.accessToken;
    }
    if (!session.refreshToken || !config) return session.accessToken;
    try {
      const res = await fetch(
        `${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`,
        {
          method: "POST",
          headers: {
            apikey: config.supabaseAnonKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ refresh_token: session.refreshToken }),
        },
      );
      if (!res.ok) {
        if (res.status === 400 || res.status === 401) {
          setStatus({
            mode: "auth_expired",
            lastError: "Session expired. Sign in again to resume syncing (local changes remain safe).",
          });
        }
        return "";
      }
      const data = await res.json();
      const updated = {
        ...session,
        accessToken: data.access_token || session.accessToken,
        refreshToken: data.refresh_token || session.refreshToken,
        expiresAt:
          Number(data.expires_at) ||
          Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
      };
      await saveSession(updated);
      return updated.accessToken;
    } catch {
      return session.accessToken;
    }
  }

  function normalizeAuthResponse(data) {
    const user = data?.user || data;
    const uid = user?.id || "";
    const email = user?.email || "";
    const accessToken = data?.access_token || "";
    if (!uid || !accessToken) return null;
    return {
      userId: uid,
      email,
      provider: user?.app_metadata?.provider || "email",
      accessToken,
      refreshToken: data?.refresh_token || "",
      expiresAt:
        Number(data?.expires_at) ||
        Math.floor(Date.now() / 1000) + Number(data?.expires_in || 3600),
    };
  }

  async function activateAuthenticatedUser(nextSess) {
    const guard = await canActivateProvider("supabase");
    if (!guard.ok) return guard;

    await saveSession(nextSess);
    await onProviderActivated("supabase");
    const targetScope = `user:${nextSess.userId}`;
    await store.setScope(targetScope);

    // Check whether local anonymous "personal" data contains non-sample user items not yet merged
    const personalState = await store.peekScopeState("personal");
    const summary = personalState ? summarizeLocalData(personalState) : { total: 0 };
    const mergedMap = (await store.getGlobalMeta("mergedUsers")) || {};

    if (summary.total > 0 && !mergedMap[nextSess.userId]) {
      const choice = await promptMergeChoice(summary, nextSess.email);
      if (choice === "merge") {
        await store.mergeFromScope("personal", mergeStates);
        mergedMap[nextSess.userId] = Date.now();
        await store.setGlobalMeta("mergedUsers", mergedMap);
        onStatePulled(store.getState());
        notify(`Merged ${summary.total} local items into ${nextSess.email || "your account"}.`);
      } else if (choice === "cloud") {
        mergedMap[nextSess.userId] = Date.now();
        await store.setGlobalMeta("mergedUsers", mergedMap);
      } else {
        // Cancelled before switching; restore local anonymous profile cleanly
        await signOut({ discardPending: true, silent: true });
        return { ok: false, cancelled: true };
      }
    }

    onStatePulled(store.getState());
    setStatus({
      mode: navigator.onLine ? "syncing" : "offline",
      email: nextSess.email,
      userId: nextSess.userId,
      lastError: "",
    });
    await refreshPendingCount();
    if (navigator.onLine) await syncNow();
    connectRealtimeWake();
    return { ok: true, session: nextSess };
  }

  async function signInWithPassword(email, password) {
    if (!config) return { ok: false, error: "Configure Supabase URL and anon key first." };
    const guard = await canActivateProvider("supabase");
    if (!guard.ok) return guard;
    try {
      const res = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: {
          apikey: config.supabaseAnonKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data.error_description || data.msg || "Sign-in failed." };
      }
      const nextSess = normalizeAuthResponse(data);
      if (!nextSess) return { ok: false, error: "Incomplete session returned." };
      return await activateAuthenticatedUser(nextSess);
    } catch {
      return { ok: false, error: "Could not reach auth server (offline?)." };
    }
  }

  async function signUpWithPassword(email, password, displayName = "") {
    if (!config) return { ok: false, error: "Configure Supabase URL and anon key first." };
    const guard = await canActivateProvider("supabase");
    if (!guard.ok) return guard;
    try {
      const res = await fetch(`${config.supabaseUrl}/auth/v1/signup`, {
        method: "POST",
        headers: {
          apikey: config.supabaseAnonKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: email.trim(),
          password,
          data: displayName ? { full_name: displayName } : {},
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data.error_description || data.msg || "Sign-up failed." };
      }
      const nextSess = normalizeAuthResponse(data);
      if (nextSess) return await activateAuthenticatedUser(nextSess);
      return {
        ok: true,
        needsEmailConfirm: true,
        message: "Confirmation email sent. Open the link on this device, then sign in.",
      };
    } catch {
      return { ok: false, error: "Network error during sign-up." };
    }
  }

  async function signInWithOtp(email) {
    if (!config) return { ok: false, error: "Configure Supabase URL and anon key first." };
    const guard = await canActivateProvider("supabase");
    if (!guard.ok) return guard;
    try {
      const redirectTo = `${location.origin}${location.pathname}`;
      const res = await fetch(`${config.supabaseUrl}/auth/v1/otp`, {
        method: "POST",
        headers: {
          apikey: config.supabaseAnonKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: email.trim(),
          options: { emailRedirectTo: redirectTo },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          error:
            data.msg ||
            data.error_description ||
            "Could not send magic link (check Supabase email rate limit).",
        };
      }
      return { ok: true, message: "Check your inbox for the sign-in link." };
    } catch {
      return { ok: false, error: "Network error sending sign-in link." };
    }
  }

  async function signInWithGoogle() {
    if (!config) return { ok: false, error: "Configure Supabase URL and anon key first." };
    const guard = await canActivateProvider("supabase");
    if (!guard.ok) return guard;
    const { verifier, challenge } = await createPkcePair();
    sessionStorage.setItem("daybloom_pkce_verifier", verifier);
    const redirectTo = `${location.origin}${location.pathname}`;
    const target = `${config.supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(
      redirectTo,
    )}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=s256`;
    location.assign(target);
    return { ok: true, redirecting: true };
  }

  async function consumeAuthCallback() {
    if (!config) return false;
    const url = new URL(location.href);
    const code = url.searchParams.get("code");
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ""));
    const hashAccess = hashParams.get("access_token");

    if (code) {
      const verifier = sessionStorage.getItem("daybloom_pkce_verifier") || "";
      sessionStorage.removeItem("daybloom_pkce_verifier");
      url.searchParams.delete("code");
      history.replaceState(null, "", url.pathname + url.search);
      try {
        const res = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=pkce`, {
          method: "POST",
          headers: {
            apikey: config.supabaseAnonKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
        });
        const data = await res.json().catch(() => ({}));
        const nextSess = normalizeAuthResponse(data);
        if (res.ok && nextSess) {
          await activateAuthenticatedUser(nextSess);
          return true;
        }
      } catch {
        notify("Could not complete Google sign-in.");
      }
    } else if (hashAccess) {
      const tokPayload = decodeJwtPayload(hashAccess);
      const nextSess = {
        userId: tokPayload?.sub || "",
        email: tokPayload?.email || "",
        provider: "oauth",
        accessToken: hashAccess,
        refreshToken: hashParams.get("refresh_token") || "",
        expiresAt: Number(tokPayload?.exp || Math.floor(Date.now() / 1000) + 3600),
      };
      history.replaceState(null, "", url.pathname + url.search);
      if (nextSess.userId) {
        await activateAuthenticatedUser(nextSess);
        return true;
      }
    }
    return false;
  }

  async function signOut({ discardPending = false, silent = false } = {}) {
    const oldUid = session?.userId || "";
    const oldScope = oldUid ? `user:${oldUid}` : "";
    if (oldScope) {
      const pending = await store.getOutboxOps(oldScope);
      if (pending.length && navigator.onLine && config && !discardPending) {
        await syncNow();
      }
      const remaining = await store.getOutboxOps(oldScope);
      if (remaining.length && !discardPending) {
        return { ok: false, needsConfirm: true, pendingCount: remaining.length };
      }
    }

    if (session?.accessToken && config && navigator.onLine) {
      try {
        await fetch(`${config.supabaseUrl}/auth/v1/logout`, {
          method: "POST",
          headers: {
            apikey: config.supabaseAnonKey,
            Authorization: `Bearer ${session.accessToken}`,
          },
        });
      } catch {
        // Proceed with local cleanup regardless of network
      }
    }

    clearTimeout(retryTimer);
    clearTimeout(debounceTimer);
    disconnectRealtimeWake();
    await saveSession(null);
    await store.setScope("personal");
    if (oldScope) await store.purgeScopeCache(oldScope);
    await onProviderDeactivated("supabase");
    setStatus({
      mode: "local",
      email: "",
      userId: "",
      pendingCount: 0,
      lastError: "",
      conflicts: [],
    });
    onStatePulled(store.getState());
    if (!silent) notify("Signed out. Switched cleanly to local planner.");
    return { ok: true };
  }

  async function syncGoalPhotos(userId) {
    const state = store.getState();
    const goals = Array.isArray(state?.goals) ? state.goals : [];
    for (const g of goals) {
      if (!g) continue;
      if (g.photoId && !g.photoPath) {
        const photoRow = await store.getPhotoRecord(g.photoId);
        if (photoRow?.dataUrl) {
          try {
            const blobRes = await fetch(photoRow.dataUrl);
            const blob = await blobRes.blob();
            if (blob.size > 3 * 1024 * 1024) continue;
            const ext = blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : "jpg";
            const storagePath = `${userId}/${g.photoId}.${ext}`;
            const up = await apiFetch(`/storage/v1/object/goal-photos/${storagePath}`, {
              method: "POST",
              headers: {
                "Content-Type": blob.type || "image/jpeg",
                "x-upsert": "true",
              },
              body: blob,
            });
            if (up.ok) {
              await store.mutate(
                "Sync photo path",
                (draft) => {
                  const target = draft.goals.find((x) => x.id === g.id);
                  if (target) target.photoPath = storagePath;
                },
                { silentSync: false },
              );
            }
          } catch {
            // Retry on next sync pass
          }
        }
      } else if (g.photoPath && g.photoId && !(await store.getPhotoRecord(g.photoId))) {
        try {
          const dl = await apiFetch(`/storage/v1/object/authenticated/goal-photos/${g.photoPath}`);
          if (dl.ok) {
            const blob = await dl.blob();
            const reader = new FileReader();
            const dataUrl = await new Promise((resolve) => {
              reader.onload = () => resolve(String(reader.result || ""));
              reader.onerror = () => resolve("");
              reader.readAsDataURL(blob);
            });
            if (dataUrl) {
              await store.savePhoto(g.photoId, dataUrl);
              onStatePulled(store.getState());
            }
          }
        } catch {
          // Non-fatal lazy download retry
        }
      }
    }
  }

  async function cleanupOrphanPhotos(changes) {
    for (const ch of changes || []) {
      if (ch.entity === "goals" && ch.deletedAt && ch.payload?.photoPath) {
        try {
          await apiFetch(`/storage/v1/object/goal-photos/${ch.payload.photoPath}`, {
            method: "DELETE",
          });
        } catch {
          // Ignore best-effort cleanup
        }
      }
    }
  }

  async function syncNow() {
    if (destroyed) return { ok: false };
    if (!config || !session?.userId) {
      await refreshPendingCount();
      setStatus({ mode: session ? "unconfigured" : "local" });
      return { ok: false, localOnly: true };
    }
    if (!navigator.onLine) {
      await refreshPendingCount();
      setStatus({ mode: "offline" });
      return { ok: false, offline: true };
    }
    if (inFlightPromise) {
      syncQueued = true;
      return inFlightPromise;
    }

    syncing = true;
    const scope = `user:${session.userId}`;
    setStatus({ mode: "syncing", lastError: "" });

    const runPass = async () => {
      try {
      // 1. Pull remote changes first so local pending outbox can merge non-destructively
      const pullOnce = async () => {
        const curMeta = (await store.getScopeMeta(scope)) || {};
        const afterSeq = Number(curMeta.syncCursor || 0);
        const pullRes = await apiFetch("/rest/v1/rpc/pull_daybloom_changes", {
          method: "POST",
          body: { p_after_seq: afterSeq },
        });
        if (!pullRes.ok) {
          throw new Error(`Sync pull error (${pullRes.status})`);
        }
        const pullData = await pullRes.json();
        const changes = Array.isArray(pullData?.changes) ? pullData.changes : [];
        const nextCursor = Math.max(afterSeq, Number(pullData?.cursor || afterSeq));

        if (changes.length || nextCursor > afterSeq) {
          const applied = await store.applyRemoteBatch(scope, changes, nextCursor);
          if (applied.conflicts?.length) {
            setStatus({
              conflicts: [...status.conflicts, ...applied.conflicts].slice(-12),
            });
            notify("Cloud update merged (local prose draft preserved on conflict).");
          }
          if (changes.length) {
            await cleanupOrphanPhotos(changes);
            onStatePulled(store.getState());
          }
        }
      };

      await pullOnce();

      // 2. Push pending outbox ops in chunks of 40 (with server delta reconciliation)
      let pushedAny = false;
      let batchSafety = 0;
      while (batchSafety++ < 25) {
        const pending = await store.getOutboxOps(scope, 40);
        if (!pending.length) break;
        const pOps = pending.map((row) => ({
          opId: row.opId,
          entity: row.entity,
          recordId: row.recordId,
          action: row.action,
          baseRevision: row.baseRevision || 0,
          fields: row.fields || {},
          deltas: row.deltas || {},
          deletedAt: row.deletedAt || null,
        }));
        const res = await apiFetch("/rest/v1/rpc/apply_daybloom_ops", {
          method: "POST",
          body: { p_ops: pOps },
        });
        if (!res.ok) {
          const msg = `Sync push error (${res.status})`;
          await store.markOutboxError(
            pending.map((x) => x.seq),
            msg,
            Date.now() + retryDelayMs,
          );
          throw new Error(msg);
        }
        const out = await res.json();
        const acked = new Set(out?.ackedOpIds || []);
        const ackedRows = pending.filter((x) => acked.has(x.opId));
        const ackSeqs = ackedRows.map((x) => x.seq);
        await store.ackOutboxOps(
          scope,
          ackSeqs,
          ackedRows.filter((x) => !Object.keys(x.deltas || {}).length).map((x) => x.opId),
        );
        if (ackSeqs.length) pushedAny = true;
        if (Array.isArray(out?.conflicts) && out.conflicts.length) {
          setStatus({ conflicts: [...status.conflicts, ...out.conflicts].slice(-12) });
        }
        if (ackSeqs.length === 0) break;
      }

      // 3. Pull canonical state/revs if we pushed ops (converges additive deltas & revisions)
      if (pushedAny) {
        await pullOnce();
      }

      // 3. Separate private photo upload / lazy download
      await syncGoalPhotos(session.userId);

      retryDelayMs = 1500;
      clearTimeout(retryTimer);
      const left = await refreshPendingCount();
      setStatus({
        mode: left > 0 ? "pending" : "synced",
        lastSyncAt: Date.now(),
        lastError: "",
      });
      return { ok: true };
    } catch (err) {
      retryDelayMs = Math.min(60000, retryDelayMs * 2);
      const left = await refreshPendingCount();
      setStatus({
        mode: navigator.onLine ? "error" : "offline",
        lastError: err?.message || "Sync unavailable",
        pendingCount: left,
      });
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        if (!destroyed && navigator.onLine && session) syncNow();
      }, retryDelayMs);
      return { ok: false, error: err?.message || "Sync error" };
    } finally {
      syncing = false;
      inFlightPromise = null;
      if (syncQueued && !destroyed && navigator.onLine && session) {
        syncQueued = false;
        await syncNow();
      }
    }
    };
    inFlightPromise = runPass();
    return inFlightPromise;
  }

  function scheduleSync(delayMs = 550) {
    if (!session?.userId) return;
    refreshPendingCount();
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => syncNow(), delayMs);
  }

  function disconnectRealtimeWake() {
    if (pollSocket) {
      try {
        pollSocket.close();
      } catch {
        // ignore
      }
      pollSocket = null;
    }
  }

  function connectRealtimeWake() {
    disconnectRealtimeWake();
    if (!config || !session?.accessToken || typeof WebSocket === "undefined") return;
    try {
      const wsBase = config.supabaseUrl.replace(/^http/, "ws");
      const ws = new WebSocket(
        `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(
          config.supabaseAnonKey,
        )}&vsn=1.0.0`,
      );
      pollSocket = ws;
      ws.addEventListener("open", () => {
        try {
          ws.send(
            JSON.stringify({
              topic: `realtime:public:change_log:user_id=eq.${session.userId}`,
              event: "phx_join",
              payload: { access_token: session.accessToken },
              ref: "1",
            }),
          );
        } catch {
          // fallback cleanly to visibility/focus sync
        }
      });
      ws.addEventListener("message", (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg?.event === "postgres_changes" || msg?.event === "INSERT") {
            syncNow();
          }
        } catch {
          // ignore
        }
      });
      ws.addEventListener("error", () => {
        // Non-fatal; visibility/focus/online triggers remain active
      });
    } catch {
      // ignore if realtime unavailable
    }
  }

  async function deleteAllCloudData() {
    if (!config || !session?.userId) return { ok: false, error: "Not signed in." };
    try {
      const uid = encodeURIComponent(session.userId);
      const tables = [
        "tasks",
        "habits",
        "habit_checkins",
        "daily_logs",
        "completed_pomodoros",
        "books",
        "expenses",
        "goals",
        "weekly_resets",
        "planner_profiles",
        "change_log",
      ];
      for (const tbl of tables) {
        const res = await apiFetch(`/rest/v1/${tbl}?user_id=eq.${uid}`, {
          method: "DELETE",
        });
        if (!res.ok) throw new Error(`Failed clearing ${tbl} (${res.status})`);
      }
      await signOut({ discardPending: true, silent: true });
      notify("All cloud planner rows cleared for your account.");
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || "Could not delete cloud data." };
    }
  }

  async function init() {
    await loadConfig();
    const savedSess = await store.getGlobalMeta("syncSession");
    const activeProv = await store.getGlobalMeta("syncProvider");
    if (savedSess?.userId && (!activeProv || activeProv === "supabase")) {
      session = savedSess;
      if (!activeProv) await onProviderActivated("supabase");
      await store.setScope(`user:${savedSess.userId}`);
      setStatus({
        mode: navigator.onLine ? "pending" : "offline",
        email: savedSess.email || "",
        userId: savedSess.userId,
      });
      await refreshPendingCount();
    } else {
      setStatus({ mode: "local" });
    }

    await consumeAuthCallback();
    if (session && navigator.onLine) {
      syncNow();
      connectRealtimeWake();
    }

    window.addEventListener("online", () => {
      if (session) syncNow();
    });
    window.addEventListener("offline", () => {
      if (session) setStatus({ mode: "offline" });
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && session && navigator.onLine) {
        const now = Date.now();
        if (now - lastFocusSync > 4000) {
          lastFocusSync = now;
          syncNow();
        }
      }
    });
    window.addEventListener("focus", () => {
      if (session && navigator.onLine) {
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
    disconnectRealtimeWake();
  }

  return {
    provider: "supabase",
    init,
    destroy,
    loadConfig,
    saveRuntimeConfig,
    getConfig: () => (config ? { ...config } : null),
    getSession: () => (session ? { ...session } : null),
    getStatus: () => ({ ...status }),
    signInWithPassword,
    signUpWithPassword,
    signInWithOtp,
    signInWithGoogle,
    signOut,
    syncNow,
    scheduleSync,
    deleteAllCloudData,
  };
}
