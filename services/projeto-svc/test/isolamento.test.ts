// SPEC-007 R7 / Z22 — isolamento entre empresas em TODAS as rotas registradas, com Postgres real.
// Cada rota do servidor precisa de um caso aqui: rota nova sem caso quebra o CI (T-SPEC-007-12).
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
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
import { criarRepositorioProducao } from "../src/modulos/producao/repositorio";
import { processarOutbox } from "../src/modulos/producao/consumidor-outbox";
import { tratadoresOutbox } from "../src/modulos/producao/tratadores";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ORG_A = "398856000000000501", ORG_B = "398856000000000502";
const PAPEIS = ["dono", "projetista", "producao"];
const PLANILHA = "Código;Descrição;Marca;Tipo;Espessura;Preço\nISO-MDF;MDF Isolado;Arauco;MDF;18;1.289,90\n";

let pool: pgLib.Pool;
let app: FastifyInstance;
let token: (org: string) => Promise<string>;
const rotas = new Set<string>();
/** Recursos da empresa A que a B tenta alcançar. */
const A = { projeto: "", rev: 0, orcamento: "", tokenPublico: "", ordem: "" };

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  token = (org) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": org,
    [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(PAPEIS.map((p) => [p, { [org]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(`u-${org}`).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO });
  const producao = criarRepositorioProducao(pool);
  app = criarApp({
    config, verificacoes: [],
    projetos: criarRepositorioProjetos(pool), catalogo: criarRepositorioCatalogo(pool),
    comercial: criarRepositorioComercial(pool), linkPublico: criarRepositorioLinkPublico(pool), producao,
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
    aoRegistrarRota: (m, url) => rotas.add(`${m} ${url}`),
  });
  await app.ready();

  // Empresa A: projeto, catálogo próprio, versão emitida, link, aprovação e ordem de produção.
  const auth = await token(ORG_A);
  let k = 0;
  const p = normalizarProjeto({ id: "iso-a", name: "Projeto da A", client: { name: "Cliente A", phone: "", addr: "" },
    modules: [criarModulo("balcao", { x: 0 }, () => `iso-${++k}`)] }, () => `iso-${++k}`);
  const cp = await app.inject({ method: "POST", url: "/v1/projetos", headers: { authorization: auth }, payload: { projeto: p } });
  expect(cp.statusCode).toBe(201);
  A.projeto = p.id; A.rev = cp.json().rev;
  expect((await app.inject({ method: "POST", url: "/v1/catalogo/importacoes", headers: { authorization: auth }, payload: { conteudo: PLANILHA, confirmar: true } })).statusCode).toBe(200);
  const o = await app.inject({ method: "POST", url: "/v1/orcamentos", headers: { authorization: auth }, payload: { projetoId: A.projeto, rev: A.rev } });
  expect(o.statusCode).toBe(201);
  A.orcamento = o.json().id;
  A.tokenPublico = (await app.inject({ method: "POST", url: `/v1/orcamentos/${A.orcamento}/link`, headers: { authorization: auth } })).json().token;
  expect((await app.inject({ method: "POST", url: `/v1/publico/propostas/${A.tokenPublico}/decisao`, payload: { decisao: "aprovar" } })).statusCode).toBe(200);
  await processarOutbox(pool, tratadoresOutbox(producao), { info: () => {}, warn: () => {}, error: () => {} });
  const lista = (await app.inject({ method: "GET", url: "/v1/ordens", headers: { authorization: auth } })).json().itens as { id: string; projetoId: string }[];
  A.ordem = lista.find((x) => x.projetoId === A.projeto)!.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

type Caso = (b: string) => Promise<void>;
const pedir = (b: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { authorization: b, ...headers }, ...(payload ? { payload } : {}) });
const naoEncontrado = (r: LightMyRequestResponse) => {
  expect(r.statusCode, r.body).toBe(404);
  expect(r.body).not.toContain("Projeto da A");
};
const projetoDaAIntacto = async () => {
  const r = await pedir(await token(ORG_A), "GET", `/v1/projetos/${A.projeto}`);
  expect(r.json()).toMatchObject({ rev: A.rev, projeto: { name: "Projeto da A" } });
};
const precoDaA = async () =>
  ((await pedir(await token(ORG_A), "GET", "/v1/catalogo/itens")).json().itens as { ref: string; precos?: Record<string, number> }[])
    .find((i) => i.ref === "ISO-MDF")?.precos;

/**
 * Um caso por rota, em ordem (os que escrevem com a B ficam depois dos que leem).
 * Rotas sem dados de empresa justificam o porquê no próprio caso.
 */
const CASOS: [rota: string, caso: Caso][] = [
  ["GET /healthz", async () => { expect((await app.inject({ method: "GET", url: "/healthz" })).json()).toEqual({ status: "ok" }); }],   // sem dados de empresa
  ["GET /readyz", async () => { expect((await app.inject({ method: "GET", url: "/readyz" })).json()).toEqual({ status: "pronto" }); }], // sem dados de empresa
  ["GET /v1/info", async () => { expect(Object.keys((await app.inject({ method: "GET", url: "/v1/info" })).json()).sort()).toEqual(["coreVersion", "servico", "versao"]); }],

  ["GET /v1/projetos", async (b) => { expect(JSON.stringify((await pedir(b, "GET", "/v1/projetos")).json())).not.toContain(A.projeto); }],
  ["GET /v1/projetos/:id", async (b) => naoEncontrado(await pedir(b, "GET", `/v1/projetos/${A.projeto}`))],
  ["GET /v1/projetos/:id/revisoes", async (b) => naoEncontrado(await pedir(b, "GET", `/v1/projetos/${A.projeto}/revisoes`))],
  ["PUT /v1/projetos/:id", async (b) => {
    naoEncontrado(await pedir(b, "PUT", `/v1/projetos/${A.projeto}`, { projeto: { id: A.projeto, name: "Invadido", modules: [] } }, { "if-match": `"${A.rev}"` }));
    await projetoDaAIntacto();
  }],
  ["POST /v1/projetos/:id/operacoes", async (b) => {
    naoEncontrado(await pedir(b, "POST", `/v1/projetos/${A.projeto}/operacoes`, { dispositivoId: "invasor", operacoes: [{ seq: 1, comando: { t: "projeto.renomear", nome: "Invadido" } }] }));
    await projetoDaAIntacto();
  }],

  ["GET /v1/catalogo/itens", async (b) => { expect(JSON.stringify((await pedir(b, "GET", "/v1/catalogo/itens")).json())).not.toContain("ISO-MDF"); }],
  ["DELETE /v1/catalogo/itens/:ref", async (b) => {
    naoEncontrado(await pedir(b, "DELETE", "/v1/catalogo/itens/ISO-MDF"));
    expect(await precoDaA()).toEqual({ 18: 128990 });
  }],
  ["POST /v1/catalogo/importacoes", async (b) => {   // a B importa a MESMA referência: vira item dela, o da A não muda
    const r = await pedir(b, "POST", "/v1/catalogo/importacoes", { conteudo: PLANILHA.replace("1.289,90", "9,99"), confirmar: true });
    expect(r.statusCode).toBe(200);
    expect(await precoDaA()).toEqual({ 18: 128990 });
  }],

  ["POST /v1/orcamentos", async (b) => naoEncontrado(await pedir(b, "POST", "/v1/orcamentos", { projetoId: A.projeto, rev: A.rev }))],
  ["GET /v1/projetos/:id/orcamentos", async (b) => {
    const r = await pedir(b, "GET", `/v1/projetos/${A.projeto}/orcamentos`);
    expect(r.body).not.toContain(A.orcamento);
    expect([200, 404]).toContain(r.statusCode);
  }],
  ["GET /v1/orcamentos/:id", async (b) => naoEncontrado(await pedir(b, "GET", `/v1/orcamentos/${A.orcamento}`))],
  ["POST /v1/orcamentos/:id/link", async (b) => naoEncontrado(await pedir(b, "POST", `/v1/orcamentos/${A.orcamento}/link`))],
  // Rotas públicas: sem login, escopo = o token do link (ADR-0018). A credencial da B não amplia nada; token desconhecido → 404.
  ["GET /v1/publico/propostas/:token", async (b) => {
    naoEncontrado(await pedir(b, "GET", `/v1/publico/propostas/${"x".repeat(43)}`));
    expect((await pedir(b, "GET", `/v1/publico/propostas/${A.tokenPublico}`)).json().projeto).toBe("Projeto da A");   // só quem tem o link vê
  }],
  ["POST /v1/publico/propostas/:token/decisao", async (b) => naoEncontrado(await pedir(b, "POST", `/v1/publico/propostas/${"y".repeat(43)}/decisao`, { decisao: "aprovar" }))],

  ["GET /v1/ordens", async (b) => { expect((await pedir(b, "GET", "/v1/ordens")).body).not.toContain(A.ordem); }],
  ["GET /v1/ordens/:id", async (b) => naoEncontrado(await pedir(b, "GET", `/v1/ordens/${A.ordem}`))],
  ["GET /v1/ordens/:id/base-producao", async (b) => naoEncontrado(await pedir(b, "GET", `/v1/ordens/${A.ordem}/base-producao`))],
  ["POST /v1/ordens/:id/status", async (b) => {
    naoEncontrado(await pedir(b, "POST", `/v1/ordens/${A.ordem}/status`, { status: "cancelada" }));
    expect((await pedir(await token(ORG_A), "GET", `/v1/ordens/${A.ordem}`)).json().status).toBe("a_fazer");
  }],

  ["POST /v1/projetos", async (b) => {   // por último: a B cria um projeto com o MESMO id; é outro registro, o da A não muda
    const r = await pedir(b, "POST", "/v1/projetos", { projeto: { id: A.projeto, name: "Mesmo id, outra empresa", modules: [] } });
    expect([201, 409]).toContain(r.statusCode);
    await projetoDaAIntacto();
  }],
];

describe("isolamento entre empresas (SPEC-007 R7)", () => {
  it("toda rota registrada tem um caso, e todo caso corresponde a uma rota", () => {
    const comCaso = new Set(CASOS.map(([r]) => r));
    expect([...rotas].filter((r) => !comCaso.has(r)).sort(), "rotas sem caso de isolamento").toEqual([]);
    expect([...comCaso].filter((r) => !rotas.has(r)).sort(), "casos de rotas que não existem mais").toEqual([]);
  });

  it.each(CASOS)("%s: a empresa B não alcança os dados da A", async (_rota, caso) => {
    await caso(await token(ORG_B));
  });

  it("no banco: com o tenant da B, nenhuma linha da A em nenhuma tabela de negócio", async () => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(ORG_B)]);
      const tabelas = (await c.query<{ t: string }>(
        `SELECT format('%I.%I', table_schema, table_name) AS t FROM information_schema.columns
         WHERE column_name = 'tenant_id' AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`)).rows.map((r) => r.t);
      expect(tabelas.length).toBeGreaterThanOrEqual(8);
      for (const t of tabelas) {
        const r = await c.query(`SELECT count(*)::int AS n FROM ${t} WHERE tenant_id = $1`, [tenantDaOrganizacao(ORG_A)]).catch((e: Error) => ({ rows: [{ n: `sem acesso (${e.message})` }] }));
        expect([0, expect.stringMatching(/^sem acesso/)], t).toContainEqual(r.rows[0]!.n);
      }
    } finally { await c.query("ROLLBACK"); c.release(); }
  });
});
