// F3.3 — ordem de produção a partir da aprovação (ADR-0019) com Postgres real.
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import pgLib from "pg";
import { criarModulo, normalizarProjeto } from "@esquadro/core";
import { autenticadorOidc, tenantDaOrganizacao } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioProjetos } from "../src/adapters/out/db/repositorio-projetos";
import { criarRepositorioCatalogo } from "../src/modulos/catalogo/repositorio";
import { criarRepositorioComercial } from "../src/modulos/comercial/repositorio";
import { criarRepositorioLinkPublico } from "../src/modulos/comercial/link-publico";
import { criarRepositorioProducao, type RepositorioProducao } from "../src/modulos/producao/repositorio";
import { processarOutbox, type Tratador } from "../src/modulos/producao/consumidor-outbox";
import { tratadoresOutbox } from "../src/modulos/producao/tratadores";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ORG_A = "398856000000000401", ORG_B = "398856000000000402";
const silencioso = { info: () => {}, warn: () => {}, error: () => {} };
let pool: pgLib.Pool;
let app: FastifyInstance;
let repo: RepositorioProducao;
let token: (org: string, papeis?: string[]) => Promise<string>;

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  repo = criarRepositorioProducao(pool);
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  token = (org, papeis = ["dono"]) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": org,
    [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [org]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(`u-${org}`).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO });
  app = criarApp({
    config, verificacoes: [],
    projetos: criarRepositorioProjetos(pool), catalogo: criarRepositorioCatalogo(pool),
    comercial: criarRepositorioComercial(pool), linkPublico: criarRepositorioLinkPublico(pool), producao: repo,
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

const consumir = (extra: Record<string, Tratador> = {}) => processarOutbox(pool, { ...tratadoresOutbox(repo), ...extra }, silencioso);
const comEmpresa = async <T>(org: string, f: (c: pgLib.PoolClient) => Promise<T>) => {
  const c = await pool.connect();
  try { await c.query("BEGIN"); await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]); return await f(c); }
  finally { await c.query("ROLLBACK"); c.release(); }
};

let n = 0;
/** Projeto emitido, enviado e APROVADO pelo cliente; devolve o orçamento. */
async function aprovado(org = ORG_A, corte?: string) {
  let k = 0;
  const p = normalizarProjeto({ id: `op-${++n}`, name: `Cozinha ${n}`, client: { name: "Maria", phone: "(11) 99999-0000", addr: "Rua A, 1" },
    settings: { margem: 42, ...(corte ? { corte } : {}) }, modules: [criarModulo("balcao", { x: 0 }, () => `o${n}-${++k}`)] }, () => `o${n}-${++k}`);
  const auth = await token(org);
  const cp = await app.inject({ method: "POST", url: "/v1/projetos", headers: { authorization: auth }, payload: { projeto: p } });
  const o = (await app.inject({ method: "POST", url: "/v1/orcamentos", headers: { authorization: auth }, payload: { projetoId: p.id, rev: cp.json().rev } })).json();
  const t = (await app.inject({ method: "POST", url: `/v1/orcamentos/${o.id}/link`, headers: { authorization: auth } })).json().token;
  const d = await app.inject({ method: "POST", url: `/v1/publico/propostas/${t}/decisao`, payload: { decisao: "aprovar" } });
  expect(d.statusCode).toBe(200);
  return { orcamentoId: o.id as string, projetoId: p.id, auth };
}
const ordensDo = (org: string, orcamentoId: string) =>
  comEmpresa(org, (c) => c.query<{ id: string; numero: number; status: string }>("SELECT id, numero, status FROM producao.ordem WHERE orcamento_id = $1", [orcamentoId])).then((r) => r.rows);
async function ordemDe(org = ORG_A, corte?: string) {
  const a = await aprovado(org, corte);
  await consumir();
  const [o] = await ordensDo(org, a.orcamentoId);
  expect(o).toBeDefined();
  return { ...a, ordemId: o!.id };
}
const mudar = async (id: string, status: string, auth: string) =>
  app.inject({ method: "POST", url: `/v1/ordens/${id}/status`, headers: { authorization: auth }, payload: { status } });

describe("aprovação vira ordem (consumidor da outbox)", () => {
  it("cria a ordem em 'a_fazer', presa à versão aprovada, e marca a mensagem como publicada", async () => {
    const a = await aprovado();
    expect(await ordensDo(ORG_A, a.orcamentoId)).toEqual([]);
    await consumir();
    const [o] = await ordensDo(ORG_A, a.orcamentoId);
    expect(o).toMatchObject({ status: "a_fazer" });
    const pub = await comEmpresa(ORG_A, (c) => c.query("SELECT publicado_em FROM public.outbox WHERE dados->>'orcamentoId' = $1", [a.orcamentoId]));
    expect(pub.rows[0].publicado_em).not.toBeNull();
    const det = (await app.inject({ method: "GET", url: `/v1/ordens/${o!.id}`, headers: { authorization: a.auth } })).json();
    expect(det).toMatchObject({ codigo: `OP-${String(o!.numero).padStart(4, "0")}`, versao: 1, projetoId: a.projetoId, status: "a_fazer" });
    expect(det.eventos).toEqual([expect.objectContaining({ de: null, para: "a_fazer", autor: "sistema" })]);
  });

  it("exatamente uma ordem: reprocessar a mesma mensagem e dois consumidores ao mesmo tempo não duplicam", async () => {
    const a = await aprovado();
    await Promise.all([consumir(), consumir(), consumir()]);
    // força o reprocessamento (como se a marcação de publicada tivesse se perdido)
    const su = new pgLib.Client({ connectionString: inject("urlSu") });
    await su.connect();
    try { await su.query("UPDATE public.outbox SET publicado_em = NULL WHERE dados->>'orcamentoId' = $1", [a.orcamentoId]); } finally { await su.end(); }
    await consumir();
    expect(await ordensDo(ORG_A, a.orcamentoId)).toHaveLength(1);
  });

  it("numeração sequencial por empresa, sem buracos nem repetição", async () => {
    const as = await Promise.all([aprovado(ORG_B), aprovado(ORG_B), aprovado(ORG_B)]);
    await consumir();
    const nums = (await Promise.all(as.map((a) => ordensDo(ORG_B, a.orcamentoId)))).map((r) => r[0]!.numero).sort((x, y) => x - y);
    expect(new Set(nums).size).toBe(3);
    expect(nums[2]! - nums[0]!).toBe(2);
  });

  it("mensagem com falha soma tentativas, guarda o erro e não trava as outras", async () => {
    await comEmpresa(ORG_A, async (c) => {
      await c.query("INSERT INTO public.outbox (tenant_id, tipo, assunto, dados) VALUES (public.tenant_atual(), 'teste.falha.v1', 'teste.falha.v1', '{}')");
      await c.query("COMMIT");
    });
    const a = await aprovado();
    const falhar: Tratador = async () => { throw new Error("quebrou de propósito"); };
    const r = await consumir({ "teste.falha.v1": falhar });
    expect(r.falhas).toBeGreaterThanOrEqual(1);
    expect(await ordensDo(ORG_A, a.orcamentoId)).toHaveLength(1);
    const m = await comEmpresa(ORG_A, (c) => c.query("SELECT tentativas, ultimo_erro, publicado_em FROM public.outbox WHERE assunto = 'teste.falha.v1'"));
    expect(m.rows[0]).toMatchObject({ tentativas: 1, ultimo_erro: "quebrou de propósito", publicado_em: null });
    // após 10 tentativas, deixa de ser oferecida
    for (let i = 0; i < 12; i++) await consumir({ "teste.falha.v1": falhar });
    const fim = await comEmpresa(ORG_A, (c) => c.query("SELECT tentativas FROM public.outbox WHERE assunto = 'teste.falha.v1'"));
    expect(fim.rows[0].tentativas).toBe(10);
  });

  it("mensagem fora do contrato não cria ordem e conta como falha", async () => {
    await comEmpresa(ORG_A, async (c) => {
      await c.query("INSERT INTO public.outbox (tenant_id, tipo, assunto, dados) VALUES (public.tenant_atual(), $1, $1, '{\"orcamentoId\": 7}')", ["esquadro.comercial.orcamento.aprovado.v1"]);
      await c.query("COMMIT");
    });
    await consumir();
    const m = await comEmpresa(ORG_A, (c) => c.query("SELECT tentativas, ultimo_erro FROM public.outbox WHERE dados->>'orcamentoId' = '7'"));
    expect(m.rows[0]).toMatchObject({ tentativas: 1, ultimo_erro: "mensagem orcamento.aprovado fora do contrato" });
  });
});

describe("status da ordem", () => {
  it("avança a_fazer → em_producao → pronta → entregue, com trilha de eventos e autor", async () => {
    const o = await ordemDe();
    const prod = await token(ORG_A, ["producao"]);
    for (const s of ["em_producao", "pronta", "entregue"]) expect((await mudar(o.ordemId, s, prod)).statusCode).toBe(200);
    const det = (await app.inject({ method: "GET", url: `/v1/ordens/${o.ordemId}`, headers: { authorization: prod } })).json();
    expect(det.status).toBe("entregue");
    expect(det.eventos.map((e: { para: string }) => e.para)).toEqual(["a_fazer", "em_producao", "pronta", "entregue"]);
    expect(det.eventos[1].autor).toBe(`u-${ORG_A}`);
  });

  it("transição inválida: 409 com os próximos passos; entregue não cancela", async () => {
    const o = await ordemDe();
    const r = await mudar(o.ordemId, "entregue", o.auth);
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ codigo: "ORDEM_TRANSICAO_INVALIDA", detail: "Próximos passos possíveis: em produção, cancelada." });
    for (const s of ["em_producao", "pronta", "entregue"]) await mudar(o.ordemId, s, o.auth);
    expect((await mudar(o.ordemId, "cancelada", o.auth)).json()).toMatchObject({ codigo: "ORDEM_TRANSICAO_INVALIDA", detail: "Esta ordem está encerrada." });
  });

  it("cancela de qualquer status antes da entrega", async () => {
    const o = await ordemDe();
    await mudar(o.ordemId, "em_producao", o.auth);
    expect((await mudar(o.ordemId, "cancelada", o.auth)).json().status).toBe("cancelada");
  });

  it("projetista consulta mas não muda; leitura nem consulta; sem login: 401", async () => {
    const o = await ordemDe();
    const proj = await token(ORG_A, ["projetista"]);
    expect((await app.inject({ method: "GET", url: `/v1/ordens/${o.ordemId}`, headers: { authorization: proj } })).statusCode).toBe(200);
    expect((await mudar(o.ordemId, "em_producao", proj)).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/v1/ordens", headers: { authorization: await token(ORG_A, ["leitura"]) } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: `/v1/ordens/${o.ordemId}/status`, payload: { status: "pronta" } })).statusCode).toBe(401);
  });

  it("produção de outra empresa não vê nem muda a ordem (404)", async () => {
    const o = await ordemDe(ORG_A);
    const outra = await token(ORG_B, ["producao"]);
    expect((await app.inject({ method: "GET", url: `/v1/ordens/${o.ordemId}`, headers: { authorization: outra } })).statusCode).toBe(404);
    expect((await mudar(o.ordemId, "em_producao", outra)).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/v1/ordens/${o.ordemId}/base-producao`, headers: { authorization: outra } })).statusCode).toBe(404);
    const lista = (await app.inject({ method: "GET", url: "/v1/ordens", headers: { authorization: outra } })).json().itens;
    expect(lista.map((x: { id: string }) => x.id)).not.toContain(o.ordemId);
    expect((await ordensDo(ORG_A, o.orcamentoId))[0]!.status).toBe("a_fazer");
  });

  it("lista filtra por status", async () => {
    const o = await ordemDe();
    await mudar(o.ordemId, "em_producao", o.auth);
    const r = (await app.inject({ method: "GET", url: "/v1/ordens?status=em_producao", headers: { authorization: o.auth } })).json().itens;
    expect(r.every((x: { status: string }) => x.status === "em_producao")).toBe(true);
    expect(r.map((x: { id: string }) => x.id)).toContain(o.ordemId);
    expect((await app.inject({ method: "GET", url: "/v1/ordens?status=qualquer", headers: { authorization: o.auth } })).statusCode).toBe(422);
  });
});

describe("base de produção", () => {
  it("projeto congelado sem preço, margem nem dado do cliente", async () => {
    const o = await ordemDe();
    const r = await app.inject({ method: "GET", url: `/v1/ordens/${o.ordemId}/base-producao`, headers: { authorization: await token(ORG_A, ["producao"]) } });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.projeto.modules.length).toBe(1);
    expect(Object.keys(b.projeto.settings).sort()).toEqual(["chargeMode", "kerf", "perdaFita", "sheetL", "sheetW", "trim"]);
    const chaves: string[] = [];
    const varrer = (v: unknown) => { if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { chaves.push(k); varrer(x); } };
    varrer(b);
    expect(chaves.filter((k) => /preco|precos|custo|total|vista|parcela|margem|client|phone|addr/i.test(k))).toEqual([]);
    expect(JSON.stringify(b)).not.toMatch(/Maria|99999|Rua A/);
    for (const it of b.itens) expect(Object.keys(it).every((k) => ["ref", "nome", "fab", "tipo", "cor", "tex"].includes(k))).toBe(true);
  });

  it("leva a estratégia de corte do orçamento aprovado (SPEC-002 R14): a produção corta como foi orçado", async () => {
    const o = await ordemDe(ORG_A, "otimizada-v1");
    const b = (await app.inject({ method: "GET", url: `/v1/ordens/${o.ordemId}/base-producao`, headers: { authorization: await token(ORG_A, ["producao"]) } })).json();
    expect(b.projeto.settings.corte).toBe("otimizada-v1");
  });
});
