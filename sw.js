// 앱 화면 파일을 저장해 빨리 열리게 한다(시세는 항상 새로 받음).
const CACHE = 'btcsim-v0.7.1';
const FILES = ['./', 'gate.js', 'index.html', 'css/app.css', 'css/rot.css', 'css/inst.css', 'js/engine.js', 'js/feed.js', 'js/chart.js', 'js/replay.js', 'js/rotation.js', 'js/crisis.js', 'js/study.js', 'js/rotui.js', 'js/spikes.js', 'js/app.js', 'data/spikes-btc.json', 'updater.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];
const LIB = 'https://cdn.jsdelivr.net/npm/lightweight-charts@5.4.0/dist/lightweight-charts.standalone.production.js';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.concat([LIB]).map((f) => c.add(f).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('btcsim-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const u = e.request.url;
  if (u === LIB) { e.respondWith(caches.match(LIB).then((r) => r || fetch(e.request))); return; }
  if (new URL(u).origin !== location.origin) return; // 시세(OKX·바이낸스)는 건드리지 않음
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
