const C='cutpilot-web-1.21.5';
// Network first (Manuel 2026-12-15): a pinned or home-screen CutPilot must open the newest version, not the copy saved last time.
// The saved copy is only used when there is no internet (or the network takes too long).
const CORE=['./','index.html','core.js','pdf.js','dxf.js','shapenest.js','manifest.json','icon.svg','icon-192.png','icon-512.png','icon-180.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>Promise.all(CORE.map(u=>fetch(new Request(u,{cache:'reload'})).then(r=>r.ok&&c.put(u,r)).catch(()=>{})))));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const q=e.request;if(q.method!=='GET')return;
  const u=new URL(q.url);if(u.origin!==location.origin)return; // sign-in, payments, stock sync: straight to the network
  e.respondWith((async()=>{
    const net=fetch(q,{cache:'no-cache'}).then(r=>{if(r.ok){const cp=r.clone();caches.open(C).then(c=>c.put(q,cp))}return r});
    const slow=new Promise(res=>setTimeout(res,6000));
    try{const r=await Promise.race([net,slow]);if(r)return r}catch(err){}
    const hit=await caches.match(q,{ignoreSearch:true})||(q.mode==='navigate'&&await caches.match('index.html'));
    return hit||net;
  })());
});
