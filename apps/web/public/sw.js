// Service worker do editor (RNF-053: funciona offline após o primeiro acesso).
// Estratégia "rede primeiro, cache como reserva": online, sempre a versão nova; offline, a última vista.
// Chamadas de API (/v1/), login (/auth/), links públicos (/p/ — o token está na URL), as páginas públicas fora do editor
// (/cadastro, /termos, /privacidade, /ajuda e /ajuda/<tema>: precisam da rede, têm CSP própria e não podem cair no editor em cache) e outras origens nunca passam por aqui.
// v2: trocar o nome apaga os caches antigos na ativação (inclui navegações a /p/o/<token> guardadas pela v1).
const CACHE = "esquadro-editor-v2";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

const PAGINAS_PUBLICAS = /^\/(cadastro|termos|privacidade|ajuda)(\.html)?\/?$|^\/ajuda\/[a-z0-9-]+(\.html)?$/;

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/v1/") || url.pathname.startsWith("/auth/") || url.pathname.startsWith("/p/") || PAGINAS_PUBLICAS.test(url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const resp = await fetch(req);
      if (resp.ok && resp.type === "basic") await cache.put(req, resp.clone());
      return resp;
    } catch (erro) {
      const salvo = (await cache.match(req)) ?? (req.mode === "navigate" ? await cache.match("/") : undefined);
      if (salvo) return salvo;
      throw erro;
    }
  })());
});
