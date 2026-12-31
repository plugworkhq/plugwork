/* PlugWork service worker — offline shell only. Never cache API/signup data. */
const CACHE = "plugwork-shell-v17-sango-jobs";
const SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/support-widget.js",
  "/plugwork-app-icon-rounded-1024.png",
  "/plugwork-app-icon-rounded-1024.png",
  "/plugwork-app-icon-rounded-1024.png",
  "/plugwork-app-icon-rounded-1024.png",
  "/plugwork-app-icon-rounded-1024.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Signup/API and cross-origin (photos) always go to network, never cached here.
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    // Network-first so fresh jobs/copy win; cached shell when offline.
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put("/index.html", copy));
          return res;
        })
        .catch(() => caches.match("/index.html", { ignoreSearch: true }))
    );
    return;
  }

  // Cache-first for same-origin static shell assets.
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        })
    )
  );
});
