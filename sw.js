/* 디지털노마드 AI 오피스 — 서비스 워커 (앱 셸 캐시) */
const CACHE = "digitalnomad-office-v1.6.22";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=1.6.22",
  "./app.js?v=1.6.22",
  "./data.js?v=1.6.22",
  "./firebase-config.js?v=1.6.22",
  "./manifest.json",
  "./assets/fonts/Pretendard-Regular.woff",
  "./assets/fonts/Pretendard-SemiBold.woff",
  "./assets/fonts/Pretendard-Bold.woff",
  "./assets/fonts/Pretendard-ExtraBold.woff",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/icon-maskable-512.png",
  "./assets/icons/apple-touch-icon.png",
  "./assets/icons/favicon-64.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map(url => new Request(url, { cache: "reload" })))).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("digitalnomad-office-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firebase CDN 등은 그대로 통과

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            event.waitUntil(caches.open(CACHE).then((c) => c.put("./index.html", copy)));
          }
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => cached);
    })
  );
});
