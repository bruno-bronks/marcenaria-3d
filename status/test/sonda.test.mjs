import { test } from "node:test";
import assert from "node:assert/strict";
import { COMPONENTES, ESPERA_NOVA_TENTATIVA_MS, TEMPO_LIMITE_MS, TOKEN_SONDA, executarSonda } from "../sonda.mjs";

const HTML = "<!doctype html><html><head><title>Esquadro 3D — projeto, orçamento e produção de móveis</title></head></html>";
const problema = (codigo) => JSON.stringify({ type: `https://esquadro.app/erros/${codigo}`, title: "x", status: 404, codigo });

/** Respostas saudáveis de cada alvo real. */
function saudavel(url) {
  const u = new URL(url);
  if (u.pathname === "/healthz") return new Response("ok\n", { status: 200 });
  if (u.pathname === "/") return new Response(HTML, { status: 200, headers: { "content-type": "text/html" } });
  if (u.pathname.startsWith("/v1/publico/propostas/")) return new Response(problema("PROPOSTA_NAO_ENCONTRADA"), { status: 404, headers: { "content-type": "application/problem+json" } });
  if (u.pathname === "/.well-known/openid-configuration") {
    return Response.json({ issuer: "https://auth.bronks.ia.br", authorization_endpoint: "https://auth.bronks.ia.br/oauth/v2/authorize" });
  }
  if (u.pathname === "/.well-known/oauth-protected-resource/mcp") {
    return Response.json({ resource: "https://marcenaria.bronks.ia.br/mcp", authorization_servers: ["https://auth.bronks.ia.br"] });
  }
  return new Response("não esperado", { status: 500 });
}

function simular(sobrescrever = () => undefined) {
  const chamadas = [];
  const esperas = [];
  const fetch = async (url, init) => {
    chamadas.push({ url, init });
    const r = await sobrescrever(url, init, chamadas.filter((c) => c.url === url).length);
    return r ?? saudavel(url);
  };
  const esperar = async (ms) => { esperas.push(ms); };
  let t = 0;
  const relogio = () => (t += 50);
  return { chamadas, esperas, opcoes: { fetch, esperar, relogio, agora: () => new Date("2026-12-06T21:00:00Z") } };
}

test("tudo no ar: uma tentativa por componente, sem espera, formato da amostra", async () => {
  const s = simular();
  const a = await executarSonda(s.opcoes);
  assert.equal(a.em, "2026-12-06T21:00:00.000Z");
  assert.deepEqual(Object.keys(a.componentes), ["site", "api", "login", "mcp"]);
  assert.deepEqual(Object.values(a.componentes).map((c) => c.nome), ["Site", "API", "Login", "Conector do Claude"]);
  for (const c of Object.values(a.componentes)) {
    assert.equal(c.ok, true);
    assert.equal(c.tentativas, 1);
    assert.equal(typeof c.ms, "number");
    assert.equal(c.motivo, undefined);
  }
  assert.deepEqual(s.esperas, []);
  assert.equal(s.chamadas.length, 5);
});

test("só GETs anônimos e HTTPS, sem seguir redirecionamento e com tempo limite", async () => {
  const s = simular();
  await executarSonda(s.opcoes);
  for (const { url, init } of s.chamadas) {
    assert.match(url, /^https:\/\/(marcenaria|auth)\.bronks\.ia\.br\//);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "manual");
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.body, undefined);
    const nomes = Object.keys(init.headers).map((h) => h.toLowerCase());
    assert.ok(!nomes.includes("authorization") && !nomes.includes("cookie"));
  }
  assert.equal(TEMPO_LIMITE_MS, 10_000);
});

test("token da sonda tem o formato aceito pela rota (senão viraria 400, não 404)", () => {
  assert.match(TOKEN_SONDA, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(COMPONENTES.find((c) => c.id === "api").verificacoes[0].url.endsWith(`/v1/publico/propostas/${TOKEN_SONDA}`));
});

test("falha passageira: nova tentativa após 20 s e o componente conta como no ar", async () => {
  const s = simular((url, _i, n) => (url.includes("/v1/") && n === 1 ? new Response("Bad Gateway", { status: 502 }) : undefined));
  const a = await executarSonda(s.opcoes);
  assert.deepEqual(a.componentes.api, { nome: "API", ok: true, ms: a.componentes.api.ms, tentativas: 2 });
  assert.deepEqual(s.esperas, [ESPERA_NOVA_TENTATIVA_MS]);
  assert.equal(ESPERA_NOVA_TENTATIVA_MS, 20_000);
  assert.equal(a.componentes.site.tentativas, 1);
});

test("falha nas duas tentativas: marca fora com motivo curto", async () => {
  const s = simular((url) => (url.includes("/v1/") ? new Response("<html>erro interno com dados</html>", { status: 502 }) : undefined));
  const a = await executarSonda(s.opcoes);
  assert.equal(a.componentes.api.ok, false);
  assert.equal(a.componentes.api.tentativas, 2);
  assert.equal(a.componentes.api.motivo, "HTTP 502 na API");
  assert.ok(!JSON.stringify(a).includes("dados"), "o corpo da resposta nunca é copiado para a amostra");
});

test("API: 404 que não é o JSON do serviço (ex.: página do site) não prova que a API está de pé", async () => {
  const s = simular((url) => (url.includes("/v1/") ? new Response(HTML, { status: 404, headers: { "content-type": "text/html" } }) : undefined));
  const a = await executarSonda(s.opcoes);
  assert.equal(a.componentes.api.ok, false);
  assert.equal(a.componentes.api.motivo, "resposta da API fora do formato esperado");
  // e um erro de outro tipo também não conta
  const s2 = simular((url) => (url.includes("/v1/") ? new Response(problema("SERVICO_INDISPONIVEL"), { status: 404 }) : undefined));
  assert.equal((await executarSonda(s2.opcoes)).componentes.api.ok, false);
});

test("site: /healthz ok mas página inicial sem o título do aplicativo é falha", async () => {
  const s = simular((url) => (new URL(url).pathname === "/" ? new Response("<html><title>502 Bad Gateway</title></html>", { status: 200 }) : undefined));
  const a = await executarSonda(s.opcoes);
  assert.equal(a.componentes.site.ok, false);
  assert.equal(a.componentes.site.motivo, "página inicial sem o título do aplicativo");
});

test("site: redirecionamento não é seguido e conta como falha", async () => {
  const s = simular((url) => (url.endsWith("/healthz") ? new Response(null, { status: 301, headers: { location: "https://outro.exemplo/" } }) : undefined));
  const a = await executarSonda(s.opcoes);
  assert.equal(a.componentes.site.motivo, "HTTP 301 em /healthz");
});

test("login: emissor diferente do esperado é falha", async () => {
  const s = simular((url) => (url.includes("openid-configuration") ? Response.json({ issuer: "https://atacante.exemplo", authorization_endpoint: "x" }) : undefined));
  assert.equal((await executarSonda(s.opcoes)).componentes.login.ok, false);
});

test("conector: JSON inválido é falha", async () => {
  const s = simular((url) => (url.includes("oauth-protected-resource") ? new Response("{", { status: 200 }) : undefined));
  const a = await executarSonda(s.opcoes);
  assert.equal(a.componentes.mcp.motivo, "metadados do conector fora do formato esperado");
});

test("tempo esgotado e falha de conexão viram motivos legíveis", async () => {
  const s = simular((url, init) => {
    if (url.includes("openid")) return new Promise((_, rejeitar) => init.signal.addEventListener("abort", () => rejeitar(init.signal.reason)));
    if (url.includes("oauth-protected")) throw new TypeError("fetch failed");
    return undefined;
  });
  const vivo = setInterval(() => {}, 1000);   // o timer do AbortSignal.timeout não segura o processo sozinho
  const a = await executarSonda({ ...s.opcoes, tempoLimiteMs: 30 }).finally(() => clearInterval(vivo));
  assert.match(a.componentes.login.motivo, /^tempo esgotado/);
  assert.equal(a.componentes.mcp.motivo, "falha de conexão");
  assert.equal(a.componentes.site.ok, true);
});
