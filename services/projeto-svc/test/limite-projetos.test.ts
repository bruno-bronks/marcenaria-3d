// Z48 — projetos novos no mês (SPEC-007 R9, R9c v1.5; ADR-0031 §3) com Postgres real: a vaga zera às 00:00 do dia 1
// em Brasília (03:00Z); arquivar não devolve; desarquivar não gasta; criações simultâneas não passam do limite.
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import fc from "fast-check";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import pgLib from "pg";
import { DIA_MS, PLANOS_PADRAO, criarModulo, normalizarProjeto } from "@esquadro/core";
import { autenticadorOidc, tenantDaOrganizacao } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioProjetos } from "../src/adapters/out/db/repositorio-projetos";
import { criarRepositorioAssinatura } from "../src/modulos/assinatura/repositorio";
import { criarServicoAssinatura } from "../src/modulos/assinatura/servico";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ORG_CORTESIA = "398856000006699999";
const VIRADA = Date.UTC(2026, 11, 1, 3);   // 01/12/2026 00:00 em Brasília
let pool: pgLib.Pool;
let app: FastifyInstance;
let semLimite: FastifyInstance;
let token: (org: string, papeis?: string[]) => Promise<string>;
let relogio = VIRADA - 2 * DIA_MS;
let seq = 0;
const novaOrg = () => `3988560000066${String(++seq).padStart(5, "0")}`;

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
  const montar = (planos?: string) => {
    const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO, ASSINATURA_CORTESIA: ORG_CORTESIA, ...(planos ? { PLANOS: planos } : {}) });
    return criarApp({
      config, verificacoes: [],
      projetos: criarRepositorioProjetos(pool),
      assinatura: criarServicoAssinatura({ repo: criarRepositorioAssinatura(pool), config: config.assinatura, agora: () => relogio }),
      autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
    });
  };
  app = montar();
  semLimite = montar(JSON.stringify(PLANOS_PADRAO.map((p) => ({ ...p, projetosNoMes: null }))));
});
afterAll(async () => { await app.close(); await semLimite.close(); await pool.end(); });

let k = 0;
const projeto = (id: string) => normalizarProjeto({ id, name: `Projeto ${id}`, modules: [criarModulo("balcao", { x: 0 }, () => `m-${++k}`)] }, () => `m-${++k}`);
const pedir = async (org: string, method: "GET" | "POST", url: string, payload?: object, a = app) =>
  a.inject({ method, url, headers: { authorization: await token(org) }, ...(payload ? { payload } : {}) });
const criar = (org: string, id: string, a = app) => pedir(org, "POST", "/v1/projetos", { projeto: projeto(id) }, a);
const assinatura = async (org: string) => (await pedir(org, "GET", "/v1/assinatura")).json();
const noRelogio = async <T>(t: number, f: () => Promise<T>): Promise<T> => { const antes = relogio; relogio = t; try { return await f(); } finally { relogio = antes; } };

async function pagar(org: string, plano: string, fimPago: number) {
  const su = new pgLib.Client({ connectionString: inject("urlSu") });
  await su.connect();
  try { await su.query("UPDATE assinatura.assinatura SET plano_pago = $2, fim_pago = $3 WHERE tenant_id = $1", [tenantDaOrganizacao(org), plano, new Date(fimPago)]); }
  finally { await su.end(); }
}

describe("limite de projetos novos no mês (R9c, Z48)", () => {
  it("Bronze: o 4º projeto do mês → 402 com limite, uso, plano e a mensagem; nada criado", async () => {
    const org = novaOrg();
    for (const id of ["a1", "a2", "a3"]) expect((await criar(org, `${org}-${id}`)).statusCode).toBe(201);
    const r = await criar(org, `${org}-a4`);
    expect(r.statusCode).toBe(402);
    expect(r.json()).toMatchObject({
      codigo: "PLANO_LIMITE_PROJETOS", limite: 3, emUso: 3, plano: "bronze",
      title: "O plano atual não permite mais projetos novos neste mês",
      detail: "Você já criou os 3 projetos do mês no plano Bronze. A contagem zera em 01/12/2026. Arquivar não libera vaga; para criar mais agora, mude de plano.",
    });
    expect((await pedir(org, "GET", `/v1/projetos/${org}-a4`)).statusCode).toBe(404);
    expect((await assinatura(org)).uso.projetosNoMes).toBe(3);
  });

  it("arquivar não devolve a vaga; desarquivar não gasta vaga", async () => {
    const org = novaOrg();
    for (const id of ["b1", "b2", "b3"]) await criar(org, `${org}-${id}`);
    expect((await pedir(org, "POST", `/v1/projetos/${org}-b1/arquivar`)).statusCode).toBe(204);
    expect((await criar(org, `${org}-b4`)).statusCode).toBe(402);
    expect((await assinatura(org)).uso.projetosNoMes).toBe(3);
    expect((await pedir(org, "POST", `/v1/projetos/${org}-b1/desarquivar`)).statusCode).toBe(204);
    expect((await assinatura(org)).uso.projetosNoMes).toBe(3);
    // No mês seguinte, desarquivar continua livre e a vaga é nova.
    await noRelogio(VIRADA + 1, async () => {
      expect((await pedir(org, "POST", `/v1/projetos/${org}-b2/arquivar`)).statusCode).toBe(204);
      expect((await pedir(org, "POST", `/v1/projetos/${org}-b2/desarquivar`)).statusCode).toBe(204);
      expect((await assinatura(org)).uso.projetosNoMes).toBe(0);
    });
  });

  it("virada do mês em Brasília: 23:59:59,999 do dia 30 ainda é novembro; 00:00 do dia 1 já é dezembro", async () => {
    const org = novaOrg();
    await noRelogio(VIRADA - 2 * DIA_MS, () => assinatura(org));   // teste do Bronze até 06/12
    await noRelogio(VIRADA - 3_600_000, async () => {   // 30/11 23:00 em Brasília (01/12 02:00Z)
      for (const id of ["n1", "n2", "n3"]) expect((await criar(org, `${org}-${id}`)).statusCode).toBe(201);
    });
    await noRelogio(VIRADA - 1, async () => {
      const r = await criar(org, `${org}-n4`);
      expect(r.statusCode).toBe(402);
      expect(r.json()).toMatchObject({ emUso: 3 });
    });
    await noRelogio(VIRADA, async () => {
      expect((await assinatura(org)).uso).toMatchObject({ projetosNoMes: 0, renovaEm: "2027-01-01T03:00:00.000Z" });
      for (const id of ["d1", "d2", "d3"]) expect((await criar(org, `${org}-${id}`)).statusCode).toBe(201);
      expect((await criar(org, `${org}-d4`)).statusCode).toBe(402);
    });
  });

  it("propriedade: instantes aleatórios em volta da virada — aceita exatamente o que cabe em cada mês", async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(fc.integer({ min: -6 * 3_600_000, max: 6 * 3_600_000 }), { minLength: 1, maxLength: 9 }),
      async (deslocamentos) => {
        const org = novaOrg();
        await noRelogio(VIRADA - DIA_MS, () => assinatura(org));
        const instantes = [...deslocamentos].sort((a, b) => a - b).map((d) => VIRADA + d);
        const porMes = new Map<boolean, number>();
        let i = 0;
        for (const t of instantes) {
          const mes = t >= VIRADA, usados = porMes.get(mes) ?? 0;
          const r = await noRelogio(t, () => criar(org, `${org}-r${i++}`));
          expect(r.statusCode).toBe(usados < 3 ? 201 : 402);
          if (usados < 3) porMes.set(mes, usados + 1);
        }
      }), { numRuns: 12 });
  });

  it("criações simultâneas não passam do limite (bloqueio por empresa na transação)", async () => {
    const org = novaOrg();
    await assinatura(org);
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => criar(org, `${org}-c${i}`)));
    expect(rs.filter((r) => r.statusCode === 201)).toHaveLength(3);
    expect(rs.filter((r) => r.statusCode === 402)).toHaveLength(7);
    expect((await assinatura(org)).uso.projetosNoMes).toBe(3);
  });

  it("criação e arquivamento simultâneos: o limite vale do mesmo jeito", async () => {
    const org = novaOrg();
    for (const id of ["s1", "s2"]) await criar(org, `${org}-${id}`);
    const rs = await Promise.all([
      criar(org, `${org}-s3`), criar(org, `${org}-s4`),
      pedir(org, "POST", `/v1/projetos/${org}-s1/arquivar`), pedir(org, "POST", `/v1/projetos/${org}-s2/arquivar`),
    ]);
    expect(rs.slice(0, 2).map((r) => r.statusCode).sort()).toEqual([201, 402]);
  });

  it("isolamento: os projetos de uma empresa não gastam a vaga de outra", async () => {
    const a = novaOrg(), b = novaOrg();
    for (const id of ["i1", "i2", "i3"]) await criar(a, `${a}-${id}`);
    expect((await criar(a, `${a}-i4`)).statusCode).toBe(402);
    expect((await assinatura(b)).uso.projetosNoMes).toBe(0);
    for (const id of ["i1", "i2", "i3"]) expect((await criar(b, `${b}-${id}`)).statusCode).toBe(201);
  });

  it("projeto que já existe continua 409 mesmo sem vaga (o editor trata como já sincronizado)", async () => {
    const org = novaOrg();
    for (const id of ["j1", "j2", "j3"]) await criar(org, `${org}-${id}`);
    expect((await criar(org, `${org}-j1`)).statusCode).toBe(409);
  });

  it("limites por plano: Prata 5, Ouro 10; cortesia é Ouro", async () => {
    const prata = novaOrg(), ouro = novaOrg();
    await assinatura(prata); await assinatura(ouro);
    await pagar(prata, "prata", relogio + 40 * DIA_MS);
    await pagar(ouro, "ouro", relogio + 40 * DIA_MS);
    for (let i = 0; i < 5; i++) expect((await criar(prata, `${prata}-p${i}`)).statusCode).toBe(201);
    expect((await criar(prata, `${prata}-p5`)).json()).toMatchObject({ codigo: "PLANO_LIMITE_PROJETOS", limite: 5, plano: "prata" });
    for (let i = 0; i < 10; i++) expect((await criar(ouro, `${ouro}-o${i}`)).statusCode).toBe(201);
    expect((await criar(ouro, `${ouro}-o10`)).json()).toMatchObject({ codigo: "PLANO_LIMITE_PROJETOS", limite: 10, plano: "ouro" });
    for (let i = 0; i < 10; i++) expect((await criar(ORG_CORTESIA, `cortesia-z48-${i}`)).statusCode).toBe(201);
    expect((await criar(ORG_CORTESIA, "cortesia-z48-10")).json()).toMatchObject({ codigo: "PLANO_LIMITE_PROJETOS", plano: "ouro" });
  });

  it("projetosNoMes null na configuração = sem limite", async () => {
    const org = novaOrg();
    for (let i = 0; i < 5; i++) expect((await criar(org, `${org}-u${i}`, semLimite)).statusCode).toBe(201);
  });

  it("criado_em vem do relógio do serviço (o mesmo que define o mês)", async () => {
    const org = novaOrg();
    const r = await noRelogio(VIRADA - 1, () => criar(org, `${org}-t1`));
    expect(r.json().criadoEm).toBe(new Date(VIRADA - 1).toISOString());
  });
});
