// fuel-analyzer service worker — v5 (auto-update)
const CACHE = 'fuel-analyzer-v5';
const ASSETS = ['./','./index.html','./style.css','./app.js','./manifest.json','./icon-192.png','./icon-512.png'];

// Новая версия устанавливается и сразу активируется — без ожидания закрытых вкладок
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-first для html/css/js: свежие файлы подтягиваются сразу при обновлении,
// кэш остаётся запасным вариантом на случай офлайна.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const dest = e.request.destination;
  const networkFirst = dest === 'document' || dest === 'script' || dest === 'style';

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (networkFirst || dest === 'manifest') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(e.request).then((r) => r || (dest === 'document' ? caches.match('./index.html') : r))
      )
  );
});
