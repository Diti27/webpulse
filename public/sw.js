// WebPulse Service Worker: makes the app open without a network.
// - Pages: network first, cached copy when offline.
// - Build assets (/_next/static, content-hashed): cache first.
// - API calls are never cached (the SDK's probes must measure the real network).
const VERSION = "webpulse-v2";
const PAGES = ["/", "/demo", "/results", "/live", "/examples/notes.html", "/sdk/webpulse.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      for (const page of PAGES) {
        try {
          const res = await fetch(page, { cache: "no-store" });
          if (!res.ok) continue;
          await cache.put(page, res.clone());
          // Pre-cache every script/style the page needs, so it also works offline before being visited.
          const html = await res.text();
          const assets = [...new Set(html.match(/\/_next\/static\/[^"'\s)]+/g) || [])];
          await Promise.all(assets.map((a) => cache.add(a).catch(() => undefined)));
        } catch {
          /* offline during install: runtime caching will fill in later */
        }
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
            return res;
          }),
      ),
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(url.pathname, copy));
          return res;
        })
        .catch(async () => (await caches.match(url.pathname)) || (await caches.match("/")) || Response.error()),
    );
    return;
  }

  event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});
