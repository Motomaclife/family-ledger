'use strict';
const cacheName='ledger-shell-4-release-419';
const assets=['/','/style.css?v=419','/months.js?v=419','/reports.js?v=419','/loan-ui.js?v=419','/settings.js?v=419','/finance-ui.js?v=419','/app.js?v=419','/catalog.js?v=419','/plus.js?v=419','/complete.js?v=419',
  '/offline.js?v=419','/release.js?v=419','/manifest.webmanifest','/icon-180.png?v=419',
  '/icon-192.png?v=419','/icon-512.png?v=419','/login-art.png','/hero-parent.png','/hero-child.png',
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
