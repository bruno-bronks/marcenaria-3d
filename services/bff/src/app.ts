// BFF (ADR-0009, ADR-0016): o navegador só conhece um cookie opaco; tokens ficam aqui.
import { timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import type { ReadableStream as ReadableStreamWeb } from "node:stream/web";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { decodeJwt } from "jose";
import type { Config } from "./config";
import { aleatorio, ErroOidc, type ClienteOidc, type Tokens } from "./oidc";
import {
  COOKIE_LOGIN, COOKIE_SESSAO, TAMANHO_MAXIMO, abrir, apagarCookie, cookie, lerCookies, selar,
  type PedidoLogin, type Sessao,
} from "./sessao";

export const NOME_SERVICO = "bff";
const VALIDADE_LOGIN_S = 600;
const MARGEM_RENOVACAO_S = 30;
const ESCRITA = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CABECALHOS_IDA = ["content-type", "accept", "if-match", "if-none-match", "x-request-id"];
const CABECALHOS_VOLTA = ["content-type", "etag", "location", "www-authenticate", "retry-after",
  "content-disposition", "content-security-policy", "x-projeto-rev", "x-ordem-codigo"];   // arquivos do producao-svc (ADR-0017, ADR-0019)
const CLAIM_ORG = "urn:zitadel:iam:user:resourceowner:id";

export interface Dependencias { config: Config; oidc: ClienteOidc; fetchUpstream?: typeof fetch; agora?: () => number }

/** Só caminhos relativos do próprio editor (sem open redirect: nada de //, \\, esquema ou /auth). */
export function retornoSeguro(r: unknown): string {
  if (typeof r !== "string" || r.length > 512) return "/";
  if (!/^\/(?![\/\\])[^\s\\]*$/.test(r) || r.startsWith("/auth/")) return "/";
  return r;
}

const iguais = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

function problema(reply: FastifyReply, status: number, codigo: string, title: string) {
  return reply.code(status).type("application/problem+json")
    .send({ type: `https://esquadro.app/erros/${codigo}`, title, status, codigo, instance: reply.request.url });
}

/** Espera padrão por um serviço; a IA (F5.1: geração com progresso por SSE) leva dezenas de segundos. */
export const TIMEOUT_UPSTREAM_MS = 25_000;
export const TIMEOUT_IA_MS = 90_000;
/** Corpo máximo de qualquer rota (2 MB). */
export const LIMITE_CORPO_PADRAO = 2 * 1024 * 1024;
/** Corpo máximo de `POST /v1/ia/rascunho-fotos` (4,5 MB; SPEC-006 R27): até 6 imagens de 700 000 caracteres em base64. */
export const LIMITE_CORPO_RASCUNHO_FOTOS = 4_718_592;

type Upstreams = Pick<Config, "upstreamProjeto" | "upstreamProducao" | "upstreamCadastro" | "upstreamIa">;

/**
 * Roteamento por caminho (só chega aqui o que começa com /v1/): cadastro e equipe → cadastro-svc; exportações →
 * producao-svc; IA → ia-svc, com espera maior; o resto da API → projeto-svc. Rotas /interno/* nunca passam pelo BFF.
 */
/** O caminho chega ao serviço exatamente como foi roteado aqui: sob /v1/ e sem segmentos que a URL reescreveria. */
export function caminhoCanonico(url: string): boolean {
  const caminho = url.split("?", 1)[0]!;
  let normalizado: string;
  try { normalizado = new URL(caminho, "http://bff.invalid").pathname; } catch { return false; }
  return normalizado === caminho && caminho.startsWith("/v1/");
}

export function destinoUpstream(url: string, config: Upstreams): { base: string; timeoutMs: number } {
  if (/^\/v1\/(cadastro|equipe)(\/|\?|$)/.test(url)) return { base: config.upstreamCadastro, timeoutMs: TIMEOUT_UPSTREAM_MS };
  if (/^\/v1\/exportacoes(\/|\?|$)/.test(url)) return { base: config.upstreamProducao, timeoutMs: TIMEOUT_UPSTREAM_MS };
  if (/^\/v1\/ia(\/|\?|$)/.test(url)) return { base: config.upstreamIa, timeoutMs: TIMEOUT_IA_MS };
  return { base: config.upstreamProjeto, timeoutMs: TIMEOUT_UPSTREAM_MS };
}

export function criarApp({ config, oidc, fetchUpstream = fetch, agora = Date.now }: Dependencias): FastifyInstance {
  const [chaveAtual] = config.chavesSessao as [Buffer, ...Buffer[]];
  const app = Fastify({
    bodyLimit: LIMITE_CORPO_PADRAO,
    trustProxy: "127.0.0.1,10.42.0.1",
    logger: {
      level: config.nivelLog,
      base: { servico: NOME_SERVICO, versao: config.versao },
      redact: { paths: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]'], remove: true },
    },
    requestIdHeader: "x-request-id",
  });

  app.addHook("onSend", async (_req, reply) => {
    // SSE da IA (F5.1): no-cache, como pede o EventSource; o resto, no-store.
    const sse = String(reply.getHeader("content-type") ?? "").startsWith("text/event-stream");
    reply.header("cache-control", sse ? "no-cache" : "no-store");
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");   // o callback carrega ?code= — não vazar por Referer
  });

  // ---------- sessão ----------
  const agoraS = () => Math.floor(agora() / 1000);
  const lerSessao = (req: FastifyRequest) => abrir<Sessao>(config.chavesSessao, COOKIE_SESSAO, lerCookies(req.headers.cookie).get(COOKIE_SESSAO), agora());

  function gravarSessao(reply: FastifyReply, s: Sessao) {
    const restante = s.criada + config.sessaoMaximaS - agoraS();
    const valor = selar(chaveAtual, COOKIE_SESSAO, s, restante, agora());
    if (valor.length > TAMANHO_MAXIMO) throw new Error(`sessão excede o limite do cookie (${valor.length} bytes)`);
    reply.header("set-cookie", cookie(COOKIE_SESSAO, valor, restante));
  }

  // Uma renovação por refresh token em voo (o Zitadel invalida o refresh token usado; requisições paralelas
  // com o mesmo cookie reaproveitam o resultado). Réplica única na VPS; com mais réplicas, mover para Valkey.
  const renovacoes = new Map<string, Promise<Tokens>>();
  function renovar(rt: string) {
    let p = renovacoes.get(rt);
    if (!p) {
      p = oidc.renovar(rt);
      renovacoes.set(rt, p);
      const limpar = () => setTimeout(() => renovacoes.delete(rt), 60_000).unref();
      p.then(limpar, limpar);
    }
    return p;
  }

  /** Sessão com access token válido, renovando se preciso; `null` se não há sessão utilizável. */
  async function sessaoValida(req: FastifyRequest, reply: FastifyReply): Promise<Sessao | null> {
    const s = lerSessao(req);
    if (!s) return null;
    if (s.exp - MARGEM_RENOVACAO_S > agoraS()) return s;
    if (!s.rt) { reply.header("set-cookie", apagarCookie(COOKIE_SESSAO)); return null; }
    try {
      const t = await renovar(s.rt);
      const nova: Sessao = { ...s, at: t.accessToken, exp: t.expiraEm, rt: t.refreshToken ?? s.rt };
      gravarSessao(reply, nova);
      return nova;
    } catch (e) {
      req.log.warn({ err: e instanceof ErroOidc ? e.message : e }, "renovação de sessão falhou");
      if (e instanceof ErroOidc) reply.header("set-cookie", apagarCookie(COOKIE_SESSAO));
      return null;
    }
  }

  /** CSRF: escrita só da própria origem (além do SameSite=Lax). */
  function mesmaOrigem(req: FastifyRequest) {
    const origem = req.headers.origin;
    if (typeof origem === "string") return origem === config.appUrl;
    return req.headers["sec-fetch-site"] === "same-origin";
  }

  // ---------- saúde ----------
  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async (_req, reply) => {
    try { await oidc.descobrir(); return { status: "pronto" }; }
    catch { return problema(reply, 503, "SERVICO_INDISPONIVEL", "Provedor de identidade indisponível"); }
  });

  // ---------- login ----------
  app.get<{ Querystring: { retorno?: string } }>("/auth/login", async (req, reply) => {
    const pedido: PedidoLogin = { state: aleatorio(), nonce: aleatorio(), verifier: aleatorio(), retorno: retornoSeguro(req.query.retorno) };
    reply.header("set-cookie", cookie(COOKIE_LOGIN, selar(chaveAtual, COOKIE_LOGIN, pedido, VALIDADE_LOGIN_S, agora()), VALIDADE_LOGIN_S));
    return reply.redirect(await oidc.urlAutorizacao(pedido), 302);
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/auth/callback", async (req, reply) => {
    const pedido = abrir<PedidoLogin>(config.chavesSessao, COOKIE_LOGIN, lerCookies(req.headers.cookie).get(COOKIE_LOGIN), agora());
    reply.header("set-cookie", apagarCookie(COOKIE_LOGIN));   // uso único
    const { code, state, error } = req.query;
    if (error) {
      req.log.info({ erro: String(error).slice(0, 64) }, "login recusado pelo provedor");
      return reply.redirect(`${config.appUrl}/?login=recusado`, 302);
    }
    if (!pedido || typeof state !== "string" || !iguais(state, pedido.state) || typeof code !== "string" || code.length > 2048) {
      return problema(reply, 400, "LOGIN_INVALIDO", "Login expirado ou inválido. Tente entrar de novo.");
    }
    try {
      const t = await oidc.trocarCodigo(code, pedido.verifier, pedido.nonce);
      const perfil = await oidc.perfil(t.accessToken);
      if (perfil.sub && perfil.sub !== t.sub) throw new ErroOidc("userinfo de outro usuário");
      gravarSessao(reply, { at: t.accessToken, exp: t.expiraEm, rt: t.refreshToken, usuario: { sub: t.sub, nome: perfil.nome, email: perfil.email }, criada: agoraS() });
      req.log.info({ sub: t.sub }, "sessão iniciada");
      return reply.redirect(`${config.appUrl}${pedido.retorno}`, 302);
    } catch (e) {
      req.log.warn({ err: e instanceof Error ? e.message : e }, "callback falhou");
      return problema(reply, 400, "LOGIN_INVALIDO", "Não foi possível concluir o login. Tente de novo.");
    }
  });

  app.get("/auth/sessao", async (req, reply) => {
    const s = await sessaoValida(req, reply);
    if (!s) return { autenticado: false };
    const c = decodeJwt(s.at);
    const papeisBrutos = c[`urn:zitadel:iam:org:project:${config.oidc.projetoId}:roles`];
    const org = c[CLAIM_ORG];
    const papeis = papeisBrutos && typeof papeisBrutos === "object" && typeof org === "string"
      ? Object.entries(papeisBrutos as Record<string, unknown>).filter(([, v]) => !!v && typeof v === "object" && Object.hasOwn(v, org)).map(([k]) => k)
      : [];
    // id e organização permitem ao editor não misturar projetos de contas diferentes no mesmo navegador
    return { autenticado: true, usuario: { id: s.usuario.sub, nome: s.usuario.nome, email: s.usuario.email }, organizacao: typeof org === "string" ? org : null, papeis };
  });

  app.post("/auth/logout", async (req, reply) => {
    if (!mesmaOrigem(req)) return problema(reply, 403, "ORIGEM_RECUSADA", "Origem não permitida");
    const s = lerSessao(req);
    reply.header("set-cookie", apagarCookie(COOKIE_SESSAO));
    if (s?.rt) await oidc.revogar(s.rt);
    let redirecionar = `${config.appUrl}/`;
    try { redirecionar = await oidc.urlSaida(`${config.appUrl}/`); } catch { /* sem IdP: logout local basta */ }
    return { redirecionar };
  });

  // ---------- proxy /v1 → serviços ----------
  app.register(async (escopo) => {
    escopo.removeAllContentTypeParsers();
    escopo.addContentTypeParser("*", { parseAs: "buffer" }, (_req, corpo, feito) => feito(null, corpo));

    const repassar = async (req: FastifyRequest, reply: FastifyReply) => {
      // SPEC-006 R17: o fetch normaliza o caminho (WHATWG URL: "..", "%2e%2e", "\\"), então "/v1/../interno/x" sairia
      // daqui como "/interno/x". Caminho que mudaria na normalização não é repassado (nem roteado).
      if (!caminhoCanonico(req.url)) return problema(reply, 404, "RECURSO_NAO_ENCONTRADO", "Recurso não encontrado");
      // Webhook da InfinitePay (ADR-0021 §6): servidor→servidor, sem Origin e sem sessão. Não confia no corpo: o
      // projeto-svc só usa o order_nsu para confirmar no payment_check. É a ÚNICA escrita sem verificação de origem.
      const webhook = req.method === "POST" && /^\/v1\/cobrancas\/webhook(\?|$)/.test(req.url);
      if (ESCRITA.has(req.method) && !webhook && !mesmaOrigem(req)) return problema(reply, 403, "ORIGEM_RECUSADA", "Origem não permitida");
      // Cadastro (ADR-0020): público e SEM token de usuário — o serviço com credencial administrativa nunca recebe tokens.
      const cadastro = /^\/v1\/cadastro(\/|\?|$)/.test(req.url);
      // Equipe (F3.4d) também vai ao cadastro-svc (destinoUpstream), mas COM o token do usuário — é dele que vêm a
      // organização e o papel. A IA (/v1/ia/*) também leva o token: o ia-svc valida e repassa ao projeto-svc.
      const s = cadastro || webhook ? null : await sessaoValida(req, reply);
      const cab: Record<string, string> = {};
      for (const h of CABECALHOS_IDA) { const v = req.headers[h]; if (typeof v === "string") cab[h] = v; }
      cab["x-request-id"] = req.id;
      cab["x-cliente-ip"] = req.ip;   // calculado aqui (trustProxy: nginx); um x-cliente-ip vindo do navegador é descartado
      if (s) cab.authorization = `Bearer ${s.at}`;   // Authorization e Cookie do navegador NUNCA seguem
      // IA (F5.1): a resposta segue EM FLUXO (SSE de /v1/ia/gerar). Se o navegador fechar a conexão antes do fim,
      // o pedido ao ia-svc é cancelado — e o ia-svc estorna o crédito (SPEC-006 R6).
      const ia = /^\/v1\/ia(\/|\?|$)/.test(req.url);
      const cancelamento = new AbortController();
      if (ia) reply.raw.on("close", () => { if (!reply.raw.writableFinished) cancelamento.abort(); });
      let r: Response;
      try {
        const { base, timeoutMs } = destinoUpstream(req.url, config);
        r = await fetchUpstream(base + req.url, {
          method: req.method,
          headers: cab,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : (req.body as Buffer | undefined),
          redirect: "manual",
          signal: ia ? AbortSignal.any([AbortSignal.timeout(timeoutMs), cancelamento.signal]) : AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        req.log.error({ err: e }, "upstream indisponível");
        return problema(reply, 502, "SERVICO_INDISPONIVEL", "Serviço indisponível");
      }
      reply.code(r.status);
      for (const h of CABECALHOS_VOLTA) { const v = r.headers.get(h); if (v) reply.header(h, v); }
      if (!r.headers.get("content-type")) reply.type("application/octet-stream");   // nunca deixar o navegador adivinhar (nosniff já vai)
      if (ia && r.body) {
        reply.header("x-accel-buffering", "no");   // o nginx da VPS não segura os eventos
        // Proxy em fluxo: mesmos bytes do ia-svc, com o content-type dele (text/event-stream ou JSON), sem bufferizar.
        return reply.send(Readable.fromWeb(r.body as ReadableStreamWeb<Uint8Array>));   // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
      }
      // Proxy: bytes do serviço interno com o content-type dele (JSON/problem+json), não HTML montado com entrada do usuário.
      return reply.send(Buffer.from(await r.arrayBuffer()));   // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
    };
    escopo.all("/v1/*", repassar);
    // Rascunho por fotos (SPEC-006 R27, ADR-0028): só esta rota aceita até 4,5 MB (até 6 imagens preparadas no navegador),
    // abaixo do client_max_body_size de 5 MB do nginx. A rota estática tem precedência sobre o curinga; o resto fica em 2 MB.
    escopo.post("/v1/ia/rascunho-fotos", { bodyLimit: LIMITE_CORPO_RASCUNHO_FOTOS }, repassar);
  });

  app.setNotFoundHandler((_req, reply) => problema(reply, 404, "RECURSO_NAO_ENCONTRADO", "Recurso não encontrado"));
  app.setErrorHandler((err: { statusCode?: number; message: string }, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) req.log.error({ err }, "erro inesperado");
    if (status === 413) return problema(reply, 413, "CORPO_GRANDE_DEMAIS", "O corpo da requisição é maior que o limite aceito");
    return problema(reply, status, status === 500 ? "ERRO_INTERNO" : "REQUISICAO_INVALIDA", status === 500 ? "Erro interno" : "Requisição inválida");
  });

  return app;
}
