// Service Worker：オフライン起動・通知
const VERSION = '%VERSION%';
const CACHE = 'mc-' + VERSION;
const PRECACHE = "%PRECACHE%";

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('mc-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) {
    // フォントはキャッシュして使い回す
    if (url.host === 'fonts.gstatic.com' || url.host === 'fonts.googleapis.com') {
      e.respondWith(caches.open('mc-fonts').then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') c.put(req, res.clone());
        return res;
      }));
    }
    return;
  }
  // サーバーで作るページ（ガイド・プライバシーポリシー）は、アプリの画面に置きかえない
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/feed/') || url.pathname === '/privacy' || url.pathname === '/guide' || url.pathname.startsWith('/guide/')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) caches.open(CACHE).then((c) => c.put('/', res.clone()));
      return res;
    }).catch(async () => (await caches.match('/')) || Response.error()));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok && (url.pathname.startsWith('/img/') || url.pathname.startsWith('/icons/') || /-[A-Z0-9]{8}\.(js|css)$/.test(url.pathname) || url.pathname.startsWith('/vendor/'))) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  })));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'ミニマムカレンダー', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'ミニマムカレンダー', {
    body: d.body || '',
    tag: d.tag || undefined,
    icon: '/icons/icon-192.png?v=2',
    badge: '/icons/badge-96.png?v=2',
    data: { url: d.url || '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).origin === location.origin) {
        await c.focus();
        c.postMessage({ type: 'open', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});
