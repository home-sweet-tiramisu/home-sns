// アプリの画面とコードを端末にとっておき、電波が弱くても画面が開くようにする。
// api.github.com への呼び出しには手を出さない（記事・写真・トークンはここを通さない）。
// ネットから先に取るので、直したコードは次に開いたときに出る。FILES を足したり消したりしたら VERSION を上げる。

const VERSION = 'v4';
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
  './src/github.js',
  './src/image.js',
  './src/issues.js',
  './src/names.js',
  './src/repo.js',
  './src/timeline.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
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
  ev.respondWith(
    fetch(ev.request)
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
