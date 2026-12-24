import http from "node:http";
import crypto from "node:crypto";

const EXPECTED_SCOPE = "https://www.googleapis.com/auth/drive.appdata";

function parseMultipartRelated(buf, contentType) {
  const m = /boundary=([^;\s]+)/i.exec(contentType || "");
  if (!m) throw new Error("Missing multipart boundary");
  const boundary = m[1].replace(/^"|"$/g, "");
  const delim = Buffer.from(`--${boundary}`);
  const parts = [];
  let pos = buf.indexOf(delim);
  while (pos !== -1) {
    let start = pos + delim.length;
    if (buf[start] === 45 && buf[start + 1] === 45) break; // -- closing
    if (buf[start] === 13 && buf[start + 1] === 10) start += 2;
    const next = buf.indexOf(delim, start);
    if (next === -1) break;
    let end = next;
    if (buf[end - 2] === 13 && buf[end - 1] === 10) end -= 2;
    const partBuf = buf.subarray(start, end);
    const hdrEnd = partBuf.indexOf(Buffer.from("\r\n\r\n"));
    if (hdrEnd !== -1) {
      const headersRaw = partBuf.subarray(0, hdrEnd).toString("utf8");
      const body = partBuf.subarray(hdrEnd + 4);
      const ctMatch = /content-type:\s*([^\r\n]+)/i.exec(headersRaw);
      parts.push({
        contentType: ctMatch ? ctMatch[1].trim() : "application/octet-stream",
        body,
      });
    }
    pos = next;
  }
  return parts;
}

export function createMockGdriveServer() {
  const tokens = new Map(); // token -> { email, permissionId, expiresAt }
  const users = new Map(); // email -> { permissionId, files: Map<id, { id, name, mimeType, bytes, modifiedTime }>, events: [], quotaExceeded: false, rateLimitLeft: 0 }

  function ensureUser(email) {
    const clean = String(email || "user@gmail.com").trim().toLowerCase();
    if (!users.has(clean)) {
      users.set(clean, {
        email: clean,
        permissionId: "gperm_" + crypto.createHash("sha256").update(clean).digest("hex").slice(0, 12),
        files: new Map(),
        events: [],
        quotaExceeded: false,
        rateLimitLeft: 0,
      });
    }
    return users.get(clean);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });
  }

  function authUser(req) {
    const hdr = String(req.headers.authorization || "");
    const m = /^Bearer\s+(.+)$/i.exec(hdr);
    if (!m) return null;
    const info = tokens.get(m[1]);
    if (!info || info.expiresAt <= Date.now()) return null;
    return ensureUser(info.email);
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }

    const url = new URL(req.url || "/", "http://127.0.0.1");

    const sendJson = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(obj));
    };

    try {
      // Mock public browser OAuth token endpoint (asserts minimal scope & zero client_secret)
      if (url.pathname === "/token" && req.method === "POST") {
        const raw = await readBody(req);
        const body = JSON.parse(raw.toString("utf8") || "{}");
        if (body.scope !== EXPECTED_SCOPE) {
          return sendJson(400, { error: "invalid_scope", requested: body.scope });
        }
        if ("client_secret" in body) {
          return sendJson(400, { error: "client_secret_must_never_be_sent" });
        }
        const u = ensureUser(body.email || "user@gmail.com");
        const tok = "gdrv_" + crypto.randomBytes(16).toString("hex");
        tokens.set(tok, {
          email: u.email,
          permissionId: u.permissionId,
          expiresAt: Date.now() + 3600 * 1000,
        });
        return sendJson(200, {
          access_token: tok,
          expires_in: 3600,
          token_type: "Bearer",
          scope: EXPECTED_SCOPE,
        });
      }

      const u = authUser(req);
      if (!u) {
        return sendJson(401, { error: { code: 401, message: "Invalid Credentials" } });
      }

      if (u.rateLimitLeft > 0) {
        u.rateLimitLeft -= 1;
        return sendJson(429, { error: { code: 429, message: "User Rate Limit Exceeded" } });
      }

      // GET /drive/v3/about
      if (url.pathname === "/drive/v3/about" && req.method === "GET") {
        let usage = 0;
        for (const f of u.files.values()) usage += f.bytes.length;
        return sendJson(200, {
          user: {
            emailAddress: u.email,
            permissionId: u.permissionId,
          },
          storageQuota: {
            limit: String(15 * 1024 * 1024 * 1024),
            usage: String(usage),
          },
        });
      }

      // GET /drive/v3/files?spaces=appDataFolder
      if (url.pathname === "/drive/v3/files" && req.method === "GET") {
        if (url.searchParams.get("spaces") !== "appDataFolder") {
          return sendJson(403, { error: { code: 403, message: "Only appDataFolder permitted" } });
        }
        const list = [...u.files.values()].map((f) => ({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          size: String(f.bytes.length),
          modifiedTime: f.modifiedTime,
        }));
        return sendJson(200, { files: list });
      }

      // POST /upload/drive/v3/files?uploadType=multipart
      if (url.pathname === "/upload/drive/v3/files" && req.method === "POST") {
        if (u.quotaExceeded) {
          return sendJson(403, {
            error: {
              code: 403,
              message: "The user's Drive storage quota has been exceeded.",
              errors: [{ reason: "storageQuotaExceeded" }],
            },
          });
        }
        const raw = await readBody(req);
        const parts = parseMultipartRelated(raw, req.headers["content-type"] || "");
        if (parts.length < 2) {
          return sendJson(400, { error: "Invalid multipart payload" });
        }
        const meta = JSON.parse(parts[0].body.toString("utf8"));
        if (!Array.isArray(meta.parents) || !meta.parents.includes("appDataFolder")) {
          return sendJson(403, { error: "Uploads must target appDataFolder only" });
        }
        const id = "f_" + crypto.randomBytes(8).toString("hex");
        const rec = {
          id,
          name: String(meta.name || "unnamed"),
          mimeType: parts[1].contentType || "application/octet-stream",
          bytes: Buffer.from(parts[1].body),
          modifiedTime: new Date().toISOString(),
        };
        u.files.set(id, rec);
        u.events.push({ type: "upload", id, name: rec.name, size: rec.bytes.length, ts: Date.now() });
        return sendJson(200, {
          id: rec.id,
          name: rec.name,
          size: String(rec.bytes.length),
          modifiedTime: rec.modifiedTime,
        });
      }

      // GET /drive/v3/files/:id?alt=media  OR  DELETE /drive/v3/files/:id
      const fileMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
      if (fileMatch) {
        const fid = decodeURIComponent(fileMatch[1]);
        const rec = u.files.get(fid);
        if (!rec) {
          return sendJson(404, { error: { code: 404, message: "File not found in this user's appDataFolder" } });
        }
        if (req.method === "GET") {
          res.writeHead(200, { "Content-Type": rec.mimeType || "application/octet-stream" });
          return res.end(rec.bytes);
        }
        if (req.method === "DELETE") {
          u.files.delete(fid);
          u.events.push({ type: "delete", id: fid, name: rec.name, ts: Date.now() });
          res.writeHead(204);
          return res.end();
        }
      }

      return sendJson(404, { error: "Not found", path: url.pathname });
    } catch (err) {
      return sendJson(500, { error: err?.message || "Internal mock error" });
    }
  });

  return {
    listen: () =>
      new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const { port } = server.address();
          resolve(`http://127.0.0.1:${port}`);
        });
      }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
    getUserFiles: (email) => [...ensureUser(email).files.values()],
    getUserEvents: (email) => [...ensureUser(email).events],
    expireUserTokens: (email) => {
      const clean = String(email).trim().toLowerCase();
      for (const [tok, info] of tokens.entries()) {
        if (info.email === clean) tokens.delete(tok);
      }
    },
    setQuotaExceeded: (email, flag) => {
      ensureUser(email).quotaExceeded = Boolean(flag);
    },
    setRateLimitCount: (email, n) => {
      ensureUser(email).rateLimitLeft = Number(n) || 0;
    },
  };
}
