const CACHE = "daybloom-v29";
const shell = [
  "./",
  "./index.html",
  "./privacy",
  "./style.css",
  "./glass.css",
  "./scene.js",
  "./store.js",
  "./sync.js",
  "./sync-gdrive.js",
  "./config.js",
  "./manual.js",
  "./audio.js",
  "./assets/pond-day.webp",
  "./assets/pond.webp",
  "./assets/meadow-day.webp",
  "./assets/meadow.webp",
  "./assets/serif.woff2",
  "./app.js",
  "./model.js",
  "./assets/vendor.js",
  "./assets/dm-sans.woff2",
  "./assets/bloom.svg",
  "./assets/icon192.png",
  "./assets/icon512.png",
  "./manifest.webmanifest",
];

async function cleanResponse(res) {
  if (!res.redirected) return res;
  const body = await res.blob();
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) =>
        Promise.all(
          shell.map(async (p) => {
            const req = new Request(p, { cache: "reload" });
            const res = await fetch(req);
            if (!res.ok) throw new Error(`Precache failed: ${p} (${res.status})`);
            await c.put(p, await cleanResponse(res));
          }),
        ),
      )
      .then(() => {
        // Only activate immediately on first install (no active controller yet);
        // updates wait safely so active forms, outbox & timers are never interrupted.
        if (!self.registration.active) return self.skipWaiting();
      }),
  );
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("daybloom-") && k !== CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);

function isStaticShellRequest(req) {
  if (req.method !== "GET") return false;
  if (req.headers.has("authorization") || req.headers.has("apikey")) return false;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return false;
  // Never cache proxy auth API, Supabase API, auth callbacks, or private storage URLs
  if (
    u.pathname.startsWith("/api/") ||
    u.pathname.includes("/auth/") ||
    u.pathname.includes("/rest/") ||
    u.pathname.includes("/storage/")
  ) {
    return false;
  }
  if (u.pathname === "/privacy.html") return true;
  return shell.some((p) => {
    const abs = new URL(p, self.registration.scope);
    return abs.origin === u.origin && abs.pathname === u.pathname;
  });
}

self.addEventListener("fetch", (e) => {
  if (!isStaticShellRequest(e.request)) return;
  e.respondWith(
    fetch(e.request)
      .then(async (r) => {
        if (r.ok && r.type === "basic" && !r.redirected) {
          const c = await caches.open(CACHE);
          await c.put(e.request, r.clone());
        }
        return r;
      })
      .catch(async () => {
        const hit = await caches.match(e.request, { ignoreSearch: true });
        if (hit) return hit;
        const u = new URL(e.request.url);
        if (u.pathname === "/privacy.html") {
          return caches.match("./privacy", { ignoreSearch: true });
        }
        return undefined;
      }),
  );
});
