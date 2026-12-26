'use strict';
/* 1) 인터넷 없이도 앱이 열리게 한다.
   2) 긴 영상을 통째로 풀지 않고, 재생하는 부분의 조각만 풀어서 보내 준다.
   열쇠는 여기에 보관하지 않는다. 요청이 올 때마다 화면에 물어보고, 잠겨 있으면 거절당한다. */
importScripts('./store.js');
const VER = 'v30';
const FILES = ['./', './index.html', './style.css', './store.js', './main.js', './gif.js', './burst.js', './editor.js', './editor.css', './scan.js', './scan.css', './markup.js', './markup.css', './manifest.webmanifest',
  './icon-180.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VER)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== VER).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return;
  const m = u.pathname.match(/\/m\/([0-9a-f]{32})$/);
  if (m) { e.respondWith(media(e, m[1])); return; }
  e.respondWith(caches.open(VER).then(async c =>
    (await c.match(e.request.mode === 'navigate' ? './index.html' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});

function ask(client, id) {
  return new Promise(ok => {
    const ch = new MessageChannel();
    const t = setTimeout(() => ok(null), 4000);
    ch.port1.onmessage = ev => { clearTimeout(t); ok(ev.data); };
    client.postMessage({ need: id }, [ch.port2]);
  });
}
async function media(e, id) {
  let client = e.clientId && await self.clients.get(e.clientId);
  const list = client ? [client] : await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  let got = null;
  for (const c of list) { got = await ask(c, id); if (got) break; }
  if (!got) return new Response(null, { status: 403 });
  const { key, type, size } = got;
  const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  let a = 0, b = size - 1, status = 200;
  const r = /^bytes=(\d*)-(\d*)$/.exec(e.request.headers.get('range') || '');
  if (r && (r[1] || r[2])) {
    if (r[1]) { a = +r[1]; if (r[2]) b = Math.min(+r[2], size - 1); }
    else a = Math.max(0, size - +r[2]);
    if (a > b || a >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    status = 206;
    head['Content-Range'] = `bytes ${a}-${b}/${size}`;
  }
  head['Content-Length'] = String(b - a + 1);
  let at = a;
  const body = new ReadableStream({
    async pull(c) {
      try {
        if (at > b) { c.close(); return; }
        const i = Math.floor(at / Store.CHUNK), base = i * Store.CHUNK;
        const part = (await Store.getChunk(key, id, i)).subarray(at - base, b - base + 1);
        at += part.length;
        c.enqueue(part);
        if (at > b) c.close();
      } catch (err) { c.error(err); }
    }
  });
  return new Response(body, { status, headers: head });
}
