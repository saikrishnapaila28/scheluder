import { Dexie } from "./assets/vendor.js";
import {
  SCHEMA_VERSION,
  applyRemoteChangeToState,
  diffStateToOutboxOps,
  hydrateState,
  key,
  uid,
} from "./model.js";

const DB_NAME = "daybloom-v1";
const CHANNEL_NAME = "daybloom-v1";
const PERSONAL_ID = "personal";
const BACKUP_ID = "pre-restore-backup";

function metaIdFor(scope = PERSONAL_ID) {
  return `${scope}-meta`;
}

function backupIdFor(scope = PERSONAL_ID) {
  return scope === PERSONAL_ID ? BACKUP_ID : `${scope}-pre-restore`;
}

/**
 * Creates a transactional, cross-tab-safe & multi-account Dexie persistence store.
 * Preserves existing daybloom-v1 data across v1->v2->v3 upgrades, isolates
 * signed-in caches per user scope, and commits mutations + outbox ops atomically.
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
  db.version(3).stores({
    data: "id",
    meta: "id",
    outbox: "++seq,id,scope,opId,entity,recordId,ts",
    photos: "id",
  });

  const tabId = uid();
  let activeScope = PERSONAL_ID;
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

  function broadcastRev(rev, scope = activeScope) {
    if (!channel) return;
    try {
      channel.postMessage({ type: "rev-changed", rev, scope, tabId });
    } catch {
      // Ignore closed-channel errors during unload
    }
  }

  function handleWriteError(err, label) {
    storageHealthy = false;
    lastError = err?.message || String(err || "Storage write failed");
    onStorageError(lastError, label, err);
  }

  function freshStateForScope(scope) {
    const res = hydrateState(null, dayFn());
    if (scope !== PERSONAL_ID) {
      res.state.tasks = [];
      res.state.habits = [];
      res.state.expenses = [];
    }
    return res.state;
  }

  async function load(targetScope = activeScope) {
    activeScope = targetScope || PERSONAL_ID;
    const mId = metaIdFor(activeScope);
    try {
      let loaded = null;
      let loadedRev = 0;
      await db.transaction("rw", db.data, db.meta, db.photos, async () => {
        const dataRow = await db.data.get(activeScope);
        const metaRow = await db.meta.get(mId);
        loadedRev = Number.isFinite(metaRow?.revision) ? metaRow.revision : 0;

        if (dataRow && dataRow.data) {
          const res = hydrateState(dataRow.data, dayFn());
          loaded = res.state;
          const offloaded = await offloadPhotosInState(loaded);
          await warmPhotoCache(loaded);
          if (!metaRow || res.migratedFrom < SCHEMA_VERSION || offloaded) {
            const nextRev = Math.max(1, loadedRev);
            await db.data.put({ id: activeScope, data: loaded });
            await db.meta.put({
              ...(metaRow || {}),
              id: mId,
              revision: nextRev,
              schemaVersion: SCHEMA_VERSION,
              updatedAt: Date.now(),
              lastTab: tabId,
            });
            loadedRev = nextRev;
          }
        } else {
          loaded = freshStateForScope(activeScope);
          loadedRev = 1;
          await db.data.put({ id: activeScope, data: loaded });
          await db.meta.put({
            id: mId,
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
      state = freshStateForScope(activeScope);
      return { state, revision: 0, storageHealthy: false, error: lastError };
    }
  }

  async function syncFromDbIfStale() {
    if (!storageHealthy) return false;
    try {
      const mId = metaIdFor(activeScope);
      const metaRow = await db.meta.get(mId);
      const dbRev = Number.isFinite(metaRow?.revision) ? metaRow.revision : 0;
      if (dbRev <= revision) return false;
      const dataRow = await db.data.get(activeScope);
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

    const scope = activeScope;
    const mId = metaIdFor(scope);
    const work = async () => {
      let committedRev = expectedRev;
      let rebased = false;
      let aborted = false;
      await db.transaction("rw", db.data, db.meta, db.outbox, async () => {
        const dataRow = await db.data.get(scope);
        const metaRow = await db.meta.get(mId);
        const dbRev = Number.isFinite(metaRow?.revision) ? metaRow.revision : 0;

        const base =
          dataRow?.data != null
            ? hydrateState(dataRow.data, dayFn()).state
            : hydrateState(state, dayFn()).state;

        const prevSnap = scope !== PERSONAL_ID ? structuredClone(base) : null;
        if (dbRev > expectedRev && metaRow?.lastTab !== tabId) {
          rebased = true;
        }
        const mRes = mutatorFn(base);
        if (mRes === false) {
          aborted = true;
          return;
        }
        const nextRev = Math.max(dbRev, expectedRev) + 1;
        await db.data.put({ id: scope, data: base });
        await db.meta.put({
          ...(metaRow || {}),
          id: mId,
          revision: nextRev,
          schemaVersion: SCHEMA_VERSION,
          updatedAt: Date.now(),
          lastTab: tabId,
        });
        const opsToQueue =
          Array.isArray(opts.outboxOps) && opts.outboxOps.length
            ? opts.outboxOps
            : prevSnap && !opts.skipOutbox
              ? diffStateToOutboxOps(prevSnap, base, metaRow?.syncRevs || {}, opts)
              : [];
        if (opsToQueue.length) {
          const ts = Date.now();
          for (const op of opsToQueue) {
            await db.outbox.add({
              id: op.id || op.opId || uid(),
              scope,
              opId: op.opId || op.id || uid(),
              entity: op.entity || op.entityType || "unknown",
              recordId: op.recordId || op.entityId || "",
              action: op.action || op.opType || "upsert",
              baseRevision: Number(op.baseRevision || 0),
              fields: op.fields || {},
              deltas: op.deltas || {},
              deletedAt: op.deletedAt || null,
              ts,
              retries: 0,
              nextRetryAt: 0,
              lastError: "",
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
      broadcastRev(committedRev, scope);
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
    const scope = activeScope;
    const mId = metaIdFor(scope);
    const bId = backupIdFor(scope);
    const work = async () => {
      let nextRev = revision + 1;
      await db.transaction("rw", db.data, db.meta, db.outbox, db.photos, async () => {
        const curRow = await db.data.get(scope);
        const curMeta = await db.meta.get(mId);
        const dbRev = Number.isFinite(curMeta?.revision)
          ? curMeta.revision
          : revision;
        const prevSnap = curRow?.data ? hydrateState(curRow.data, dayFn()).state : structuredClone(state);
        await db.data.put({
          id: bId,
          data: curRow?.data ?? state,
          savedAt: Date.now(),
          rev: dbRev,
        });
        const cleanIncoming = structuredClone(validatedState);
        await offloadPhotosInState(cleanIncoming);
        await warmPhotoCache(cleanIncoming);
        nextRev = dbRev + 1;
        await db.data.put({ id: scope, data: cleanIncoming });
        await db.meta.put({
          ...(curMeta || {}),
          id: mId,
          revision: nextRev,
          schemaVersion: SCHEMA_VERSION,
          updatedAt: Date.now(),
          lastTab: tabId,
        });
        if (scope !== PERSONAL_ID && prevSnap) {
          const ops = diffStateToOutboxOps(prevSnap, cleanIncoming, curMeta?.syncRevs || {});
          const ts = Date.now();
          for (const op of ops) {
            await db.outbox.add({ ...op, id: op.opId, scope, ts, retries: 0, nextRetryAt: 0 });
          }
        }
        state = cleanIncoming;
      });
      revision = nextRev;
      storageHealthy = true;
      lastError = "";
      broadcastRev(nextRev, scope);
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
      const row = await db.data.get(backupIdFor(activeScope));
      return row?.data ? { exists: true, savedAt: row.savedAt || 0 } : { exists: false, savedAt: 0 };
    } catch {
      return { exists: false, savedAt: 0 };
    }
  }

  async function rollbackPreRestore() {
    const scope = activeScope;
    const mId = metaIdFor(scope);
    const bId = backupIdFor(scope);
    const work = async () => {
      let restoredState = null;
      let nextRev = revision + 1;
      await db.transaction("rw", db.data, db.meta, async () => {
        const backupRow = await db.data.get(bId);
        if (!backupRow?.data) {
          throw new Error("No pre-restore snapshot found.");
        }
        const curMeta = await db.meta.get(mId);
        const dbRev = Number.isFinite(curMeta?.revision)
          ? curMeta.revision
          : revision;
        const hydrated = hydrateState(backupRow.data, dayFn()).state;
        await offloadPhotosInState(hydrated);
        await warmPhotoCache(hydrated);
        nextRev = dbRev + 1;
        await db.data.put({ id: scope, data: hydrated });
        await db.meta.put({
          ...(curMeta || {}),
          id: mId,
          revision: nextRev,
          schemaVersion: SCHEMA_VERSION,
          updatedAt: Date.now(),
          lastTab: tabId,
        });
        restoredState = hydrated;
      });
      state = restoredState;
      revision = nextRev;
      broadcastRev(nextRev, scope);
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
      if (msg.scope && msg.scope !== activeScope) return;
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

  async function getGlobalMeta(keyName) {
    if (!storageHealthy) return null;
    try {
      const row = await db.meta.get(`global:${keyName}`);
      return row ? row.value : null;
    } catch {
      return null;
    }
  }

  async function setGlobalMeta(keyName, value) {
    if (!storageHealthy) return;
    if (value == null) {
      await db.meta.delete(`global:${keyName}`);
    } else {
      await db.meta.put({ id: `global:${keyName}`, value, updatedAt: Date.now() });
    }
  }

  async function getScopeMeta(scope = activeScope) {
    if (!storageHealthy) return null;
    return (await db.meta.get(metaIdFor(scope))) || null;
  }

  async function peekScopeState(scope = PERSONAL_ID) {
    try {
      const row = await db.data.get(scope);
      return row?.data ? hydrateState(row.data, dayFn()).state : null;
    } catch {
      return null;
    }
  }

  async function setScope(nextScope) {
    const cleanScope = nextScope || PERSONAL_ID;
    const run = txQueue.then(() => load(cleanScope));
    txQueue = run.catch(() => {});
    return run;
  }

  async function mergeFromScope(fromScope, mergeFn) {
    const targetScope = activeScope;
    const mId = metaIdFor(targetScope);
    const work = async () => {
      await db.transaction("rw", db.data, db.meta, db.outbox, async () => {
        const fromRow = await db.data.get(fromScope);
        if (!fromRow?.data) return;
        const curRow = await db.data.get(targetScope);
        const curMeta = await db.meta.get(mId);
        const base = curRow?.data
          ? hydrateState(curRow.data, dayFn()).state
          : freshStateForScope(targetScope);
        const prevSnap = structuredClone(base);
        const merged = mergeFn(base, fromRow.data, dayFn());
        const ops = targetScope !== PERSONAL_ID
          ? diffStateToOutboxOps(prevSnap, merged, curMeta?.syncRevs || {})
          : [];
        const dbRev = Number.isFinite(curMeta?.revision) ? curMeta.revision : 0;
        const nextRev = dbRev + 1;
        await db.data.put({ id: targetScope, data: merged });
        await db.meta.put({
          ...(curMeta || {}),
          id: mId,
          revision: nextRev,
          schemaVersion: SCHEMA_VERSION,
          updatedAt: Date.now(),
          lastTab: tabId,
        });
        const ts = Date.now();
        for (const op of ops) {
          await db.outbox.add({ ...op, id: op.opId, scope: targetScope, ts, retries: 0, nextRetryAt: 0 });
        }
        state = merged;
        revision = nextRev;
      });
    };
    const run = txQueue.then(work);
    txQueue = run.catch(() => {});
    return run;
  }

  async function purgeScopeCache(scope) {
    if (!scope || scope === PERSONAL_ID) return;
    await db.transaction("rw", db.data, db.meta, db.outbox, async () => {
      await db.data.delete(scope);
      await db.meta.delete(metaIdFor(scope));
      await db.data.delete(backupIdFor(scope));
      await db.outbox.where("scope").equals(scope).delete();
    });
    photoCache.clear();
  }

  async function getOutboxOps(scope = activeScope, limit = 50) {
    if (!storageHealthy) return [];
    const rows = await db.outbox.where("scope").equals(scope).toArray();
    rows.sort((a, b) => a.seq - b.seq);
    return rows.slice(0, limit);
  }

  async function ackOutboxOps(scope, seqIds = [], opIds = []) {
    if (!seqIds.length && !opIds.length) return;
    const mId = metaIdFor(scope);
    await db.transaction("rw", db.outbox, db.meta, async () => {
      if (seqIds.length) await db.outbox.bulkDelete(seqIds);
      if (opIds.length) {
        const curMeta = (await db.meta.get(mId)) || { id: mId };
        const prev = Array.isArray(curMeta.ackedOpIds) ? curMeta.ackedOpIds : [];
        curMeta.ackedOpIds = [...prev, ...opIds].slice(-250);
        await db.meta.put(curMeta);
      }
    });
  }

  async function markOutboxError(seqIds = [], msg = "", nextRetryAt = 0) {
    if (!seqIds.length) return;
    await db.transaction("rw", db.outbox, async () => {
      for (const seq of seqIds) {
        const row = await db.outbox.get(seq);
        if (row) {
          row.retries = Number(row.retries || 0) + 1;
          row.lastError = msg;
          row.nextRetryAt = nextRetryAt;
          await db.outbox.put(row);
        }
      }
    });
  }

  async function applyRemoteBatch(scope, changes = [], nextCursor = 0) {
    const mId = metaIdFor(scope);
    let conflicts = [];
    const work = async () => {
      await db.transaction("rw", db.data, db.meta, db.outbox, async () => {
        const curRow = await db.data.get(scope);
        const curMeta = (await db.meta.get(mId)) || {};
        const pending = await db.outbox.where("scope").equals(scope).toArray();
        const revMap = { ...(curMeta.syncRevs || {}) };
        const ackedSet = new Set(Array.isArray(curMeta.ackedOpIds) ? curMeta.ackedOpIds : []);
        let nextState = curRow?.data
          ? hydrateState(curRow.data, dayFn()).state
          : freshStateForScope(scope);

        for (const ch of changes) {
          if (ch.opId && ackedSet.has(ch.opId)) {
            if (ch.revision && ch.entity && ch.recordId) {
              revMap[`${ch.entity}:${ch.recordId}`] = {
                rev: ch.revision,
                deleted: Boolean(ch.deletedAt || ch.action === "delete"),
              };
            }
            continue;
          }
          // Non-echo remote change: merge safely against any still-pending local ops
          const res = applyRemoteChangeToState(nextState, ch, pending, revMap, dayFn());
          nextState = res.state;
          if (ch.action === "delete" || ch.deletedAt) {
            const obsoleteSeqs = pending
              .filter((op) => op.entity === ch.entity && op.recordId === ch.recordId && op.action !== "delete")
              .map((op) => op.seq);
            if (obsoleteSeqs.length) await db.outbox.bulkDelete(obsoleteSeqs);
          } else if (res.conflicts?.length) {
            conflicts.push(...res.conflicts);
            for (const c of res.conflicts) {
              const matchingOp = pending.find(
                (op) => op.entity === c.entity && op.recordId === c.recordId && op.fields && c.field in op.fields,
              );
              if (matchingOp) {
                matchingOp.baseRevision = ch.revision;
                if (c.field === "note" || c.field === "why") {
                  const rec =
                    c.entity === "daily_logs"
                      ? nextState.days?.[c.recordId]
                      : nextState[c.entity]?.find?.((x) => x.id === c.recordId);
                  if (rec && typeof rec[c.field] === "string") {
                    matchingOp.fields[c.field] = rec[c.field];
                  }
                }
                await db.outbox.put(matchingOp);
              }
            }
          }
        }

        const dbRev = Number.isFinite(curMeta.revision) ? curMeta.revision : 0;
        const nextRev = dbRev + 1;
        await db.data.put({ id: scope, data: nextState });
        await db.meta.put({
          ...curMeta,
          id: mId,
          revision: nextRev,
          schemaVersion: SCHEMA_VERSION,
          syncCursor: Math.max(Number(curMeta.syncCursor || 0), Number(nextCursor || 0)),
          syncRevs: revMap,
          updatedAt: Date.now(),
          lastTab: tabId,
        });
        if (scope === activeScope) {
          state = nextState;
          revision = nextRev;
        }
      });
      if (scope === activeScope) broadcastRev(revision, scope);
      return { ok: true, conflicts };
    };
    const run = txQueue.then(work);
    txQueue = run.catch(() => {});
    return run;
  }

  async function getPhotoRecord(photoId) {
    if (!photoId) return null;
    try {
      return (await db.photos.get(photoId)) || null;
    } catch {
      return null;
    }
  }

  return {
    db,
    load,
    mutate,
    savePhoto,
    getPhotoRecord,
    getPhotoUrl,
    exportPortableBackup,
    restoreBackup,
    hasPreRestoreBackup,
    rollbackPreRestore,
    syncFromDbIfStale,
    getScope: () => activeScope,
    setScope,
    getGlobalMeta,
    setGlobalMeta,
    getScopeMeta,
    peekScopeState,
    mergeFromScope,
    purgeScopeCache,
    getOutboxOps,
    ackOutboxOps,
    markOutboxError,
    applyRemoteBatch,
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
