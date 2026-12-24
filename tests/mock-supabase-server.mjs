import http from "node:http";

export const MOCK_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.mock";

export function createMockSupabaseServer() {
  const users = new Map(); // email -> { id, email, password }
  const usersById = new Map(); // id -> user
  const tokens = new Map(); // accessToken -> userId
  const userData = new Map(); // userId -> { changeLog: [], seq: 0, records: Map(key -> { rev, deletedAt, data }), opIds: Set(), photos: Map() }
  let faultNextPush = 0;

  function ensureUserDb(uid) {
    if (!userData.has(uid)) {
      userData.set(uid, {
        seq: 0,
        changeLog: [],
        records: new Map(),
        opIds: new Set(),
        photos: new Map(),
      });
    }
    return userData.get(uid);
  }

  function makeToken(uid) {
    const tok = `tok_${uid}_${Math.random().toString(36).slice(2, 10)}`;
    tokens.set(tok, uid);
    return tok;
  }

  function parseJson(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        try {
          const txt = Buffer.concat(chunks).toString("utf8");
          resolve(txt ? JSON.parse(txt) : {});
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  function parseBinary(req) {
    return new Promise((resolve) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => resolve(Buffer.concat(chunks)));
    });
  }

  function sendJson(res, status, obj) {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-upsert",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    });
    res.end(JSON.stringify(obj));
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-upsert",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      });
      res.end();
      return;
    }

    const url = new URL(req.url, "http://127.0.0.1");
    const apikey = req.headers["apikey"] || "";
    if (apikey !== MOCK_ANON_KEY && !url.pathname.startsWith("/test/")) {
      sendJson(res, 401, { msg: "Invalid API key" });
      return;
    }

    // Auth signup
    if (url.pathname === "/auth/v1/signup" && req.method === "POST") {
      const body = await parseJson(req);
      const email = String(body.email || "").toLowerCase().trim();
      const password = String(body.password || "");
      if (!email || password.length < 6) {
        sendJson(res, 400, { msg: "Invalid email or short password" });
        return;
      }
      if (users.has(email)) {
        sendJson(res, 422, { msg: "User already registered" });
        return;
      }
      const id = `uid_${users.size + 1}_${email.replace(/[^a-z0-9]/g, "")}`;
      const u = { id, email, password };
      users.set(email, u);
      usersById.set(id, u);
      ensureUserDb(id);
      const access_token = makeToken(id);
      const refresh_token = `ref_${id}`;
      sendJson(res, 200, {
        user: { id, email, app_metadata: { provider: "email" } },
        access_token,
        refresh_token,
        expires_in: 3600,
      });
      return;
    }

    // Auth password / refresh / otp
    if (url.pathname === "/auth/v1/token" && req.method === "POST") {
      const grant = url.searchParams.get("grant_type");
      const body = await parseJson(req);
      if (grant === "password") {
        const email = String(body.email || "").toLowerCase().trim();
        const u = users.get(email);
        if (!u || u.password !== body.password) {
          sendJson(res, 400, { error_description: "Invalid login credentials" });
          return;
        }
        const access_token = makeToken(u.id);
        sendJson(res, 200, {
          user: { id: u.id, email: u.email, app_metadata: { provider: "email" } },
          access_token,
          refresh_token: `ref_${u.id}`,
          expires_in: 3600,
        });
        return;
      }
      if (grant === "refresh_token") {
        const uid = String(body.refresh_token || "").replace(/^ref_/, "");
        if (!usersById.has(uid)) {
          sendJson(res, 401, { msg: "Invalid refresh token" });
          return;
        }
        const access_token = makeToken(uid);
        sendJson(res, 200, { access_token, refresh_token: `ref_${uid}`, expires_in: 3600 });
        return;
      }
    }

    if (url.pathname === "/auth/v1/logout" && req.method === "POST") {
      const tok = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      tokens.delete(tok);
      sendJson(res, 204, {});
      return;
    }

    // Authenticate bearer for REST/Storage
    const authHdr = String(req.headers.authorization || "");
    const callerTok = authHdr.replace(/^Bearer\s+/i, "");
    const callerUid = tokens.get(callerTok);
    if (!callerUid) {
      sendJson(res, 401, { msg: "JWT missing or unauthorized" });
      return;
    }
    const storeDb = ensureUserDb(callerUid);

    if (url.pathname === "/rest/v1/rpc/apply_daybloom_ops" && req.method === "POST") {
      if (faultNextPush > 0) {
        faultNextPush--;
        sendJson(res, 503, { msg: "Simulated transient server overload" });
        return;
      }
      const body = await parseJson(req);
      const ops = Array.isArray(body.p_ops) ? body.p_ops : [];
      const ackedOpIds = [];
      const conflicts = [];

      for (const op of ops) {
        const { opId, entity, recordId, action = "upsert", baseRevision = 0, fields = {}, deltas = {}, deletedAt = null } = op || {};
        if (!opId || !entity || !recordId) continue;
        if (storeDb.opIds.has(opId)) {
          ackedOpIds.push(opId);
          continue;
        }
        storeDb.opIds.add(opId);
        const key = `${entity}:${recordId}`;
        const existing = storeDb.records.get(key) || { rev: 0, deletedAt: null, data: {} };

        if (existing.deletedAt && action !== "delete" && existing.rev > baseRevision) {
          conflicts.push({ entity, recordId, reason: "tombstoned" });
          ackedOpIds.push(opId);
          continue;
        }

        const nextRev = existing.rev + 1;
        const nextData = { ...existing.data, ...fields };
        if (deltas.water) {
          nextData.water = Math.max(0, Math.min(99, Number(existing.data.water || 0) + Number(deltas.water)));
        }
        if (deltas.breath) {
          nextData.breath = Math.max(0, Math.min(240, Number(existing.data.breath || 0) + Number(deltas.breath)));
        }
        if (deltas.page) {
          const total = Number(nextData.total || existing.data.total || 250);
          nextData.page = Math.max(0, Math.min(total, Number(existing.data.page || 0) + Number(deltas.page)));
        }

        const delTs = action === "delete" ? deletedAt || new Date().toISOString() : existing.deletedAt;
        storeDb.records.set(key, { rev: nextRev, deletedAt: delTs, data: nextData });

        const payloadOut = { ...fields };
        if (deltas.water) payloadOut.water = nextData.water;
        if (deltas.breath) payloadOut.breath = nextData.breath;
        if (deltas.page) payloadOut.page = nextData.page;

        storeDb.seq += 1;
        storeDb.changeLog.push({
          seq: storeDb.seq,
          opId,
          entity,
          recordId,
          action,
          payload: payloadOut,
          deletedAt: action === "delete" ? delTs : null,
          revision: nextRev,
          createdAt: new Date().toISOString(),
        });
        ackedOpIds.push(opId);
      }

      sendJson(res, 200, { ackedOpIds, cursor: storeDb.seq, conflicts });
      return;
    }

    if (url.pathname === "/rest/v1/rpc/pull_daybloom_changes" && req.method === "POST") {
      const body = await parseJson(req);
      const after = Number(body.p_after_seq || 0);
      const changes = storeDb.changeLog.filter((c) => c.seq > after);
      sendJson(res, 200, { cursor: storeDb.seq, changes });
      return;
    }

    // Strict RLS table read/delete check
    if (url.pathname.startsWith("/rest/v1/")) {
      const tbl = url.pathname.replace("/rest/v1/", "");
      const qUid = url.searchParams.get("user_id")?.replace(/^eq\./, "");
      if (qUid && qUid !== callerUid) {
        // Strict RLS: another user's rows are completely invisible / denied
        sendJson(res, req.method === "DELETE" ? 403 : 200, req.method === "DELETE" ? { msg: "RLS denied" } : []);
        return;
      }
      if (req.method === "GET") {
        const rows = [];
        for (const [k, rec] of storeDb.records) {
          if (k.startsWith(tbl + ":")) rows.push({ id: k.split(":")[1], ...rec.data, deletedAt: rec.deletedAt, revision: rec.rev });
        }
        sendJson(res, 200, rows);
        return;
      }
      if (req.method === "DELETE") {
        storeDb.records.clear();
        storeDb.changeLog.length = 0;
        storeDb.seq = 0;
        sendJson(res, 200, { deleted: true });
        return;
      }
    }

    // Private Storage `goal-photos/<uid>/<file>` with strict RLS path check
    if (url.pathname.startsWith("/storage/v1/object/")) {
      const authPrefix = "/storage/v1/object/authenticated/goal-photos/";
      const objPrefix = "/storage/v1/object/goal-photos/";
      const rel = url.pathname.startsWith(authPrefix)
        ? url.pathname.slice(authPrefix.length)
        : url.pathname.startsWith(objPrefix)
          ? url.pathname.slice(objPrefix.length)
          : "";
      const [ownerUid] = rel.split("/");
      if (!ownerUid || ownerUid !== callerUid) {
        sendJson(res, 403, { error: "Storage RLS policy violation: cross-account access blocked" });
        return;
      }
      if (req.method === "POST") {
        const buf = await parseBinary(req);
        storeDb.photos.set(rel, {
          buf,
          type: req.headers["content-type"] || "image/png",
        });
        sendJson(res, 200, { Key: `goal-photos/${rel}` });
        return;
      }
      if (req.method === "GET") {
        const fileObj = storeDb.photos.get(rel);
        if (!fileObj) {
          sendJson(res, 404, { error: "Not found" });
          return;
        }
        res.writeHead(200, {
          "Content-Type": fileObj.type,
          "Access-Control-Allow-Origin": "*",
        });
        res.end(fileObj.buf);
        return;
      }
      if (req.method === "DELETE") {
        storeDb.photos.delete(rel);
        sendJson(res, 200, { deleted: true });
        return;
      }
    }

    sendJson(res, 404, { msg: "Not found: " + url.pathname });
  });

  return {
    setFaultNextPush(count) {
      faultNextPush = count;
    },
    getStats() {
      const summary = {};
      for (const [uid, db] of userData) {
        summary[uid] = {
          seq: db.seq,
          records: db.records.size,
          photos: db.photos.size,
          changeCount: db.changeLog.length,
        };
      }
      return summary;
    },
    listen() {
      return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          resolve(`http://127.0.0.1:${addr.port}`);
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
