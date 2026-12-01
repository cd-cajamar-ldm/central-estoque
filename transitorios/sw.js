/* ============================================================
   Service Worker — Gestão de Transitórios (PWA offline-first)
   Mesma estratégia já validada e corrigida no módulo de Auditoria:
   network-first para os arquivos do app (nunca esconde updates),
   cache só como fallback offline.
   ============================================================ */
const CACHE_VERSION = 'transitorios-v25';
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './css/theme.css',
  './css/acesso.css',
  './js/acesso.js',
  './js/nuvem-idb.js',
  './js/db.js',
  './js/rules.js',
  './js/worker.js',
  './js/app.js',
  './js/base.js',
  './js/indicadores.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './brand/Logo_LDM_hor_2.png',
  './brand/Logo_LDM_vert.png',
  './brand/Logo_LDM_hor_branco.png',
  './brand/Logo_LDM_vert_branco.png',
  './brand/Logo_LDM_icon.png',
  './brand/menu-corredor.jpg'
];

self.addEventListener('install', (event)=>{
  event.waitUntil(
    caches.open(CACHE_VERSION).then(cache=>cache.addAll(PRECACHE_URLS)).then(()=>self.skipWaiting())
  );
});

self.addEventListener('activate', (event)=>{
  event.waitUntil(
    caches.keys().then(keys=>Promise.all(
      keys.filter(k=>k!==CACHE_VERSION).map(k=>caches.delete(k))
    )).then(()=>self.clients.claim())
  );
});

self.addEventListener('fetch', (event)=>{
  const req = event.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);
  const isSameOrigin = url.origin === self.location.origin;
  // Banco (Supabase) nunca passa pelo cache: login, permissão e dados vêm sempre da internet.
  if(/supabase\.co$/.test(url.hostname)) return;
  /* Supabase (login e dados) nunca passa pelo cache: seria devolver resposta velha ou de outra pessoa. */
  if(url.hostname.endsWith('.supabase.co')) return;

  if(isSameOrigin){
    // cache:'no-cache' revalida no servidor mesmo dentro da janela de max-age. Sem
    // isso o próprio cache HTTP do navegador devolvia o js/worker.js anterior por
    // vários minutos depois de um deploy: a página vinha nova, o motor vinha velho,
    // e o ciclo era reprocessado com o código antigo sem nenhum aviso.
    event.respondWith(
      fetch(new Request(req, {cache:'no-cache'})).then(res=>{
        if(res && res.ok){
          const clone = res.clone();
          caches.open(CACHE_VERSION).then(c=>c.put(req, clone));
        }
        return res;
      }).catch(()=>caches.match(req))
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_VERSION).then(cache=>
      cache.match(req).then(cached=>{
        const network = fetch(req).then(res=>{
          if(res && res.ok) cache.put(req, res.clone());
          return res;
        }).catch(()=>cached);
        return cached || network;
      })
    )
  );
});
