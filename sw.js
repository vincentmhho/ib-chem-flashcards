// ChemQuest service worker: offline-first. VERSION and SHELL are rewritten by tools/build.mjs.
const VERSION = '93a38d238f';
const CACHE = `chemquest-${VERSION}`;
const CDN_CACHE = 'chemquest-cdn';
const SHELL = [
  './',
  'css/app.css',
  'css/dashboard.css',
  'dashboard.html',
  'data/cards.json',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'index.html',
  'js/app.js',
  'js/config.js',
  'js/core.js',
  'js/dashboard.js',
  'js/elements.js',
  'js/fx.js',
  'js/sync.js',
  'js/version.js',
  'manifest.webmanifest',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((p) => new Request(p, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('chemquest-') && k !== CACHE && k !== CDN_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Firebase SDK files are versioned and immutable: cache forever.
  if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    e.respondWith(caches.open(CDN_CACHE).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== self.location.origin) return; // Firestore/Auth traffic goes straight to the network

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      const page = url.pathname.endsWith('dashboard.html') ? 'dashboard.html' : 'index.html';
      return (await cache.match(page)) || fetch(req);
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try { return await fetch(req); } catch { return new Response('Offline', { status: 503 }); }
  })());
});
