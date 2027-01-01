// Only public application files belong in this cache. Never cache API responses.
const cacheName = 'wenbin-shell-__BUILD__';
const assets = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png'];
self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await cache.addAll(assets.map((x) => new Request(x, { cache: 'reload' })));
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith('wenbin-shell-') && key !== cacheName) await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = url.pathname === '/index.html' ? '/' : url.pathname;
  if (!assets.includes(key)) return;
  event.respondWith(
    (async () => {
      try {
        const res = await fetch(event.request, { signal: AbortSignal.timeout(5000) });
        if (res.ok) return res;
      } catch {}
      return (await (await caches.open(cacheName)).match(key)) || Response.error();
    })(),
  );
});

// Confirm the active worker owns a complete shell, including after storage eviction.
self.addEventListener('message', (event) => {
  if (event.data !== 'check-shell' || !event.ports[0]) return;
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(cacheName);
        const ready = async () => (await Promise.all(assets.map((a) => cache.match(a)))).every((r) => r?.ok);
        if (!(await ready())) await cache.addAll(assets.map((a) => new Request(a, { cache: 'reload' })));
        event.ports[0].postMessage(await ready());
      } catch {
        event.ports[0].postMessage(false);
      }
    })(),
  );
});
