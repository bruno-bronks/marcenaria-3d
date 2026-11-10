// F3.2 — link público e aprovação pelo cliente (ADR-0018, UC-06) com Postgres real.
import { createHash } from "node:crypto";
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

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ORG_A = "398856000000000301", ORG_B = "398856000000000302";
let pool: pgLib.Pool;
let app: FastifyInstance;
let relogio = Date.UTC(2026, 10, 10, 12);
let token: (org: string, papeis?: string[]) => Promise<string>;

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  token = (org, papeis = ["dono"]) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": org,
    [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [org]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(`u-${org}`).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO });
  app = criarApp({
    config, verificacoes: [], agora: () => relogio,
    projetos: criarRepositorioProjetos(pool), catalogo: criarRepositorioCatalogo(pool),
    comercial: criarRepositorioComercial(pool), linkPublico: criarRepositorioLinkPublico(pool),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

let n = 0;
/** Projeto emitido (v1) e o link público dele. */
async function propostaEnviada(org = ORG_A) {
  let k = 0;
  const p = normalizarProjeto({ id: `lp-${++n}`, name: "Cozinha Silva", client: { name: "Maria", phone: "(11) 99999-0000", addr: "Rua A, 1" },
    settings: { margem: 42 }, modules: [criarModulo("balcao", { x: 0 }, () => `l${n}-${++k}`)] }, () => `l${n}-${++k}`);
  const auth = await token(org);
  const cp = await app.inject({ method: "POST", url: "/v1/projetos", headers: { authorization: auth }, payload: { projeto: p } });
  const o = (await app.inject({ method: "POST", url: "/v1/orcamentos", headers: { authorization: auth }, payload: { projetoId: p.id, rev: cp.json().rev } })).json();
  const l = await app.inject({ method: "POST", url: `/v1/orcamentos/${o.id}/link`, headers: { authorization: auth } });
  expect(l.statusCode).toBe(201);
  return { projetoId: p.id, rev: cp.json().rev as number, orcamento: o, token: l.json().token as string, auth };
}
const ver = (t: string) => app.inject({ method: "GET", url: `/v1/publico/propostas/${t}` });
const decidir = (t: string, decisao: string, extra: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: `/v1/publico/propostas/${t}/decisao`, headers: { "x-cliente-ip": "200.1.2.3" }, payload: { decisao, ...extra } });
const comEmpresa = async <T>(org: string, f: (c: pgLib.PoolClient) => Promise<T>) => {
  const c = await pool.connect();
  try { await c.query("BEGIN"); await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]); return await f(c); }
  finally { await c.query("ROLLBACK"); c.release(); }
};

describe("criar o link", () => {
  it("token de 256 bits; o banco guarda SÓ o hash; a versão passa a 'enviado'", async () => {
    const e = await propostaEnviada();
    expect(e.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const hashes = await comEmpresa(ORG_A, (c) => c.query<{ token_hash: string }>("SELECT token_hash FROM comercial.link_publico WHERE orcamento_id = $1", [e.orcamento.id]));
    expect(hashes.rows).toEqual([{ token_hash: createHash("sha256").update(e.token).digest("hex") }]);
    expect(JSON.stringify(hashes.rows)).not.toContain(e.token);
    const o = await app.inject({ method: "GET", url: `/v1/orcamentos/${e.orcamento.id}`, headers: { authorization: e.auth } });
    expect(o.json().status).toBe("enviado");
  });

  it("gerar outro link revoga o anterior (o antigo dá 404)", async () => {
    const e = await propostaEnviada();
    const novo = (await app.inject({ method: "POST", url: `/v1/orcamentos/${e.orcamento.id}/link`, headers: { authorization: e.auth } })).json().token;
    expect((await ver(e.token)).statusCode).toBe(404);
    expect((await ver(novo)).statusCode).toBe(200);
  });

  it("sem login: 401; produção: 403; outra empresa: 404", async () => {
    const e = await propostaEnviada();
    expect((await app.inject({ method: "POST", url: `/v1/orcamentos/${e.orcamento.id}/link` })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: `/v1/orcamentos/${e.orcamento.id}/link`, headers: { authorization: await token(ORG_A, ["producao"]) } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: `/v1/orcamentos/${e.orcamento.id}/link`, headers: { authorization: await token(ORG_B) } })).statusCode).toBe(404);
  });
});

describe("o cliente vê (sem login)", () => {
  it("visão mínima: nome, versão, valores por módulo e cena — sem custo, margem, telefone nem endereço", async () => {
    const e = await propostaEnviada();
    const r = await ver(e.token);
    expect(r.statusCode).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.json()).toMatchObject({ projeto: "Cozinha Silva", cliente: "Maria", versao: 1, status: "enviado" });
    const texto = r.body;
    for (const proibido of ["99999-0000", "Rua A", "\"margem\"", "\"custo\"", "\"precos\"", "\"impostos\"", "\"hash\""]) expect(texto).not.toContain(proibido);
  });

  it("token desconhecido (bem formado) dá o mesmo 404 do revogado; malformado é recusado", async () => {
    const desconhecido = await ver("A".repeat(43));
    expect(desconhecido.statusCode).toBe(404);
    expect(desconhecido.json()).toMatchObject({ codigo: "PROPOSTA_NAO_ENCONTRADA" });
    expect([400, 422]).toContain((await ver("curto")).statusCode);
  });
});

describe("decisão do cliente (UC-06)", () => {
  it("aprovar: status 'aprovado', evento do cliente com nome/IP e evento na outbox NA MESMA transação", async () => {
    const e = await propostaEnviada();
    const r = await decidir(e.token, "aprovar", { nome: "Maria Silva" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: "aprovado" });
    const o = await app.inject({ method: "GET", url: `/v1/orcamentos/${e.orcamento.id}`, headers: { authorization: e.auth } });
    expect(o.json().status).toBe("aprovado");
    expect(o.json().eventos.map((x: { tipo: string }) => x.tipo)).toEqual(["emitido", "enviado", "aprovado"]);
    const linhas = await comEmpresa(ORG_A, async (c) => ({
      ev: (await c.query("SELECT autor, detalhe FROM comercial.orcamento_evento WHERE orcamento_id = $1 AND tipo = 'aprovado'", [e.orcamento.id])).rows,
      ob: (await c.query("SELECT assunto, dados FROM public.outbox WHERE dados->>'orcamentoId' = $1", [e.orcamento.id])).rows,
    }));
    expect(linhas.ev).toEqual([{ autor: "cliente", detalhe: { nome: "Maria Silva", comentario: null, ip: "200.1.2.3" } }]);
    // payload exatamente no formato do contrato AsyncAPI (OrcamentoAprovado)
    expect(linhas.ob).toEqual([{ assunto: "esquadro.comercial.orcamento.aprovado.v1", dados: {
      orcamentoId: e.orcamento.id, projetoId: e.projetoId, projetoRev: e.rev, versao: 1, totalCentavos: e.orcamento.total, aprovadoEm: new Date(relogio).toISOString() } }]);
    expect((await ver(e.token)).json().status).toBe("aprovado");   // o link continua abrindo, agora só leitura
  });

  it("repetir a mesma decisão é idempotente; mudar de decisão é recusado", async () => {
    const e = await propostaEnviada();
    await decidir(e.token, "aprovar");
    expect((await decidir(e.token, "aprovar")).statusCode).toBe(200);
    const troca = await decidir(e.token, "ajuste", { comentario: "mudei de ideia" });
    expect(troca.statusCode).toBe(409);
    expect(troca.json()).toMatchObject({ codigo: "PROPOSTA_JA_DECIDIDA" });
  });

  it("5 cliques simultâneos em Aprovar: UM evento e UMA mensagem na outbox", async () => {
    const e = await propostaEnviada();
    const rs = await Promise.all(Array.from({ length: 5 }, () => decidir(e.token, "aprovar")));
    expect(rs.every((r) => r.statusCode === 200)).toBe(true);
    const contagem = await comEmpresa(ORG_A, async (c) => ({
      ev: Number((await c.query("SELECT count(*) FROM comercial.orcamento_evento WHERE orcamento_id = $1 AND tipo = 'aprovado'", [e.orcamento.id])).rows[0].count),
      ob: Number((await c.query("SELECT count(*) FROM public.outbox WHERE dados->>'orcamentoId' = $1", [e.orcamento.id])).rows[0].count),
    }));
    expect(contagem).toEqual({ ev: 1, ob: 1 });
  });

  it("pedir ajuste guarda o comentário e NÃO gera evento de aprovação na outbox", async () => {
    const e = await propostaEnviada();
    expect((await decidir(e.token, "ajuste", { comentario: "Trocar a cor das portas" })).json()).toEqual({ status: "ajuste_pedido" });
    const ob = await comEmpresa(ORG_A, (c) => c.query("SELECT 1 FROM public.outbox WHERE dados->>'orcamentoId' = $1", [e.orcamento.id]));
    expect(ob.rowCount).toBe(0);
  });

  it("versão substituída ou expirada: abre com o aviso, mas não aceita decisão (409)", async () => {
    const e = await propostaEnviada();
    await app.inject({ method: "POST", url: "/v1/orcamentos", headers: { authorization: e.auth }, payload: { projetoId: e.projetoId, rev: e.rev } });   // v2
    expect((await ver(e.token)).json().status).toBe("substituido");
    expect((await decidir(e.token, "aprovar")).json()).toMatchObject({ codigo: "PROPOSTA_INDISPONIVEL" });

    const f = await propostaEnviada();
    const antes = relogio;
    relogio = (await ver(f.token)).json().validoAteMs + 1000;
    try {
      expect((await ver(f.token)).json().status).toBe("expirado");
      expect((await decidir(f.token, "aprovar")).statusCode).toBe(409);
    } finally { relogio = antes; }
  });

  it("depois de aprovado, não dá para gerar novo link daquela versão", async () => {
    const e = await propostaEnviada();
    await decidir(e.token, "aprovar");
    const r = await app.inject({ method: "POST", url: `/v1/orcamentos/${e.orcamento.id}/link`, headers: { authorization: e.auth } });
    expect(r.statusCode).toBe(409);
  });
});

describe("garantias do banco", () => {
  it("o resolvedor devolve só (tenant, orçamento); a aplicação não altera o hash do token (só pode revogar)", async () => {
    const e = await propostaEnviada();
    const r = await pool.query("SELECT * FROM comercial.resolver_link($1)", [createHash("sha256").update(e.token).digest("hex")]);
    expect(Object.keys(r.rows[0]).sort()).toEqual(["orcamento_id", "tenant_id"]);
    await expect(comEmpresa(ORG_A, (c) => c.query("UPDATE comercial.link_publico SET token_hash = repeat('0', 64)"))).rejects.toThrow(/permission denied/);
  });

  it("sem empresa definida, a aplicação não lê a tabela de links diretamente (só pelo resolvedor)", async () => {
    await expect(pool.query("SELECT count(*) FROM comercial.link_publico")).rejects.toThrow(/app.tenant_id/);
  });
});
