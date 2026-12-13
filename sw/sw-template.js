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
      // 1つ前の版は残す：開いたままの古い画面が、あとから計算処理（worker）などを読み込めるように
      .then((keys) => { const old = keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME); return Promise.all(old.slice(0, -1).map((k) => caches.delete(k))); })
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
  // 今の版のキャッシュを先に探す（caches.match は古い版のキャッシュから見つけることがあるため）。
  // 1つ前の版のファイル（開いたままの古い画面が読み込む計算処理など）は、今の版に無い時だけ古いキャッシュから返す。
  // vite preview 等が Vary: Origin を返すと一致しないので ignoreVary
  const lookup = async (r) => {
    const cur = await caches.open(CACHE_NAME);
    return (await cur.match(r, { ignoreVary: true })) || (await cur.match(r, { ignoreVary: true, ignoreSearch: true })) || (await caches.match(r, { ignoreVary: true }));
  };
  if (req.mode === 'navigate') {
    event.respondWith((async () => (await lookup(INDEX_URL)) || fetch(req))());
    return;
  }
  event.respondWith((async () => (await lookup(req)) || fetch(req))());
});
