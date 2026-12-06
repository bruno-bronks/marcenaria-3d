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
import { criarRepositorioCompatibilidade } from "../src/modulos/catalogo/compatibilidade";
import { criarRepositorioComercial } from "../src/modulos/comercial/repositorio";
import { criarRepositorioLinkPublico } from "../src/modulos/comercial/link-publico";
import { criarRepositorioProducao } from "../src/modulos/producao/repositorio";
import { processarOutbox } from "../src/modulos/producao/consumidor-outbox";
import { tratadoresOutbox } from "../src/modulos/producao/tratadores";
import { criarRepositorioEmpresa } from "../src/modulos/empresa/repositorio";
import { criarRepositorioAssinatura } from "../src/modulos/assinatura/repositorio";
import { criarServicoAssinatura } from "../src/modulos/assinatura/servico";
import { criarInfinitePay } from "../src/modulos/assinatura/infinitepay";
import { criarServicoCreditosIa } from "../src/modulos/assinatura/creditos-ia";
import { criarRepositorioConhecimento } from "../src/modulos/conhecimento/repositorio";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ORG_A = "398856000000000501", ORG_B = "398856000000000502";
const PAPEIS = ["dono", "projetista", "producao"];
const PLANILHA = "Código;Descrição;Marca;Tipo;Espessura;Preço\nISO-MDF;MDF Isolado;Arauco;MDF;18;1.289,90\n";

let pool: pgLib.Pool;
let app: FastifyInstance;
let token: (org: string) => Promise<string>;
const rotas = new Set<string>();
/** Recursos da empresa A que a B tenta alcançar. */
const A = { projeto: "", rev: 0, orcamento: "", tokenPublico: "", ordem: "", logoHash: "", cobranca: "", execucaoIa: "5f0c4a8e-2b7d-4c1e-9a3f-6d8e1b2c3a4f", documento: "", aresta: "" };
/** InfinitePay simulada: cria links e NUNCA confirma pagamento (nenhum caso aqui pode creditar nada). */
const checks: unknown[] = [];
const fetchIp = (async (url: string, init?: RequestInit) => {
  const c = JSON.parse(String(init?.body));
  if (url.endsWith("/links")) return Response.json({ url: `https://checkout.infinitepay.io/x/${c.order_nsu}` });
  checks.push(c);
  return Response.json({ success: false, paid: false });
}) as unknown as typeof fetch;

/** PNG mínimo (só o cabeçalho que o servidor lê). */
const png = (w: number, h: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
  0, 0, w >> 8, w & 255, 0, 0, h >> 8, h & 255, 8, 6, 0, 0, 0, 0, 0, 0, 0]);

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
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO, COBRANCA_HABILITADA: "true", INFINITEPAY_HANDLE: "esquadro", APP_URL: "https://app.exemplo.com" });
  const producao = criarRepositorioProducao(pool);
  app = criarApp({
    config, verificacoes: [],
    projetos: criarRepositorioProjetos(pool), catalogo: criarRepositorioCatalogo(pool), compatibilidade: criarRepositorioCompatibilidade(pool),
    comercial: criarRepositorioComercial(pool), linkPublico: criarRepositorioLinkPublico(pool), producao, empresa: criarRepositorioEmpresa(pool),
    assinatura: criarServicoAssinatura({ repo: criarRepositorioAssinatura(pool), config: config.assinatura, infinitepay: criarInfinitePay({ handle: "esquadro", fetch: fetchIp }) }),
    creditosIa: criarServicoCreditosIa({ pool, config: config.assinatura }), conhecimento: criarRepositorioConhecimento(pool),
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
  // Perfil, padrão comercial e logo da A.
  expect((await app.inject({ method: "PUT", url: "/v1/empresa", headers: { authorization: auth }, payload: { nome: "Empresa da A", documento: "11222333000181" } })).statusCode).toBe(200);
  expect((await app.inject({ method: "PUT", url: "/v1/empresa/config-comercial", headers: { authorization: auth }, payload: { margem: 33 } })).statusCode).toBe(200);
  const lg = await app.inject({ method: "PUT", url: "/v1/empresa/logo", headers: { authorization: auth, "content-type": "image/png" }, payload: png(40, 20) });
  expect(lg.statusCode).toBe(200);
  A.logoHash = lg.json().logo.hash;
  // Cobrança (link) da A.
  const cob = await app.inject({ method: "POST", url: "/v1/assinatura/cobrancas", headers: { authorization: auth }, payload: { plano: "prata", ciclo: "mensal" } });
  expect(cob.statusCode).toBe(201);
  A.cobranca = cob.json().id;
  // Um débito de IA da A (SPEC-006 R6).
  expect((await app.inject({ method: "POST", url: "/interno/creditos-ia/consumos", headers: { authorization: auth }, payload: { execucaoId: A.execucaoIa, tipo: "geracao" } })).statusCode).toBe(201);
  // Uma ficha técnica da A na base de conhecimento (SPEC-006 R21).
  const doc = await app.inject({ method: "POST", url: "/v1/conhecimento/documentos", headers: { authorization: auth },
    payload: { titulo: "Ficha da A", nomeArquivo: "a.pdf", paginas: [{ numero: 1, texto: "Isocorrediça exclusiva da empresa A." }] } });
  expect(doc.statusCode).toBe(201);
  A.documento = doc.json().id;
  // Uma aresta do mapa de compatibilidade da A, com o item próprio dela (SPEC-006 R8; Z41).
  const ar = await app.inject({ method: "POST", url: "/v1/catalogo/compatibilidade", headers: { authorization: auth },
    payload: { tipo: "substitui", de: "ISO-MDF", para: "DTX-BRD", nota: "Nota exclusiva da empresa A" } });
  expect(ar.statusCode, ar.body).toBe(201);
  A.aresta = ar.json().id;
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
const empresaDaA = async () => (await pedir(await token(ORG_A), "GET", "/v1/empresa")).json();
const logoDaAIntacta = async () => {
  const r = await pedir(await token(ORG_A), "GET", "/v1/empresa/logo");
  expect(r.statusCode).toBe(200);
  expect(r.headers.etag).toBe(`"${A.logoHash}"`);
};
const semDadosDaEmpresaA = (corpo: string) => {
  expect(corpo).not.toContain("Empresa da A");
  expect(corpo).not.toContain("11222333000181");
  expect(corpo).not.toContain(A.logoHash);
};
const creditosUsadosDaA = async () => (await pedir(await token(ORG_A), "GET", "/v1/creditos-ia")).json().usados;
const documentosDaA = async () => ((await pedir(await token(ORG_A), "GET", "/v1/conhecimento/documentos")).json().documentos as { id: string }[]).map((d) => d.id);
const arestasDaA = async () => ((await pedir(await token(ORG_A), "GET", "/v1/catalogo/compatibilidade")).json().arestas as { id: string }[]).map((a) => a.id);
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
  ["POST /v1/projetos/:id/arquivar", async (b) => {
    naoEncontrado(await pedir(b, "POST", `/v1/projetos/${A.projeto}/arquivar`));
    expect(JSON.stringify((await pedir(await token(ORG_A), "GET", "/v1/projetos")).json())).toContain(A.projeto);   // continua ativo na A
  }],
  ["POST /v1/projetos/:id/desarquivar", async (b) => naoEncontrado(await pedir(b, "POST", `/v1/projetos/${A.projeto}/desarquivar`))],
  // Assinatura (R9d): a empresa vem do token; a B vê só a própria assinatura e a própria contagem de projetos do mês.
  ["GET /v1/assinatura", async (b) => {
    const daB = (await pedir(b, "GET", "/v1/assinatura")).json();
    const daA = (await pedir(await token(ORG_A), "GET", "/v1/assinatura")).json();
    expect(daA.uso.projetosNoMes).toBeGreaterThanOrEqual(1);
    expect(daB.uso.projetosNoMes).toBe(0);
  }],
  ["POST /v1/assinatura/cobrancas", async (b) => {   // a cobrança nasce SEMPRE na empresa do token
    const r = await pedir(b, "POST", "/v1/assinatura/cobrancas", { plano: "prata", ciclo: "mensal" });
    expect(r.statusCode).toBe(201);
    expect(r.json().id).not.toBe(A.cobranca);
    expect((await pedir(await token(ORG_A), "GET", "/v1/assinatura")).json().cobrancaPendente.id).toBe(A.cobranca);
  }],
  ["POST /v1/assinatura/cobrancas/:cobrancaId/confirmar", async (b) => {
    const r = await pedir(b, "POST", `/v1/assinatura/cobrancas/${A.cobranca}/confirmar`, { slug: "s", transactionNsu: "t" });
    expect(r.statusCode).toBe(404);
    expect(checks).toHaveLength(0);   // nem chegou a consultar a InfinitePay
  }],
  // Webhook público: escopo = o order_nsu; a InfinitePay (aqui, sempre "não pago") decide, e nada vaza na resposta.
  ["POST /v1/cobrancas/webhook", async (b) => {
    const r = await pedir(b, "POST", "/v1/cobrancas/webhook", { order_nsu: A.cobranca, invoice_slug: "s", transaction_nsu: "t" });
    expect(r.json()).toEqual({ ok: true });
    expect((await pedir(await token(ORG_A), "GET", "/v1/assinatura")).json().planoPago).toBeNull();
  }],
  // Créditos de IA (SPEC-006 R6, R17): a empresa vem do token; o débito e o estorno da B nunca tocam a A.
  ["GET /v1/creditos-ia", async (b) => {
    expect((await pedir(b, "GET", "/v1/creditos-ia")).json().usados).toBe(0);
    expect(await creditosUsadosDaA()).toBe(1);
  }],
  ["DELETE /interno/creditos-ia/consumos/:execucaoId", async (b) => {   // estornar o débito da A: 204 sem efeito
    expect((await pedir(b, "DELETE", `/interno/creditos-ia/consumos/${A.execucaoIa}`)).statusCode).toBe(204);
    expect(await creditosUsadosDaA()).toBe(1);
  }],
  ["POST /interno/creditos-ia/consumos", async (b) => {   // o mesmo execucaoId na B é outra execução, da B
    expect((await pedir(b, "POST", "/interno/creditos-ia/consumos", { execucaoId: A.execucaoIa, tipo: "geracao" })).statusCode).toBe(201);
    expect(await creditosUsadosDaA()).toBe(1);
    expect((await pedir(b, "GET", "/v1/creditos-ia")).json().usados).toBe(1);
  }],
  // Base de conhecimento (SPEC-006 R9, R21; Z40): documentos e busca sob RLS; os globais não pertencem a ninguém.
  ["GET /v1/conhecimento/documentos", async (b) => { expect((await pedir(b, "GET", "/v1/conhecimento/documentos")).body).not.toContain(A.documento); }],
  ["POST /interno/conhecimento/buscar", async (b) => {
    const r = await pedir(b, "POST", "/interno/conhecimento/buscar", { pergunta: "isocorrediça exclusiva" });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain(A.documento);
    expect(r.body).not.toContain("Isocorrediça");
    expect(JSON.stringify((await pedir(await token(ORG_A), "POST", "/interno/conhecimento/buscar", { pergunta: "isocorrediça exclusiva" })).json())).toContain(A.documento);
  }],
  // Busca de catálogo para o servidor MCP (SPEC-006 R25; Z42): item e arestas da A nunca aparecem para a B.
  ["POST /interno/catalogo/buscar", async (b) => {
    const r = await pedir(b, "POST", "/interno/catalogo/buscar", { termo: "MDF Isolado ISO-MDF" });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain("ISO-MDF");
    expect(r.body).not.toContain("Nota exclusiva");
    const daA = (await pedir(await token(ORG_A), "POST", "/interno/catalogo/buscar", { termo: "MDF Isolado ISO-MDF" })).json().itens as { ref: string; compatibilidade: { substitutos: { ref: string }[] } }[];
    expect(daA.find((i) => i.ref === "ISO-MDF")?.compatibilidade.substitutos.map((s) => s.ref)).toEqual(["DTX-BRD"]);
  }],
  ["DELETE /v1/conhecimento/documentos/:documentoId", async (b) => {
    naoEncontrado(await pedir(b, "DELETE", `/v1/conhecimento/documentos/${A.documento}`));
    expect(await documentosDaA()).toEqual([A.documento]);
  }],
  ["POST /v1/conhecimento/documentos", async (b) => {   // o documento nasce SEMPRE na empresa do token
    const r = await pedir(b, "POST", "/v1/conhecimento/documentos", { titulo: "Ficha da B", nomeArquivo: "b.pdf", paginas: [{ numero: 1, texto: "Texto da B." }] });
    expect(r.statusCode).toBe(201);
    expect(await documentosDaA()).toEqual([A.documento]);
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
  ["PUT /v1/catalogo/itens/:ref", async (b) => {   // item avulso (SPEC-004 R11): a MESMA referência na B é item novo, da B
    const r = await pedir(b, "PUT", "/v1/catalogo/itens/ISO-MDF", { ref: "ISO-MDF", fab: "Arauco", nome: "MDF Isolado", tipo: "chapa",
      cor: "#B9BDB8", tex: "liso", precos: { 18: 999 }, source: "ia-nao-verificado", tenant_id: tenantDaOrganizacao(ORG_A) });
    expect(r.statusCode, r.body).toBe(201);
    expect(await precoDaA()).toEqual({ 18: 128990 });
  }],
  // Mapa de compatibilidade (Z41 RLS): a B não lê nem apaga a aresta da A, e não usa o item da A antes de ter o seu.
  ["GET /v1/catalogo/compatibilidade", async (b) => {
    const r = await pedir(b, "GET", "/v1/catalogo/compatibilidade");
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain(A.aresta);
    expect(r.body).not.toContain("Nota exclusiva da empresa A");
  }],
  ["DELETE /v1/catalogo/compatibilidade/:arestaId", async (b) => {
    naoEncontrado(await pedir(b, "DELETE", `/v1/catalogo/compatibilidade/${A.aresta}`));
    expect(await arestasDaA()).toEqual([A.aresta]);
  }],
  ["POST /v1/catalogo/importacoes", async (b) => {   // a B importa a MESMA referência: vira item dela, o da A não muda
    const r = await pedir(b, "POST", "/v1/catalogo/importacoes", { conteudo: PLANILHA.replace("1.289,90", "9,99"), confirmar: true });
    expect(r.statusCode).toBe(200);
    expect(await precoDaA()).toEqual({ 18: 128990 });
  }],
  ["POST /v1/catalogo/compatibilidade", async (b) => {   // depois da importação da B: a aresta nasce SEMPRE na empresa do token
    const r = await pedir(b, "POST", "/v1/catalogo/compatibilidade", { tipo: "substitui", de: "ISO-MDF", para: "DTX-BRD" });
    expect(r.statusCode, r.body).toBe(201);   // não é duplicata: a chave é por empresa
    expect(r.json().id).not.toBe(A.aresta);
    expect(await arestasDaA()).toEqual([A.aresta]);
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
    const v = (await pedir(b, "GET", `/v1/publico/propostas/${A.tokenPublico}`)).json();
    expect(v.projeto).toBe("Projeto da A");   // só quem tem o link vê
    expect(v.empresa.nome).toBe("Empresa da A");   // e a empresa é a dona do orçamento, nunca a de quem pede
  }],
  ["POST /v1/publico/propostas/:token/decisao", async (b) => naoEncontrado(await pedir(b, "POST", `/v1/publico/propostas/${"y".repeat(43)}/decisao`, { decisao: "aprovar" }))],

  ["GET /v1/ordens", async (b) => { expect((await pedir(b, "GET", "/v1/ordens")).body).not.toContain(A.ordem); }],
  ["GET /v1/ordens/:id", async (b) => naoEncontrado(await pedir(b, "GET", `/v1/ordens/${A.ordem}`))],
  ["GET /v1/ordens/:id/base-producao", async (b) => naoEncontrado(await pedir(b, "GET", `/v1/ordens/${A.ordem}/base-producao`))],
  ["POST /v1/ordens/:id/status", async (b) => {
    naoEncontrado(await pedir(b, "POST", `/v1/ordens/${A.ordem}/status`, { status: "cancelada" }));
    expect((await pedir(await token(ORG_A), "GET", `/v1/ordens/${A.ordem}`)).json().status).toBe("a_fazer");
  }],

  // Perfil da empresa (SPEC-007 R24–R26): a empresa vem só do token; a B lê e altera apenas o próprio perfil.
  ["GET /v1/empresa", async (b) => {
    const r = await pedir(b, "GET", "/v1/empresa");
    expect(r.statusCode).toBe(200);
    semDadosDaEmpresaA(r.body);
    expect(r.json().configComercial.margem).not.toBe(33);
  }],
  ["GET /v1/empresa/logo", async (b) => {
    const r = await pedir(b, "GET", "/v1/empresa/logo");
    expect(r.statusCode).toBe(404);   // a B não tem logo; a da A não aparece
    expect(r.headers.etag).toBeUndefined();
  }],
  ["PUT /v1/empresa", async (b) => {
    const r = await pedir(b, "PUT", "/v1/empresa", { nome: "Empresa da B", tenant_id: tenantDaOrganizacao(ORG_A) });
    expect(r.statusCode).toBe(200);
    expect(r.json().perfil.nome).toBe("Empresa da B");
    expect((await empresaDaA()).perfil).toMatchObject({ nome: "Empresa da A", documento: "11222333000181" });
  }],
  ["PUT /v1/empresa/config-comercial", async (b) => {
    expect((await pedir(b, "PUT", "/v1/empresa/config-comercial", { margem: 99 })).statusCode).toBe(200);
    expect((await empresaDaA()).configComercial.margem).toBe(33);
  }],
  ["PUT /v1/empresa/logo", async (b) => {
    const r = await app.inject({ method: "PUT", url: "/v1/empresa/logo", headers: { authorization: b, "content-type": "image/png" }, payload: png(80, 80) });
    expect(r.statusCode).toBe(200);
    expect(r.json().logo.hash).not.toBe(A.logoHash);
    await logoDaAIntacta();
  }],
  // Logo pública: só pelo token; com o link da A sai a logo da A, mesmo que quem peça seja a B (que agora tem logo própria).
  ["GET /v1/publico/propostas/:token/logo", async (b) => {
    naoEncontrado(await pedir(b, "GET", `/v1/publico/propostas/${"w".repeat(43)}/logo`));
    const r = await pedir(b, "GET", `/v1/publico/propostas/${A.tokenPublico}/logo`);
    expect(r.statusCode).toBe(200);
    expect(r.headers.etag).toBe(`"${A.logoHash}"`);
  }],
  ["DELETE /v1/empresa/logo", async (b) => {
    expect((await pedir(b, "DELETE", "/v1/empresa/logo")).statusCode).toBe(204);
    await logoDaAIntacta();
    expect((await empresaDaA()).logo.hash).toBe(A.logoHash);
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
