const CACHE = 'fuel-v11';
const CORE = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'manifest.json',
  'app-version.json',
  'icon-192.png',
  'icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const file = url.pathname.split('/').pop() || 'index.html';
  const netFirst =
    req.mode === 'navigate' ||
    file.endsWith('.html') ||
    file.endsWith('.css') ||
    file.endsWith('.js') ||
    file === 'app-version.json';

  if (netFirst) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() =>
          caches.match(req).then((r) => r || caches.match('index.html'))
        )
    );
  } else {
    e.respondWith(
      caches.match(req).then((r) => {
        const fetched = fetch(req)
          .then((res) => {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
            return res;
          })
          .catch(() => r);
        return r || fetched;
      })
    );
  }
});
