// Opens the site with no connection. The published copy gets VERSION and FILES (path: SHA-256) from
// tools/build-web.py; run from the repo they are empty and this file does nothing.
// A version is kept whole: its files are saved together or not at all, so old and new ones never mix.
const VERSION = '', FILES = {};
const APP = 'tsuzuki-app-' + VERSION, PICS = 'tsuzuki-posters', MAX = 500;
const HOME = new URL('./', self.location).href;

async function get(path, sum) {
  const r = await fetch(HOME + path, { cache: 'reload' });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  const hash = await crypto.subtle.digest('SHA-256', await r.clone().arrayBuffer());
  if ([...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('') !== sum) throw new Error(`${path}: another version`);
  return [path, r];
}

self.addEventListener('install', e => {
  if (VERSION) e.waitUntil((async () => {
    const all = await Promise.all(Object.entries(FILES).map(([path, sum]) => get(path, sum)));     // one failure: tried again on a later visit
    const c = await caches.open(APP);
    await Promise.all(all.map(([path, r]) => c.put(HOME + path, r)));
  })());
});

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('tsuzuki-app-') && k !== APP) await caches.delete(k);
  await self.clients.claim();
})()));

// The page asks for the new version when it is about to start afresh anyway.
self.addEventListener('message', e => { if (e.data === 'go') self.skipWaiting(); });

// New episodes: supabase/functions/push sends { title, body, go, tag }. Phones require that every message is shown.
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown without details */ }
  e.waitUntil(self.registration.showNotification(m.title || 'Tsuzuki', { body: m.body || '', tag: m.tag || 'tsuzuki', icon: HOME + 'icons/192.png', badge: HOME + 'icons/badge.png', data: { go: m.go || '#lists' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const go = e.notification.data?.go || '#lists';
  e.waitUntil((async () => {
    const page = (await self.clients.matchAll({ type: 'window' })).find(c => c.url.startsWith(HOME));
    if (!page) return self.clients.openWindow(HOME + go);
    page.postMessage({ go });
    return page.focus();
  })());
});

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (!VERSION || e.request.method !== 'GET') return;
  if (u.href.startsWith(HOME)) {
    const path = u.pathname.slice(new URL(HOME).pathname.length) || 'index.html';
    if (path in FILES) e.respondWith(caches.open(APP).then(c => c.match(HOME + path)).then(r => r || fetch(e.request)));
  } else if (u.origin === 'https://static.yani.tv' && e.request.destination === 'image') e.respondWith(poster(e, u.href));
});

// Posters never change at their address. The oldest go when there are too many.
async function poster(e, url) {
  const c = await caches.open(PICS), old = await c.match(url);
  if (old) return old;
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (r.ok) e.waitUntil(c.put(url, r.clone()).then(() => c.keys()).then(k => Promise.all(k.slice(0, Math.max(0, k.length - MAX)).map(x => c.delete(x)))).catch(() => {}));
    return r;
  } catch { return Response.error(); }
}
