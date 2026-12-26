const cacheName = 'crm-shell-v1';
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.add('/')).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(fetch(event.request).then(response => { if (response.ok) { const copy = response.clone(); void caches.open(cacheName).then(cache => cache.put('/', copy)); } return response; }).catch(() => caches.match('/')));
  } else if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => { if (response.ok) { const copy = response.clone(); void caches.open(cacheName).then(cache => cache.put(event.request, copy)); } return response; })));
  }
});
