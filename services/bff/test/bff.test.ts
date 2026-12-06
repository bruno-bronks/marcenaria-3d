// F2.3 — BFF (ADR-0009/0016): login OIDC code + PKCE, sessão em cookie cifrado, proxy com o access token.
// Critério da SPEC-007: nenhum token chega ao navegador.
import { randomBytes } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, request as http, type ServerResponse } from "node:http";
import { LIMITE_CORPO_PADRAO, LIMITE_CORPO_RASCUNHO_FOTOS, TIMEOUT_IA_MS, TIMEOUT_UPSTREAM_MS, caminhoCanonico, criarApp, destinoUpstream, retornoSeguro } from "../src/app";
import { lerConfig } from "../src/config";
import { criarClienteOidc } from "../src/oidc";
import { COOKIE_LOGIN, COOKIE_SESSAO, abrir, selar, type Sessao } from "../src/sessao";
import { CLIENTE, ORG, PROJETO, subirIdp, subirUpstream } from "./idp-falso";

const APP = "https://marcenaria.exemplo.com";
const CHAVE = randomBytes(32).toString("base64url");

let idp: Awaited<ReturnType<typeof subirIdp>>;
let upstream: Awaited<ReturnType<typeof subirUpstream>>;
let producao: Awaited<ReturnType<typeof subirUpstream>>;
let app: FastifyInstance;
let config: ReturnType<typeof lerConfig>;
let cadastro: Awaited<ReturnType<typeof subirUpstream>>;
let ia: Awaited<ReturnType<typeof subirUpstream>>;
let relogio = Date.now();

function env(extra: Record<string, string> = {}) {
  return {
    LOG_LEVEL: "silent", APP_URL: APP, ZITADEL_ISSUER: idp.issuer, ZITADEL_PROJECT_ID: PROJETO,
    OIDC_CLIENT_ID: CLIENTE.id, OIDC_CLIENT_SECRET: CLIENTE.segredo, SESSION_KEY: CHAVE, UPSTREAM_PROJETO: upstream.url, UPSTREAM_PRODUCAO: producao.url, UPSTREAM_CADASTRO: cadastro.url, UPSTREAM_IA: ia.url, ...extra,
  };
}

beforeAll(async () => {
  idp = await subirIdp();
  upstream = await subirUpstream();
  cadastro = await subirUpstream({ "x-servico": "cadastro" });
  ia = await subirUpstream({ "x-servico": "ia" });
  producao = await subirUpstream({ "x-servico": "producao", "content-disposition": 'attachment; filename="a-r1.csv"', "content-security-policy": "sandbox", "x-projeto-rev": "1", "x-ordem-codigo": "OP-0001" });
  config = lerConfig(env());
  app = criarApp({ config, oidc: criarClienteOidc({ ...config.oidc, redirectUri: `${APP}/auth/callback` }), agora: () => relogio });
});
afterAll(async () => { await app.close(); await idp.fechar(); await upstream.fechar(); await producao.fechar(); await cadastro.fechar(); await ia.fechar(); });
beforeEach(() => { relogio = Date.now(); idp.estado.duracaoAt = 300; idp.estado.falharRefresh = false; });

const setCookies = (r: LightMyRequestResponse) => ([] as string[]).concat(r.headers["set-cookie"] ?? []);
const valorCookie = (r: LightMyRequestResponse, nome: string) => setCookies(r).find((c) => c.startsWith(nome + "="))?.split(";")[0]!.slice(nome.length + 1);

async function entrar(retorno = "/") {
  const login = await app.inject({ method: "GET", url: `/auth/login?retorno=${encodeURIComponent(retorno)}` });
  const autorizar = login.headers.location as string;
  const state = new URL(autorizar).searchParams.get("state")!;
  const code = idp.emitirCodigo(autorizar);
  const cb = await app.inject({ method: "GET", url: `/auth/callback?code=${code}&state=${state}`, headers: { cookie: `${COOKIE_LOGIN}=${valorCookie(login, COOKIE_LOGIN)}` } });
  return { login, cb, sessao: valorCookie(cb, COOKIE_SESSAO) };
}

describe("login (authorization code + PKCE)", () => {
  it("redireciona ao IdP com PKCE S256, state, nonce e os escopos do Zitadel", async () => {
    const r = await app.inject({ method: "GET", url: "/auth/login" });
    expect(r.statusCode).toBe(302);
    const u = new URL(r.headers.location as string);
    expect(u.origin + u.pathname).toBe(`${idp.issuer}/oauth/v2/authorize`);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(u.searchParams.get("redirect_uri")).toBe(`${APP}/auth/callback`);
    expect(u.searchParams.get("scope")).toContain(`urn:zitadel:iam:org:project:id:${PROJETO}:aud`);
    expect(u.searchParams.get("scope")).toContain("urn:zitadel:iam:user:resourceowner");
    expect(u.searchParams.get("state")!.length).toBeGreaterThanOrEqual(43);
  });

  it("cookie de login: __Host-, Secure, HttpOnly, SameSite=Lax, curto", async () => {
    const r = await app.inject({ method: "GET", url: "/auth/login" });
    const c = setCookies(r).find((x) => x.startsWith(COOKIE_LOGIN))!;
    expect(c).toMatch(/; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
    expect(c).toContain("Max-Age=600");
    expect(c).not.toContain("Domain=");
  });

  it("callback válido cria a sessão e volta ao editor no caminho pedido", async () => {
    const { cb, sessao } = await entrar("/projetos/abc");
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe(`${APP}/projetos/abc`);
    expect(sessao).toBeTruthy();
    expect(setCookies(cb).some((c) => c.startsWith(`${COOKIE_LOGIN}=;`) && c.includes("Max-Age=0"))).toBe(true);   // login é de uso único
  });

  it("nenhum token em claro no cookie (SPEC-007: tokens nunca no navegador)", async () => {
    const { cb } = await entrar();
    const todos = setCookies(cb).join("\n");
    expect(todos).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);          // JWT
    expect(todos).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);       // refresh token do IdP falso (UUID)
    expect(cb.body).not.toMatch(/eyJ/);
  });

  it("state diferente: 400 e nenhuma sessão", async () => {
    const login = await app.inject({ method: "GET", url: "/auth/login" });
    const code = idp.emitirCodigo(login.headers.location as string);
    const cb = await app.inject({ method: "GET", url: `/auth/callback?code=${code}&state=forjado`, headers: { cookie: `${COOKIE_LOGIN}=${valorCookie(login, COOKIE_LOGIN)}` } });
    expect(cb.statusCode).toBe(400);
    expect(valorCookie(cb, COOKIE_SESSAO)).toBeUndefined();
  });

  it("callback sem o cookie de login (outro navegador / CSRF de login): 400", async () => {
    const login = await app.inject({ method: "GET", url: "/auth/login" });
    const u = new URL(login.headers.location as string);
    const cb = await app.inject({ method: "GET", url: `/auth/callback?code=${idp.emitirCodigo(u.toString())}&state=${u.searchParams.get("state")}` });
    expect(cb.statusCode).toBe(400);
  });

  it("cookie de login vencido (> 10 min): 400", async () => {
    const login = await app.inject({ method: "GET", url: "/auth/login" });
    const u = new URL(login.headers.location as string);
    relogio += 11 * 60_000;
    const cb = await app.inject({ method: "GET", url: `/auth/callback?code=${idp.emitirCodigo(u.toString())}&state=${u.searchParams.get("state")}`, headers: { cookie: `${COOKIE_LOGIN}=${valorCookie(login, COOKIE_LOGIN)}` } });
    expect(cb.statusCode).toBe(400);
  });

  it("erro do IdP (ex.: usuário sem papel no projeto) volta ao editor sem sessão", async () => {
    const cb = await app.inject({ method: "GET", url: "/auth/callback?error=access_denied&state=x" });
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe(`${APP}/?login=recusado`);
  });

  it.each(["//malicioso.com", "https://malicioso.com", "/\\malicioso.com", "/auth/logout", "relativo", " /x"])("retorno %j é neutralizado para /", (r) => {
    expect(retornoSeguro(r)).toBe("/");
  });
});

describe("sessão", () => {
  it("/auth/sessao informa usuário e papéis, sem token", async () => {
    const { sessao } = await entrar();
    const r = await app.inject({ method: "GET", url: "/auth/sessao", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } });
    expect(r.json()).toEqual({ autenticado: true, usuario: { id: "usuario-1", nome: "Bruno Bronks", email: "bruno@exemplo.com" }, organizacao: ORG, papeis: ["projetista"] });
    expect(r.headers["cache-control"]).toBe("no-store");
  });

  it("sem cookie ou cookie adulterado: não autenticado", async () => {
    const { sessao } = await entrar();
    const adulterado = sessao!.slice(0, -4) + (sessao!.endsWith("AAAA") ? "BBBB" : "AAAA");
    for (const cookie of [undefined, `${COOKIE_SESSAO}=${adulterado}`, `${COOKIE_SESSAO}=lixo`]) {
      const r = await app.inject({ method: "GET", url: "/auth/sessao", headers: cookie ? { cookie } : {} });
      expect(r.json()).toEqual({ autenticado: false });
    }
  });

  it("cookie de login não serve como cookie de sessão (dado associado = nome do cookie)", async () => {
    const login = await app.inject({ method: "GET", url: "/auth/login" });
    const r = await app.inject({ method: "GET", url: "/auth/sessao", headers: { cookie: `${COOKIE_SESSAO}=${valorCookie(login, COOKIE_LOGIN)}` } });
    expect(r.json()).toEqual({ autenticado: false });
  });

  it("access token vencendo: renova sozinho e regrava o cookie", async () => {
    idp.estado.duracaoAt = 20;   // abaixo da margem de 30 s
    const { sessao } = await entrar();
    const antes = idp.estado.chamadasRefresh;
    idp.estado.duracaoAt = 300;
    const r = await app.inject({ method: "GET", url: "/v1/projetos", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } });
    expect(r.json().authorization).toMatch(/^Bearer eyJ/);
    expect(idp.estado.chamadasRefresh).toBe(antes + 1);
    expect(valorCookie(r, COOKIE_SESSAO)).toBeTruthy();
  });

  it("requisições paralelas com o mesmo cookie fazem UMA renovação (refresh token com rotação)", async () => {
    idp.estado.duracaoAt = 20;
    const { sessao } = await entrar();
    idp.estado.duracaoAt = 300;
    const antes = idp.estado.chamadasRefresh;
    const rs = await Promise.all(Array.from({ length: 5 }, () => app.inject({ method: "GET", url: "/v1/projetos", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } })));
    expect(rs.every((r) => /^Bearer /.test(r.json().authorization))).toBe(true);
    expect(idp.estado.chamadasRefresh).toBe(antes + 1);
  });

  it("refresh recusado pelo IdP: sessão apagada, requisição segue sem token", async () => {
    idp.estado.duracaoAt = 20;
    const { sessao } = await entrar();
    idp.estado.falharRefresh = true;
    const r = await app.inject({ method: "GET", url: "/v1/projetos", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } });
    expect(r.json().authorization).toBeNull();
    expect(setCookies(r).some((c) => c.startsWith(`${COOKIE_SESSAO}=;`))).toBe(true);
  });

  it("sessão tem vida máxima mesmo com refresh", async () => {
    const { sessao } = await entrar();
    relogio += config.sessaoMaximaS * 1000 + 1000;
    const r = await app.inject({ method: "GET", url: "/auth/sessao", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } });
    expect(r.json()).toEqual({ autenticado: false });
  });

  it("rotação de chave: sessão cifrada com a chave anterior continua válida", async () => {
    const antiga = randomBytes(32);
    const cfg = lerConfig(env({ SESSION_KEY_ANTERIOR: antiga.toString("base64url") }));
    const s: Sessao = { at: "x.y.z", exp: Math.floor(Date.now() / 1000) + 300, usuario: { sub: "u" }, criada: Math.floor(Date.now() / 1000) };
    expect(abrir<Sessao>(cfg.chavesSessao, COOKIE_SESSAO, selar(antiga, COOKIE_SESSAO, s, 60))).toEqual(s);
  });
});

describe("proxy /v1", () => {
  it("anexa o access token e NÃO repassa Authorization nem Cookie do navegador", async () => {
    const { sessao } = await entrar();
    const r = await app.inject({ method: "GET", url: "/v1/projetos?limite=5", headers: { cookie: `${COOKIE_SESSAO}=${sessao}; outro=1`, authorization: "Bearer forjado", "x-cliente-ip": "6.6.6.6" } });
    const eco = r.json();
    expect(eco.url).toBe("/v1/projetos?limite=5");
    expect(eco.authorization).toMatch(/^Bearer eyJ/);
    expect(eco.authorization).not.toContain("forjado");
    expect(eco.cookie).toBeNull();
    expect(r.headers.etag).toBe('"7"');
    expect(eco.clienteIp).toBeTruthy();
    expect(eco.clienteIp).not.toBe("6.6.6.6");   // valor forjado pelo navegador não passa
  });

  it("/v1/cadastro vai para o cadastro-svc sem sessão, com o IP calculado pelo BFF e SEM token, mesmo logado", async () => {
    const anonimo = await app.inject({ method: "POST", url: "/v1/cadastro", headers: { origin: APP, "content-type": "application/json", "x-cliente-ip": "6.6.6.6" }, payload: '{"empresa":"X"}' });
    expect(anonimo.statusCode).toBe(200);
    expect(anonimo.json()).toMatchObject({ servico: "cadastro", url: "/v1/cadastro", authorization: null, cookie: null, corpo: '{"empresa":"X"}' });
    expect(anonimo.json().clienteIp).not.toBe("6.6.6.6");
    const { sessao } = await entrar();
    const logado = await app.inject({ method: "POST", url: "/v1/cadastro", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: APP, "content-type": "application/json" }, payload: "{}" });
    expect(logado.json()).toMatchObject({ servico: "cadastro", authorization: null, cookie: null });
  });

  it("/v1/cadastro de outra origem: 403 antes de chegar ao serviço; prefixo parecido não desvia", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/cadastro", headers: { origin: "https://malicioso.com", "content-type": "application/json" }, payload: "{}" });
    expect(r.statusCode).toBe(403);
    expect(r.json().codigo).toBe("ORIGEM_RECUSADA");
    const { sessao } = await entrar();
    const outro = await app.inject({ method: "GET", url: "/v1/cadastros", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } });
    expect(outro.json().servico).toBe("projeto");
  });

  it("/v1/equipe vai para o cadastro-svc COM o token da sessão; escrita de outra origem para no BFF; /v1/equipes não desvia", async () => {
    const { sessao } = await entrar();
    const r = await app.inject({ method: "GET", url: "/v1/equipe", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, authorization: "Bearer forjado" } });
    expect(r.json()).toMatchObject({ servico: "cadastro", url: "/v1/equipe", cookie: null });
    expect(r.json().authorization).toMatch(/^Bearer eyJ/);
    const del = await app.inject({ method: "DELETE", url: "/v1/equipe/123", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: APP } });
    expect(del.json()).toMatchObject({ servico: "cadastro", url: "/v1/equipe/123" });
    const fora = await app.inject({ method: "PUT", url: "/v1/equipe/123/papeis", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: "https://malicioso.com", "content-type": "application/json" }, payload: "{}" });
    expect(fora.statusCode).toBe(403);
    const outro = await app.inject({ method: "GET", url: "/v1/equipes", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } });
    expect(outro.json().servico).toBe("projeto");
  });

  it("webhook da InfinitePay: sem Origin e sem sessão chega ao projeto-svc SEM token; só POST e só esse caminho", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/cobrancas/webhook", headers: { "content-type": "application/json" }, payload: '{"order_nsu":"x"}' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ servico: "projeto", url: "/v1/cobrancas/webhook", authorization: null, cookie: null, corpo: '{"order_nsu":"x"}' });
    // com sessão aberta, o token também não segue
    const { sessao } = await entrar();
    const logado = await app.inject({ method: "POST", url: "/v1/cobrancas/webhook", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, "content-type": "application/json" }, payload: "{}" });
    expect(logado.json().authorization).toBeNull();
    // outras escritas sem origem continuam barradas
    for (const url of ["/v1/cobrancas/webhookx", "/v1/cobrancas", "/v1/assinatura/cobrancas"]) {
      expect((await app.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload: "{}" })).statusCode).toBe(403);
    }
    expect((await app.inject({ method: "PUT", url: "/v1/cobrancas/webhook", headers: { "content-type": "application/json" }, payload: "{}" })).statusCode).toBe(403);
  });

  it("/v1/exportacoes vai para o producao-svc, com token e cabeçalhos do arquivo de volta", async () => {
    const { sessao } = await entrar();
    const r = await app.inject({ method: "GET", url: "/v1/exportacoes/csv?projetoId=p1&rev=1", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } });
    expect(r.json().servico).toBe("producao");
    expect(r.json().authorization).toMatch(/^Bearer eyJ/);
    expect(r.headers["content-disposition"]).toBe('attachment; filename="a-r1.csv"');
    expect(r.headers["content-security-policy"]).toBe("sandbox");
    expect(r.headers["x-projeto-rev"]).toBe("1");
    expect(r.headers["x-ordem-codigo"]).toBe("OP-0001");
    const outro = await app.inject({ method: "GET", url: "/v1/exportacoesx", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } });
    expect(outro.json().servico).toBe("projeto");   // prefixo parecido não desvia para a produção
  });

  it("sem sessão: repassa sem token (o serviço responde 401)", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/info" });
    expect(r.json().authorization).toBeNull();
  });

  it("escrita de outra origem: 403 (CSRF), sem chegar ao serviço", async () => {
    const { sessao } = await entrar();
    const r = await app.inject({ method: "PUT", url: "/v1/projetos/p1", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: "https://malicioso.com", "content-type": "application/json" }, payload: "{}" });
    expect(r.statusCode).toBe(403);
    const semOrigem = await app.inject({ method: "POST", url: "/v1/projetos", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, "content-type": "application/json" }, payload: "{}" });
    expect(semOrigem.statusCode).toBe(403);
  });

  it("escrita da própria origem: corpo e If-Match chegam intactos", async () => {
    const { sessao } = await entrar();
    const corpo = JSON.stringify({ projeto: { id: "p1", name: "Cozinha", modules: [] } });
    const r = await app.inject({ method: "PUT", url: "/v1/projetos/p1", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: APP, "content-type": "application/json", "if-match": '"3"' }, payload: corpo });
    expect(r.json()).toMatchObject({ metodo: "PUT", corpo, ifMatch: '"3"' });
  });

  it("serviço fora do ar: 502 em problem+json", async () => {
    const cfg = lerConfig(env({ UPSTREAM_PROJETO: "http://127.0.0.1:9" }));
    const a = criarApp({ config: cfg, oidc: criarClienteOidc({ ...cfg.oidc, redirectUri: `${APP}/auth/callback` }) });
    const r = await a.inject({ method: "GET", url: "/v1/info" });
    expect(r.statusCode).toBe(502);
    expect(r.headers["content-type"]).toContain("application/problem+json");
    await a.close();
  });
});

describe("IA (/v1/ia/*, ADR-0023) e rotas internas (SPEC-006 R17)", () => {
  it("/v1/ia/* vai para o ia-svc COM o token da sessão; prefixo parecido não desvia", async () => {
    const { sessao } = await entrar();
    const r = await app.inject({ method: "GET", url: "/v1/ia/estado", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, authorization: "Bearer forjado" } });
    expect(r.json()).toMatchObject({ servico: "ia", url: "/v1/ia/estado", cookie: null });
    expect(r.json().authorization).toMatch(/^Bearer eyJ/);
    for (const url of ["/v1/iax", "/v1/ias/estado", "/v1/creditos-ia"]) {
      expect((await app.inject({ method: "GET", url, headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } })).json().servico).toBe("projeto");
    }
  });

  it("escrita na IA de outra origem: 403 antes de chegar ao ia-svc", async () => {
    const { sessao } = await entrar();
    const r = await app.inject({ method: "POST", url: "/v1/ia/gerar", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: "https://malicioso.com", "content-type": "application/json" }, payload: "{}" });
    expect(r.statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: "/v1/ia/gerar", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: APP, "content-type": "application/json" }, payload: '{"descricao":"balcão"}' });
    expect(ok.json()).toMatchObject({ servico: "ia", metodo: "POST", corpo: '{"descricao":"balcão"}' });
  });

  it("espera de 90 s só para a IA; 25 s para o resto", () => {
    expect(TIMEOUT_IA_MS).toBe(90_000);
    expect(TIMEOUT_UPSTREAM_MS).toBe(25_000);
    expect(destinoUpstream("/v1/ia/gerar", config)).toEqual({ base: ia.url, timeoutMs: 90_000 });
    expect(destinoUpstream("/v1/ia?x=1", config).timeoutMs).toBe(90_000);
    expect(destinoUpstream("/v1/projetos", config)).toEqual({ base: upstream.url, timeoutMs: 25_000 });
    expect(destinoUpstream("/v1/exportacoes/csv", config)).toEqual({ base: producao.url, timeoutMs: 25_000 });
    expect(destinoUpstream("/v1/equipe", config)).toEqual({ base: cadastro.url, timeoutMs: 25_000 });
    expect(lerConfig({ ...env(), UPSTREAM_IA: undefined }).upstreamIa).toBe("http://ia-svc");
  });

  it("T-SPEC-006-10: /interno/* responde 404 pelo BFF, sem chegar a nenhum serviço", async () => {
    const { sessao } = await entrar();
    const cab = { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: APP, "content-type": "application/json" };
    for (const [method, url] of [["POST", "/interno/engenharia/validar"], ["POST", "/interno/creditos-ia/consumos"],
      ["DELETE", "/interno/creditos-ia/consumos/0b6f3a4e-9d2c-4c1b-8a7e-5f4d3c2b1a09"], ["GET", "/interno/x"], ["GET", "/v1interno/x"]] as const) {
      const r = await app.inject({ method, url, headers: cab, payload: method === "GET" ? undefined : "{}" });
      expect(r.statusCode).toBe(404);
      expect(r.json().codigo).toBe("RECURSO_NAO_ENCONTRADO");
    }
  });

  it("caminho com ../ ou %2e%2e (que o fetch normalizaria para /interno/*) não é repassado", async () => {
    // inject normaliza a URL; por isso a sondagem vai por um socket de verdade, com o caminho cru.
    await app.listen({ port: 0, host: "127.0.0.1" });
    const porta = (app.server.address() as { port: number }).port;
    const { sessao } = await entrar();
    const cru = (path: string) => new Promise<{ status: number; corpo: string }>((ok, erro) => {
      const req = http({ host: "127.0.0.1", port: porta, path, method: "GET", headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } }, (res) => {
        let corpo = ""; res.on("data", (d) => (corpo += d)); res.on("end", () => ok({ status: res.statusCode ?? 0, corpo }));
      });
      req.on("error", erro); req.end();
    });
    for (const path of ["/v1/../interno/engenharia/validar", "/v1/%2e%2e/interno/creditos-ia/consumos", "/v1/.%2E/interno/x",
      "/v1/ia/../../interno/x", "/v1/x/../cadastro", "/v1/./projetos", "/v1/ia\\..\\..\\interno"]) {
      const r = await cru(path);
      expect(r.status, path).toBe(404);
      expect(JSON.parse(r.corpo).codigo).toBe("RECURSO_NAO_ENCONTRADO");
    }
    expect((await cru("/v1/projetos?busca=a/../b")).status).toBe(200);   // a query não é caminho
  });

  it("caminhoCanonico", () => {
    expect(caminhoCanonico("/v1/projetos?x=../y")).toBe(true);
    expect(caminhoCanonico("/v1/ia/estado")).toBe(true);
    expect(caminhoCanonico("/v1/%C3%A1")).toBe(true);
    expect(caminhoCanonico("/v1/../interno")).toBe(false);
    expect(caminhoCanonico("/v1/%2E%2E/interno")).toBe(false);
    expect(caminhoCanonico("/interno/x")).toBe(false);
  });
});

const PRIMEIRO_EVENTO = 'event: progresso\ndata: {"etapa":"interpretando","tentativa":1}\n\n';
const ULTIMO_EVENTO = 'event: proposta\ndata: {"execucaoId":"x"}\n\n';

/** ia-svc falso que emite SSE em etapas: o primeiro evento já sai; o resto só quando o teste liberar. */
async function subirIaSse() {
  let liberar!: () => void;
  const liberado = new Promise<void>((ok) => (liberar = ok));
  let avisarCancelado!: () => void;
  const cancelado = new Promise<void>((ok) => (avisarCancelado = ok));
  const estado = { terminou: false, url: "", authorization: "" as string | undefined };
  const servidor = createServer((req, res: ServerResponse) => {
    estado.url = req.url ?? "";
    estado.authorization = req.headers.authorization;
    req.resume();
    res.on("close", () => { if (!res.writableEnded) avisarCancelado(); });
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    res.write(PRIMEIRO_EVENTO);
    void liberado.then(() => {
      if (res.destroyed) return;
      res.end(ULTIMO_EVENTO);
      estado.terminou = true;
    });
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  const porta = (servidor.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${porta}`, estado, liberar, cancelado,
    fechar: () => new Promise<void>((ok) => { servidor.closeAllConnections(); servidor.close(() => ok()); }),
  };
}

describe("IA em fluxo (SSE de /v1/ia/gerar, F5.1)", () => {
  async function montar() {
    const sse = await subirIaSse();
    const cfg = lerConfig(env({ UPSTREAM_IA: sse.url }));
    const bff = criarApp({ config: cfg, oidc: criarClienteOidc({ ...cfg.oidc, redirectUri: `${APP}/auth/callback` }), agora: () => relogio });
    await bff.listen({ port: 0, host: "127.0.0.1" });
    const base = `http://127.0.0.1:${(bff.server.address() as { port: number }).port}`;
    const { sessao } = await entrar();
    const pedir = (signal?: AbortSignal) => fetch(`${base}/v1/ia/gerar`, {
      method: "POST", signal,
      headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: APP, "content-type": "application/json" },
      body: JSON.stringify({ descricao: "balcão de 2 m com pia" }),
    });
    const porta = (bff.server.address() as { port: number }).port;
    return { sse, bff, pedir, porta, sessao, fechar: async () => { await bff.close(); await sse.fechar(); } };
  }
  const ler = async (leitor: ReadableStreamDefaultReader<Uint8Array>) => {
    const { value, done } = await leitor.read();
    return done ? null : new TextDecoder().decode(value);
  };

  it("os eventos chegam antes do fim do upstream, com os cabeçalhos de SSE e o token da sessão", async () => {
    const m = await montar();
    try {
      const r = await m.pedir();
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("text/event-stream");
      expect(r.headers.get("cache-control")).toBe("no-cache");
      expect(r.headers.get("x-accel-buffering")).toBe("no");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      const leitor = r.body!.getReader();
      const primeiro = await ler(leitor);
      expect(primeiro).toBe(PRIMEIRO_EVENTO);
      expect(m.sse.estado.terminou).toBe(false);   // o upstream ainda não terminou
      expect(m.sse.estado.url).toBe("/v1/ia/gerar");
      expect(m.sse.estado.authorization).toMatch(/^Bearer eyJ/);
      m.sse.liberar();
      let resto = "";
      for (let pedaco = await ler(leitor); pedaco !== null; pedaco = await ler(leitor)) resto += pedaco;
      expect(resto).toBe(ULTIMO_EVENTO);
      expect(m.sse.estado.terminou).toBe(true);
    } finally { await m.fechar(); }
  });

  it("cliente que cancela no meio cancela o pedido ao ia-svc (que estorna o crédito)", async () => {
    const m = await montar();
    try {
      // Socket de verdade, destruído depois do primeiro evento (como uma aba fechada no navegador).
      const primeiro = await new Promise<string>((ok, erro) => {
        const req = http({ host: "127.0.0.1", port: m.porta, path: "/v1/ia/gerar", method: "POST",
          headers: { cookie: `${COOKIE_SESSAO}=${m.sessao}`, origin: APP, "content-type": "application/json" } }, (res) => {
          res.once("data", (d: Buffer) => { ok(d.toString()); req.destroy(); });
        });
        req.on("error", (e) => { if (!req.destroyed) erro(e); });
        req.end(JSON.stringify({ descricao: "balcão de 2 m com pia" }));
      });
      expect(primeiro).toBe(PRIMEIRO_EVENTO);
      await expect(Promise.race([m.sse.cancelado.then(() => "cancelado"), new Promise((ok) => setTimeout(() => ok("esperou demais"), 5000))]))
        .resolves.toBe("cancelado");
      expect(m.sse.estado.terminou).toBe(false);
    } finally { m.sse.liberar(); await m.fechar(); }
  });

  it("respostas JSON da IA (ex.: 429 sem créditos) seguem iguais, em problem+json", async () => {
    const ia429 = createServer((req, res) => {
      req.resume();
      res.writeHead(429, { "content-type": "application/problem+json" });
      res.end(JSON.stringify({ type: "https://esquadro.app/erros/IA_LIMITE_PLANO", title: "Créditos de IA do mês esgotados", status: 429, codigo: "IA_LIMITE_PLANO" }));
    });
    await new Promise<void>((ok) => ia429.listen(0, "127.0.0.1", ok));
    const cfg = lerConfig(env({ UPSTREAM_IA: `http://127.0.0.1:${(ia429.address() as { port: number }).port}` }));
    const bff = criarApp({ config: cfg, oidc: criarClienteOidc({ ...cfg.oidc, redirectUri: `${APP}/auth/callback` }), agora: () => relogio });
    try {
      const { sessao } = await entrar();
      const r = await bff.inject({ method: "POST", url: "/v1/ia/gerar", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: APP, "content-type": "application/json" }, payload: "{}" });
      expect(r.statusCode).toBe(429);
      expect(r.headers["content-type"]).toBe("application/problem+json");
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(r.json().codigo).toBe("IA_LIMITE_PLANO");
    } finally { await bff.close(); await new Promise<void>((ok) => ia429.close(() => ok())); }
  });
});

describe("limite de corpo do rascunho por fotos (SPEC-006 R27, ADR-0028)", () => {
  const MB = 1024 * 1024;
  /** ia-svc falso: conta os bytes recebidos por chamada e responde em SSE, como o rascunho por fotos. */
  async function subirIaContador() {
    const recebidos: { url: string; bytes: number; authorization?: string }[] = [];
    const servidor = createServer((req, res) => {
      let bytes = 0;
      req.on("data", (d: Buffer) => { bytes += d.length; });
      req.on("end", () => {
        recebidos.push({ url: req.url ?? "", bytes, ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) });
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(`event: rascunho
data: {"bytes":${bytes}}

`);
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
    return { url: `http://127.0.0.1:${(servidor.address() as { port: number }).port}`, recebidos,
      fechar: () => new Promise<void>((ok) => { servidor.closeAllConnections(); servidor.close(() => ok()); }) };
  }
  /** Corpo JSON com exatamente `n` bytes (imagem em base64 de mentira). */
  const corpo = (n: number) => { const ini = '{"imagens":[{"tipo":"image/jpeg","dados":"', fim = '"}]}'; return ini + "A".repeat(n - ini.length - fim.length) + fim; };
  let iaFalso: Awaited<ReturnType<typeof subirIaContador>>;
  let bff: FastifyInstance;
  let sessao: string;
  beforeAll(async () => {
    iaFalso = await subirIaContador();
    const cfg = lerConfig(env({ UPSTREAM_IA: iaFalso.url }));
    bff = criarApp({ config: cfg, oidc: criarClienteOidc({ ...cfg.oidc, redirectUri: `${APP}/auth/callback` }), agora: () => relogio });
    sessao = (await entrar()).sessao!;
  });
  afterAll(async () => { await bff.close(); await iaFalso.fechar(); });
  const enviar = (url: string, n: number, origin = APP) => bff.inject({ method: "POST", url,
    headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin, "content-type": "application/json" }, payload: corpo(n) });

  it("os limites: 4,5 MB (4 718 592 bytes) só no rascunho; 2 MB no resto", () => {
    expect(LIMITE_CORPO_RASCUNHO_FOTOS).toBe(4_718_592);
    expect(LIMITE_CORPO_PADRAO).toBe(2 * MB);
  });

  it("4 MB no rascunho passa inteiro ao ia-svc, com o token da sessão, e a resposta SSE volta em fluxo", async () => {
    iaFalso.recebidos.length = 0;
    const r = await enviar("/v1/ia/rascunho-fotos", 4 * MB);
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
    expect(r.headers["content-type"]).toBe("text/event-stream");
    expect(r.headers["cache-control"]).toBe("no-cache");
    expect(r.headers["x-accel-buffering"]).toBe("no");
    expect(r.body).toBe(`event: rascunho
data: {"bytes":${4 * MB}}

`);
    expect(iaFalso.recebidos).toEqual([{ url: "/v1/ia/rascunho-fotos", bytes: 4 * MB, authorization: expect.stringMatching(/^Bearer eyJ/) }]);
  });

  it("no limite exato passa; um byte acima, ou 5 MB → 413 CORPO_GRANDE_DEMAIS sem chegar ao ia-svc", async () => {
    iaFalso.recebidos.length = 0;
    expect((await enviar("/v1/ia/rascunho-fotos", LIMITE_CORPO_RASCUNHO_FOTOS)).statusCode).toBe(200);
    expect((await enviar("/v1/ia/rascunho-fotos?x=1", LIMITE_CORPO_RASCUNHO_FOTOS)).statusCode).toBe(200);   // query não muda a rota
    for (const n of [LIMITE_CORPO_RASCUNHO_FOTOS + 1, 5 * MB]) {
      const r = await enviar("/v1/ia/rascunho-fotos", n);
      expect(r.statusCode).toBe(413);
      expect(r.headers["content-type"]).toContain("application/problem+json");
      expect(r.json()).toMatchObject({ status: 413, codigo: "CORPO_GRANDE_DEMAIS", title: "O corpo da requisição é maior que o limite aceito" });
    }
    expect(iaFalso.recebidos).toHaveLength(2);
  });

  it("2,5 MB em qualquer outra rota /v1 (inclusive as outras da IA e variações do caminho) → 413; 2 MB passa", async () => {
    iaFalso.recebidos.length = 0;
    for (const url of ["/v1/ia/gerar", "/v1/ia/sugerir-item", "/v1/projetos", "/v1/ia/rascunho-fotos/", "/v1/ia/rascunho-fotosx", "/v1/ia/RASCUNHO-FOTOS"]) {
      const r = await enviar(url, 2.5 * MB);
      expect(r.statusCode, url).toBe(413);
      expect(r.json().codigo).toBe("CORPO_GRANDE_DEMAIS");
    }
    expect(iaFalso.recebidos).toHaveLength(0);
    expect((await enviar("/v1/ia/gerar", LIMITE_CORPO_PADRAO)).statusCode).toBe(200);
    // PUT no mesmo caminho não herda o limite maior (só o POST do rascunho).
    const put = await bff.inject({ method: "PUT", url: "/v1/ia/rascunho-fotos",
      headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: APP, "content-type": "application/json" }, payload: corpo(2.5 * MB) });
    expect(put.statusCode).toBe(413);
  });

  it("a rota do rascunho segue as mesmas proteções do proxy: outra origem → 403 sem chegar ao ia-svc; sem sessão, nenhum token segue", async () => {
    iaFalso.recebidos.length = 0;
    expect((await enviar("/v1/ia/rascunho-fotos", 1024, "https://malicioso.com")).statusCode).toBe(403);
    expect(iaFalso.recebidos).toHaveLength(0);
    // Sem sessão o BFF repassa sem Authorization (o ia-svc responde 401); um Authorization forjado do navegador nunca segue.
    await bff.inject({ method: "POST", url: "/v1/ia/rascunho-fotos", headers: { origin: APP, authorization: "Bearer forjado", "content-type": "application/json" }, payload: corpo(1024) });
    expect(iaFalso.recebidos).toEqual([{ url: "/v1/ia/rascunho-fotos", bytes: 1024 }]);
  });
});

describe("logout", () => {
  it("apaga a sessão, revoga o refresh token e devolve a saída do IdP", async () => {
    const { sessao } = await entrar();
    const antes = idp.revogados.length;
    const r = await app.inject({ method: "POST", url: "/auth/logout", headers: { cookie: `${COOKIE_SESSAO}=${sessao}`, origin: APP } });
    expect(r.statusCode).toBe(200);
    expect(setCookies(r).some((c) => c.startsWith(`${COOKIE_SESSAO}=;`) && c.includes("Max-Age=0"))).toBe(true);
    expect(idp.revogados.length).toBe(antes + 1);
    const saida = new URL(r.json().redirecionar);
    expect(saida.pathname).toBe("/oidc/v1/end_session");
    expect(saida.searchParams.get("post_logout_redirect_uri")).toBe(`${APP}/`);
  });

  it("logout de outra origem: 403", async () => {
    const r = await app.inject({ method: "POST", url: "/auth/logout", headers: { origin: "https://malicioso.com" } });
    expect(r.statusCode).toBe(403);
  });
});

describe("configuração", () => {
  it("recusa chave de sessão fraca, issuer http público e variáveis ausentes", () => {
    expect(() => lerConfig(env({ SESSION_KEY: "curta" }))).toThrow(/32 bytes/);
    expect(() => lerConfig(env({ ZITADEL_ISSUER: "http://auth.exemplo.com" }))).toThrow(/https/);
    expect(() => lerConfig({ ...env(), OIDC_CLIENT_SECRET: undefined })).toThrow(/OIDC_CLIENT_SECRET/);
  });
});
