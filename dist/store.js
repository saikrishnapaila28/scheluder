import { Dexie } from "./assets/vendor.js";
import { SCHEMA_VERSION, hydrateState, key, uid } from "./model.js";

const DB_NAME = "daybloom-v1";
const CHANNEL_NAME = "daybloom-v1";
const PERSONAL_ID = "personal";
const META_ID = "personal-meta";
const BACKUP_ID = "pre-restore-backup";

/**
 * Creates a transactional, cross-tab-safe Dexie persistence store for Daybloom.
 * Preserves existing daybloom-v1 data across v1->v2 schema upgrade and prevents
 * stale-snapshot cross-tab overwrites via transactional read-modify-write +
 * BroadcastChannel revision invalidation.
 */
export function createStore({
  dbName = DB_NAME,
  dayFn = () => key(new Date()),
  onRemoteSync = () => {},
  onStorageError = () => {},
} = {}) {
  const db = new Dexie(dbName);
  db.version(1).stores({ data: "id" });
  db.version(2).stores({
    data: "id",
    meta: "id",
    outbox: "++seq,id,entityType,entityId,ts",
    photos: "id",
  });

  const tabId = uid();
  let state = null;
  let revision = 0;
  let storageHealthy = true;
  let lastError = "";
  let txQueue = Promise.resolve();
  const photoCache = new Map();

  async function offloadPhotosInState(target) {
    if (!target || !Array.isArray(target.goals)) return false;
    let dirty = false;
    for (const g of target.goals) {
      if (g && typeof g.photo === "string" && g.photo.startsWith("data:image/")) {
        const pid = g.photoId || uid();
        photoCache.set(pid, g.photo);
        await db.photos.put({ id: pid, dataUrl: g.photo, updatedAt: Date.now() });
        g.photoId = pid;
        g.photo = "";
        dirty = true;
      }
    }
    return dirty;
  }

  async function warmPhotoCache(target) {
    if (!target || !Array.isArray(target.goals)) return;
    const needed = target.goals.map((g) => g?.photoId).filter(Boolean);
    for (const pid of needed) {
      if (!photoCache.has(pid)) {
        const row = await db.photos.get(pid);
        if (row?.dataUrl) photoCache.set(pid, row.dataUrl);
      }
    }
  }

  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(CHANNEL_NAME)
      : null;

  function broadcastRev(rev) {
    if (!channel) return;
    try {
      channel.postMessage({ type: "rev-changed", rev, tabId });
    } catch {
      // Ignore closed-channel errors during unload
    }
  }

  function handleWriteError(err, label) {
    storageHealthy = false;
    lastError = err?.message || String(err || "Storage write failed");
    onStorageError(lastError, label, err);
  }

  async function load() {
    try {
      let loaded = null;
      let loadedRev = 0;
      await db.transaction("rw", db.data, db.meta, db.photos, async () => {
        const dataRow = await db.data.get(PERSONAL_ID);
        const metaRow = await db.meta.get(META_ID);
        loadedRev = Number.isFinite(metaRow?.revision) ? metaRow.revision : 0;

        if (dataRow && dataRow.data) {
          const res = hydrateState(dataRow.data, dayFn());
          loaded = res.state;
          const offloaded = await offloadPhotosInState(loaded);
          await warmPhotoCache(loaded);
          if (!metaRow || res.migratedFrom < SCHEMA_VERSION || offloaded) {
            const nextRev = Math.max(1, loadedRev);
            await db.data.put({ id: PERSONAL_ID, data: loaded });
            await db.meta.put({
              id: META_ID,
              revision: nextRev,
              schemaVersion: SCHEMA_VERSION,
              updatedAt: Date.now(),
              lastTab: tabId,
            });
            loadedRev = nextRev;
          }
        } else {
          const res = hydrateState(null, dayFn());
          loaded = res.state;
          loadedRev = 1;
          await db.data.put({ id: PERSONAL_ID, data: loaded });
          await db.meta.put({
            id: META_ID,
            revision: 1,
            schemaVersion: SCHEMA_VERSION,
            updatedAt: Date.now(),
            lastTab: tabId,
          });
        }
      });
      state = loaded;
      revision = loadedRev;
      storageHealthy = true;
      lastError = "";
      return { state, revision, storageHealthy };
    } catch (err) {
      storageHealthy = false;
      lastError = err?.message || "IndexedDB unavailable";
      state = hydrateState(null, dayFn()).state;
      return { state, revision: 0, storageHealthy: false, error: lastError };
    }
  }

  async function syncFromDbIfStale() {
    if (!storageHealthy) return false;
    try {
      const metaRow = await db.meta.get(META_ID);
      const dbRev = Number.isFinite(metaRow?.revision) ? metaRow.revision : 0;
      if (dbRev <= revision) return false;
      const dataRow = await db.data.get(PERSONAL_ID);
      if (!dataRow?.data) return false;
      const res = hydrateState(dataRow.data, dayFn());
      await warmPhotoCache(res.state);
      state = res.state;
      revision = dbRev;
      onRemoteSync(state, revision, { rebased: false });
      return true;
    } catch {
      return false;
    }
  }

  function mutate(label, mutatorFn, opts = {}) {
    if (!state) return Promise.resolve({ ok: false, error: "Store not loaded" });
    const expectedRev = revision;
    try {
      const res = mutatorFn(state);
      if (res === false) return Promise.resolve({ ok: false, aborted: true });
    } catch (err) {
      return Promise.resolve({ ok: false, error: err?.message || String(err) });
    }

    if (!storageHealthy && !opts.retryStorage) {
      return Promise.resolve({ ok: false, error: lastError || "Storage unavailable" });
    }

    const work = async () => {
      let committedRev = expectedRev;
      let rebased = false;
      let aborted = false;
      await db.transaction("rw", db.data, db.meta, db.outbox, async () => {
        const dataRow = await db.data.get(PERSONAL_ID);
        const metaRow = await db.meta.get(META_ID);
        const dbRev = Number.isFinite(metaRow?.revision) ? metaRow.revision : 0;

        const base =
          dataRow?.data != null
            ? hydrateState(dataRow.data, dayFn()).state
            : hydrateState(state, dayFn()).state;

        if (dbRev > expectedRev && metaRow?.lastTab !== tabId) {
          rebased = true;
        }
        const mRes = mutatorFn(base);
        if (mRes === false) {
          aborted = true;
          return;
        }
        const nextRev = Math.max(dbRev, expectedRev) + 1;
        await db.data.put({ id: PERSONAL_ID, data: base });
        await db.meta.put({
          id: META_ID,
          revision: nextRev,
          schemaVersion: SCHEMA_VERSION,
          updatedAt: Date.now(),
          lastTab: tabId,
        });
        if (Array.isArray(opts.outboxOps) && opts.outboxOps.length) {
          const ts = Date.now();
          for (const op of opts.outboxOps) {
            await db.outbox.add({
              id: op.id || uid(),
              entityType: op.entityType || "unknown",
              entityId: op.entityId || "",
              opType: op.opType || "upsert",
              payload: op.payload ?? null,
              baseRev: dbRev,
              ts,
              retries: 0,
            });
          }
        }
        state = base;
        revision = nextRev;
        committedRev = nextRev;
      });
      if (aborted) return { ok: false, aborted: true };
      storageHealthy = true;
      lastError = "";
      broadcastRev(committedRev);
      if (rebased) {
        onRemoteSync(state, revision, { rebased: true });
      }
      return { ok: true, revision: committedRev, rebased };
    };

    const run = txQueue.then(work);
    txQueue = run.catch(() => {});
    return run.catch((err) => {
      handleWriteError(err, label);
      return { ok: false, error: lastError };
    });
  }

  async function restoreBackup(validatedState) {
    const work = async () => {
      let nextRev = revision + 1;
      await db.transaction("rw", db.data, db.meta, db.photos, async () => {
        const curRow = await db.data.get(PERSONAL_ID);
        const curMeta = await db.meta.get(META_ID);
        const dbRev = Number.isFinite(curMeta?.revision)
          ? curMeta.revision
          : revision;
        await db.data.put({
          id: BACKUP_ID,
          data: curRow?.data ?? state,
          savedAt: Date.now(),
          rev: dbRev,
        });
        const cleanIncoming = structuredClone(validatedState);
        await offloadPhotosInState(cleanIncoming);
        await warmPhotoCache(cleanIncoming);
        nextRev = dbRev + 1;
        await db.data.put({ id: PERSONAL_ID, data: cleanIncoming });
        await db.meta.put({
          id: META_ID,
          revision: nextRev,
          schemaVersion: SCHEMA_VERSION,
          updatedAt: Date.now(),
          lastTab: tabId,
        });
        state = cleanIncoming;
      });
      revision = nextRev;
      storageHealthy = true;
      lastError = "";
      broadcastRev(nextRev);
      return { ok: true, revision: nextRev };
    };
    const run = txQueue.then(work);
    txQueue = run.catch(() => {});
    return run.catch((err) => {
      handleWriteError(err, "Restore backup");
      return { ok: false, error: lastError };
    });
  }

  async function hasPreRestoreBackup() {
    try {
      const row = await db.data.get(BACKUP_ID);
      return row?.data ? { exists: true, savedAt: row.savedAt || 0 } : { exists: false, savedAt: 0 };
    } catch {
      return { exists: false, savedAt: 0 };
    }
  }

  async function rollbackPreRestore() {
    const work = async () => {
      let restoredState = null;
      let nextRev = revision + 1;
      await db.transaction("rw", db.data, db.meta, async () => {
        const backupRow = await db.data.get(BACKUP_ID);
        if (!backupRow?.data) {
          throw new Error("No pre-restore snapshot found.");
        }
        const curMeta = await db.meta.get(META_ID);
        const dbRev = Number.isFinite(curMeta?.revision)
          ? curMeta.revision
          : revision;
        const hydrated = hydrateState(backupRow.data, dayFn()).state;
        await offloadPhotosInState(hydrated);
        await warmPhotoCache(hydrated);
        nextRev = dbRev + 1;
        await db.data.put({ id: PERSONAL_ID, data: hydrated });
        await db.meta.put({
          id: META_ID,
          revision: nextRev,
          schemaVersion: SCHEMA_VERSION,
          updatedAt: Date.now(),
          lastTab: tabId,
        });
        restoredState = hydrated;
      });
      state = restoredState;
      revision = nextRev;
      broadcastRev(nextRev);
      return { ok: true, state, revision: nextRev };
    };
    const run = txQueue.then(work);
    txQueue = run.catch(() => {});
    return run.catch((err) => {
      handleWriteError(err, "Revert restore");
      return { ok: false, error: err?.message || lastError };
    });
  }

  if (channel) {
    channel.addEventListener("message", (e) => {
      const msg = e.data;
      if (!msg || msg.type !== "rev-changed" || msg.tabId === tabId) return;
      if (Number.isFinite(msg.rev) && msg.rev > revision) {
        syncFromDbIfStale();
      }
    });
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        syncFromDbIfStale();
      }
    });
  }
  if (typeof window !== "undefined") {
    window.addEventListener("focus", () => {
      syncFromDbIfStale();
    });
  }

  async function savePhoto(photoId, dataUrl) {
    if (!photoId || !dataUrl) return;
    photoCache.set(photoId, dataUrl);
    if (!storageHealthy) return;
    await db.photos.put({ id: photoId, dataUrl, updatedAt: Date.now() });
  }

  function getPhotoUrl(goal) {
    if (!goal) return "";
    if (goal.photo && goal.photo.startsWith("data:image/")) return goal.photo;
    if (goal.photoId && photoCache.has(goal.photoId)) return photoCache.get(goal.photoId);
    return "";
  }

  async function exportPortableBackup() {
    const out = structuredClone(state || {});
    if (Array.isArray(out.goals)) {
      for (const g of out.goals) {
        if (!g) continue;
        if ((!g.photo || !g.photo.startsWith("data:image/")) && g.photoId) {
          let dataUrl = photoCache.get(g.photoId);
          if (!dataUrl && storageHealthy) {
            const row = await db.photos.get(g.photoId);
            if (row?.dataUrl) {
              dataUrl = row.dataUrl;
              photoCache.set(g.photoId, dataUrl);
            }
          }
          if (dataUrl) g.photo = dataUrl;
        }
      }
    }
    return out;
  }

  return {
    db,
    load,
    mutate,
    savePhoto,
    getPhotoUrl,
    exportPortableBackup,
    restoreBackup,
    hasPreRestoreBackup,
    rollbackPreRestore,
    syncFromDbIfStale,
    getState: () => state,
    getRevision: () => revision,
    isHealthy: () => storageHealthy,
    getLastError: () => lastError,
    flush: () => txQueue,
    close: () => {
      try {
        channel?.close();
      } catch {}
    },
  };
}
