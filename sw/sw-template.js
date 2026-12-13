/*
 * 蟻界 - ANT WORLD - Service Worker（オフライン用）
 * ビルド時（vite.config.ts）に VERSION と ASSETS が埋め込まれ、dist/sw.js になる。
 * パスはスコープからの相対なので GitHub Pages のサブディレクトリでも動く。
 * セーブデータは IndexedDB にあり、キャッシュを消しても影響しない。
 */
const VERSION = '__VERSION__';
const CACHE_PREFIX = 'ant-world-';
const CACHE_NAME = CACHE_PREFIX + VERSION;
const ASSETS = __ASSETS__;
const scopeUrl = (p) => new URL(p, self.registration.scope).href;
const INDEX_URL = scopeUrl('index.html');

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS.map((p) => new Request(scopeUrl(p), { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'GET_VERSION' && event.ports[0]) event.ports[0].postMessage({ version: VERSION });
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cached = await caches.match(INDEX_URL, { ignoreVary: true });
      if (cached) return cached;
      return fetch(req);
    })());
    return;
  }
  // vite preview 等が Vary: Origin を返すと一致しないので ignoreVary
  event.respondWith((async () => {
    const cached = (await caches.match(req, { ignoreVary: true })) || (await caches.match(req, { ignoreVary: true, ignoreSearch: true }));
    if (cached) return cached;
    return fetch(req);
  })());
});
