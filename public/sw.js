'use strict';
const cacheName='ledger-shell-4-release-409';
const assets=['/','/style.css?v=409','/reports.js?v=409','/settings.js?v=409','/finance-ui.js?v=409','/app.js?v=409','/catalog.js?v=409','/plus.js?v=409','/complete.js?v=409',
  '/offline.js?v=409','/release.js?v=409','/manifest.webmanifest','/icon-180.png?v=409',
  '/icon-192.png?v=409','/icon-512.png?v=409','/login-art.png','/hero-parent.png','/hero-child.png',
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
