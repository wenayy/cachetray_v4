const CACHE = 'cachetray-phone-v17';
// Cloudflare Pages redirects /received.html -> /received; cache the final URL,
// because a redirected response cannot be served for a navigation.
const SHELL = ['/received', '/received.css?v=16', '/received.js?v=16', '/transfer-config.js?v=16', '/vendor/jsQR.js?v=1', '/logo-icon.png', '/icon-192.png', '/icon-512.png'];
const FRESH_ASSETS = new Set(['/received', '/received.html', '/received.css', '/received.js', '/transfer-config.js']);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))));
  self.clients.claim();
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  const options = FRESH_ASSETS.has(url.pathname) ? { cache: 'no-store' } : undefined;
  event.respondWith(fetch(event.request, options).catch(async () =>
    (await caches.match(event.request, { ignoreSearch: event.request.mode === 'navigate' }))
    || (event.request.mode === 'navigate' && url.pathname.startsWith('/received') ? caches.match('/received') : undefined)
    || Response.error()));
});
