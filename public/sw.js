const CACHE_NAME = 'trudyagin-v2';
// Кешируем только статические ресурсы. HTML-страницы (в т.ч. формы с CSRF) не кешируем,
// чтобы не ломать токены и авторизацию.
const PRECACHE_URLS = [
  '/static/css/app.css',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js'
];
const STATIC_PREFIXES = ['/static/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Кешируем только статические файлы по префиксу /static/
  const isStatic = STATIC_PREFIXES.some(p => url.pathname.startsWith(p));
  if (!isStatic) return; // пропускаем HTML/API
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request).then((networkResponse) => {
        try {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        } catch (e) {}
        return networkResponse;
      }).catch(() => cached);
      return cached || fetchPromise;
    })
  );
});

