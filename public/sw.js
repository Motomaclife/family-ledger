'use strict';
const cacheName='ledger-shell-4-release-422';
const assets=['/','/style.css?v=422','/months.js?v=422','/reports.js?v=422','/loan-ui.js?v=422','/settings.js?v=422','/finance-ui.js?v=422','/app.js?v=422','/catalog.js?v=422','/plus.js?v=422','/complete.js?v=422',
  '/offline.js?v=422','/release.js?v=422','/manifest.webmanifest','/icon-180.png?v=422',
  '/icon-192.png?v=422','/icon-512.png?v=422','/login-art.png','/hero-parent.png','/hero-child.png',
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
