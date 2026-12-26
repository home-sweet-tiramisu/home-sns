// アプリの画面とコードを端末にとっておき、電波が弱くても画面が開くようにする。
// api.github.com への呼び出しには手を出さない（記事・写真・トークンはここを通さない）。
// ネットから先に取り、そのときブラウザのHTTPキャッシュを使わずサーバーに確かめる。GitHub Pages は max-age=600 を返すため。
// 配り直すたびに VERSION を上げる。上げると service worker が替わり、開いている画面は1回だけ読み直される。

const VERSION = 'v18';
const SHELL = `home-sns-shell-${VERSION}`;
const FILES = [
  './',
  './index.html',
  './styles.css',
  './config.js',
  './manifest.webmanifest',
  './src/app.js',
  './src/auth.js',
  './src/blobstore.js',
  './src/crop.js',
  './src/github.js',
  './src/icons.js',
  './src/image.js',
  './src/issuelist.js',
  './src/issues.js',
  './src/names.js',
  './src/reactions.js',
  './src/repo.js',
  './src/time.js',
  './src/timeline.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (ev) => {
  // HTTPキャッシュの古いファイルをとっておかないよう、サーバーから取り直す
  ev.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('home-sns-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// 同じ場所のファイルは、まずネットから取り、取れなければとっておいたものを出す
self.addEventListener('fetch', (ev) => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // 画面の読み込み（navigate）の Request は、そのまま中身を替えて作り直せないので、URL から作る
  const req = ev.request.mode === 'navigate'
    ? new Request(ev.request.url, { cache: 'no-cache', credentials: 'same-origin' })
    : new Request(ev.request, { cache: 'no-cache' });
  ev.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(ev.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(ev.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))),
  );
});

// 画面に今の版を出せるよう、聞かれたら答える
self.addEventListener('message', (ev) => {
  if (ev.data?.type === 'version') ev.source?.postMessage({ type: 'version', version: VERSION });
});
