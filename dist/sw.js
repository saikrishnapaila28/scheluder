const CACHE = "daybloom-v22",
  shell = [
    "./",
    "./index.html",
    "./style.css",
    "./glass.css",
    "./scene.js",
    "./store.js",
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
    "./assets/fraunces.woff2",
    "./assets/hills.webp",
    "./assets/flowers.webp",
    "./assets/bloom.svg",
    "./assets/icon192.png",
    "./assets/icon512.png",
    "./manifest.webmanifest",
  ];
self.addEventListener("install", (e) =>
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(shell))
      .then(() => self.skipWaiting()),
  ),
);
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
self.addEventListener("fetch", (e) => {
  if (
    e.request.method !== "GET" ||
    !shell.some(
      (p) => new URL(p, self.registration.scope).href === e.request.url,
    )
  )
    return;
  e.respondWith(
    fetch(e.request)
      .then(async (r) => {
        if (r.ok && r.type === "basic" && !r.redirected) {
          const c = await caches.open(CACHE);
          await c.put(e.request, r.clone());
        }
        return r;
      })
      .catch(() => caches.match(e.request)),
  );
});
