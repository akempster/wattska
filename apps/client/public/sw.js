// Minimal offline support: cache the app shell so a ride can start (and
// continue) without the server. API calls always go to the network.
// v2: drops copies of the app page stored under script names (before missing files were 404s).
const CACHE = 'neutron-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Built files carry a content hash in their name and never change: cache first, so an app
  // loaded before a deploy can still fetch its own parts (the 3D view) after the server moved on.
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(e.request).then(
        (hit) =>
          hit ??
          fetch(e.request).then((res) => {
            if (res.ok && !(res.headers.get('content-type') ?? '').includes('text/html')) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(e.request, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }
  // Everything else: network first, fall back to cache (keeps dev and deploys fresh).
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(e.request).then((hit) => hit ?? (e.request.mode === 'navigate' ? caches.match('/') : undefined)),
      ),
  );
});
