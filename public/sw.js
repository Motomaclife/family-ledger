'use strict';
const cacheName='ledger-shell-4-release-413';
const assets=['/','/style.css?v=413','/reports.js?v=413','/loan-ui.js?v=413','/settings.js?v=413','/finance-ui.js?v=413','/app.js?v=413','/catalog.js?v=413','/plus.js?v=413','/complete.js?v=413',
  '/offline.js?v=413','/release.js?v=413','/manifest.webmanifest','/icon-180.png?v=413',
  '/icon-192.png?v=413','/icon-512.png?v=413','/login-art.png','/hero-parent.png','/hero-child.png',
  '/dad.png','/mom.png','/eason.png','/kyle.png'];
self.addEventListener('install',event=>event.waitUntil((async()=>{
  await (await caches.open(cacheName)).addAll(assets.map(url=>new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('ledger-shell-') && key!==cacheName)
    await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/api/'))return;
  if(event.request.mode==='navigate')
    event.respondWith(fetch(event.request).catch(()=>caches.match('/')));
  else if(assets.includes(url.pathname+url.search))
    event.respondWith(caches.match(event.request).then(cached=>cached||fetch(event.request)));
});
