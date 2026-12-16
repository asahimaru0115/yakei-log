// オフラインでもアプリ本体が開けるようにする Service Worker
// 本体のファイルは「ネット優先・つながらなければ保存分」。地図タイルと検索はキャッシュしない
const CACHE = 'yakei-log-v2';
const FILES = [
  './', 'index.html', 'style.css', 'config.js', 'manifest.webmanifest',
  'js/app.js', 'js/db.js', 'js/csv.js', 'js/geo.js',
  'lib/leaflet.js', 'lib/leaflet.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('.csv')) return; // data/spots.csv は毎回ネットから
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })
        .then((r) => r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))),
  );
});
