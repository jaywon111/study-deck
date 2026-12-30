const C='sd100-v6';
const SHELL=['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png','data/v2/cards-core.json','data/v2/mcqs-core.json'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||u.origin!==location.origin)return;
 const isData=u.pathname.includes('/data/');
 if(isData){ // stale-while-revalidate: instant from cache, refresh behind
  e.respondWith(caches.open(C).then(async c=>{
   const hit=await c.match(e.request);
   const net=fetch(e.request).then(r=>{if(r.ok)c.put(e.request,r.clone());return r}).catch(()=>hit);
   return hit||net;
  }));return;
 }
 // network-first for shell so fixes land immediately, cache fallback offline
 e.respondWith(fetch(e.request).then(r=>{const cl=r.clone();caches.open(C).then(c=>c.put(e.request,cl));return r}).catch(()=>caches.match(e.request).then(r=>r||caches.match('index.html'))));
});
