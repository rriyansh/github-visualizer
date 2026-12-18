/* Cache the app shell only. Public replay/source data belongs in explicitly managed IndexedDB. */
const PREFIX='github-visualizer-shell-';
const CACHE=PREFIX+'v7';
const SHELL=new Set([
  '/','/index.html','/style.css','/liquid-glass.css','/cloud-photo.css','/app.mjs',
  '/fonts.css','/dm-sans-latin.woff2','/dm-sans-ext.woff2','/ranchers-latin.woff2','/ranchers-ext.woff2',
  '/site.webmanifest','/favicon.svg','/app-icon-192.png','/app-icon-512.png','/social-preview.png',
  '/offline-store.mjs','/platform-panels.mjs','/platform-models.mjs','/visual-export.mjs','/command-palette.mjs','/license-check.mjs','/repository-input.mjs','/request-cache.mjs','/advanced-panels.mjs',
  '/insight-marks.mjs','/impact-analysis.mjs','/workflow-panels.mjs','/responsive-diagram.mjs',
  '/structure.mjs','/view-dock.mjs','/walkthrough.mjs','/bus-factor.mjs','/dependency-analysis.mjs',
  '/complexity-analysis.mjs','/churn.mjs','/syntax.mjs','/insights.mjs','/architecture-audit.mjs',
  '/coverage-map.mjs','/workflow-signals.mjs','/config-map.mjs','/package-risk.mjs','/diagram-arrow.mjs',
  '/graph.mjs','/clouds.svg','/secret-redaction.mjs',
  '/pro-panels.mjs','/pro-workspace.mjs','/pro-regression.mjs','/pro-risk-matrix.mjs',
  '/pro-live-sync.mjs','/pro-replay-cache.mjs','/pro-problems.mjs','/pro-problems-panel.mjs','/pro-live.css',
  '/pro-worker.mjs','/pro-worker-client.mjs','/pro-ast.mjs','/acorn.mjs'
]);

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    await cache.addAll([...SHELL].map(path=>new Request(path,{cache:'reload',credentials:'same-origin'})));
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const name of await caches.keys())if(name.startsWith(PREFIX)&&name!==CACHE)await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const request=event.request, url=new URL(request.url);
  if(request.method!=='GET'||request.headers.has('Range')||url.origin!==self.location.origin||!SHELL.has(url.pathname))return;
  const navigation=request.mode==='navigate';
  if(url.search&&!navigation)return;
  // Online reads revalidate normally. A query navigation must not overwrite the generic shell.
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const key=navigation?'/':url.pathname;
    try{
      const response=await fetch(request);
      if(response.ok&&!response.redirected&&!url.search){
        try{await cache.put(key,response.clone());}catch{/* Storage may be unavailable or full. */}
      }
      if(response.status<500)return response;
      return await cache.match(key)||response;
    }catch{
      return await cache.match(key)||Response.error();
    }
  })());
});
