// Consultas de IA por plano (SPEC-006 R6 v1.8, R17; T-SPEC-006-07..09; Z38; ADR-0023 §6, ADR-0031 §2) com Postgres real.
// Toda ação vale 1 consulta (10 décimos). Sem plano (situação expirada), 402 PLANO_EXPIRADO.
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { randomUUID, type webcrypto } from "node:crypto";
import fc from "fast-check";
import pgLib from "pg";
import { DIA_MS, TIPOS_USO_IA } from "@esquadro/core";
import { autenticadorOidc, tenantDaOrganizacao } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarServicoCreditosIa } from "../src/modulos/assinatura/creditos-ia";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ORG_CORTESIA = "398856000000088888";
const BASE = Date.UTC(2026, 10, 1, 12);   // 01/11/2026 09:00 em Brasília
let relogio = BASE;
let pool: pgLib.Pool;
let app: FastifyInstance;
let token: (org: string, papeis?: string[]) => Promise<string>;
let seq = 0;
const novaOrg = () => `3988560000009${String(++seq).padStart(5, "0")}`;

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  token = (org, papeis = ["projetista"]) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": org,
    [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [org]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(`u-${org}`).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO, ASSINATURA_CORTESIA: ORG_CORTESIA });
  app = criarApp({
    config, verificacoes: [],
    creditosIa: criarServicoCreditosIa({ pool, config: config.assinatura, agora: () => relogio }),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

const saldo = async (org: string, papeis?: string[]) => {
  const r = await app.inject({ method: "GET", url: "/v1/creditos-ia", headers: { authorization: await token(org, papeis) } });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
};
const debitar = async (org: string, execucaoId: string, tipo = "geracao", papeis?: string[]) =>
  app.inject({ method: "POST", url: "/interno/creditos-ia/consumos", headers: { authorization: await token(org, papeis) }, payload: { execucaoId, tipo } });
const estornar = async (org: string, execucaoId: string, papeis?: string[]) =>
  app.inject({ method: "DELETE", url: `/interno/creditos-ia/consumos/${execucaoId}`, headers: { authorization: await token(org, papeis) } });
/** Empresa no plano Ouro pago (5 consultas): primeiro acesso em BASE (teste de 7 dias), pago até BASE + 90 dias, relógio 15 dias depois. */
const empresaOuro = async () => {
  const org = novaOrg();
  relogio = BASE;
  await saldo(org);
  const su = new pgLib.Client({ connectionString: inject("urlSu") });
  await su.connect();
  try { await su.query("UPDATE assinatura.assinatura SET plano_pago = 'ouro', fim_pago = $2 WHERE tenant_id = $1", [tenantDaOrganizacao(org), new Date(BASE + 90 * DIA_MS)]); }
  finally { await su.end(); }
  relogio = BASE + 15 * DIA_MS;
  return org;
};
/** Linhas de consumo da empresa, vistas com o tenant dela (RLS). */
const linhas = async (org: string) => {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
    return (await c.query<{ execucao_id: string; decimos: number; mes: string; estornado: boolean }>(
      "SELECT execucao_id, decimos, mes, estornado_em IS NOT NULL AS estornado FROM assinatura.consumo_ia")).rows;
  } finally { await c.query("ROLLBACK"); c.release(); }
};

describe("GET /v1/creditos-ia (R6)", () => {
  it("no teste (Bronze): 1 consulta; renova no dia 1 às 00:00 de Brasília; todos os papéis leem", async () => {
    relogio = BASE;
    const org = novaOrg();
    expect(await saldo(org)).toEqual({ plano: "bronze", limite: 1, usados: 0, restantes: 1, renovaEm: "2026-12-01T03:00:00.000Z" });
    for (const p of ["dono", "producao", "leitura"]) expect((await saldo(org, [p])).limite).toBe(1);
  });

  it("cortesia: Ouro com 5 consultas", async () => {
    relogio = BASE;
    expect(await saldo(ORG_CORTESIA)).toMatchObject({ plano: "ouro", limite: 5, restantes: 5 });
  });

  it("Prata pago: 3 consultas", async () => {
    const org = await empresaOuro();
    const su = new pgLib.Client({ connectionString: inject("urlSu") });
    await su.connect();
    try { await su.query("UPDATE assinatura.assinatura SET plano_pago = 'prata' WHERE tenant_id = $1", [tenantDaOrganizacao(org)]); }
    finally { await su.end(); }
    expect(await saldo(org)).toMatchObject({ plano: "prata", limite: 3, restantes: 3 });
  });

  it("sem token ou com token inválido → 401; sem papel → 403", async () => {
    for (const authorization of [undefined, "Bearer abc.def.ghi"]) {
      const r = await app.inject({ method: "GET", url: "/v1/creditos-ia", headers: authorization ? { authorization } : {} });
      expect(r.statusCode).toBe(401);
      expect(r.headers["content-type"]).toContain("application/problem+json");
    }
    expect((await app.inject({ method: "GET", url: "/v1/creditos-ia", headers: { authorization: await token(novaOrg(), []) } })).statusCode).toBe(403);
  });
});

describe("POST /interno/creditos-ia/consumos (R6, Z38)", () => {
  it("T-SPEC-006-07: a 6ª consulta no Ouro → 429 IA_LIMITE_PLANO, sem débito", async () => {
    const org = await empresaOuro();
    for (let i = 4; i >= 0; i--) {
      const r = await debitar(org, randomUUID());
      expect(r.statusCode, r.body).toBe(201);
      expect(r.json()).toEqual({ restantes: i });
    }
    const r = await debitar(org, randomUUID());
    expect(r.statusCode).toBe(429);
    expect(r.headers["content-type"]).toContain("application/problem+json");
    expect(r.json()).toMatchObject({ codigo: "IA_LIMITE_PLANO", status: 429 });
    expect(r.json()).toMatchObject({ title: "As consultas de IA deste mês acabaram" });
    expect(r.json().detail).toBe("As consultas renovam em 01/12/2026. Para ter mais consultas, mude de plano.");
    expect(await saldo(org)).toMatchObject({ plano: "ouro", limite: 5, usados: 5, restantes: 0 });
    expect(await linhas(org)).toHaveLength(5);
  });

  it("toda ação vale 1 consulta: pergunta, revisão, geração, sugestão e rascunho", async () => {
    const org = await empresaOuro();
    const tipos = ["pergunta", "revisao", "geracao", "sugestao", "rascunho"];
    for (const [i, tipo] of tipos.entries()) expect((await debitar(org, randomUUID(), tipo, ["dono"])).json()).toEqual({ restantes: 4 - i });
    for (const tipo of tipos) expect((await debitar(org, randomUUID(), tipo, ["dono"])).statusCode).toBe(429);
    expect((await linhas(org)).map((l) => l.decimos)).toEqual([10, 10, 10, 10, 10]);
    expect(await saldo(org)).toMatchObject({ usados: 5, restantes: 0 });
  });

  it("sugestão de item (SPEC-006 R26, ADR-0027) custa 1 consulta: dono e projetista debitam; produção e leitura, não", async () => {
    const org = await empresaOuro();
    for (const p of ["dono", "projetista"]) {
      const r = await debitar(org, randomUUID(), "sugestao", [p]);
      expect(r.statusCode, r.body).toBe(201);
    }
    expect(await saldo(org)).toMatchObject({ usados: 2, restantes: 3 });
    for (const p of ["producao", "leitura"]) {
      const r = await debitar(org, randomUUID(), "sugestao", [p]);
      expect(r.statusCode).toBe(403);
      expect(r.json().codigo).toBe("SEM_PERMISSAO");
    }
    const ls = await linhas(org);
    expect(ls.map((l) => l.decimos)).toEqual([10, 10]);
    // Estorno de sugestão: a produção não estorna (só perguntas); o projetista estorna.
    const x = randomUUID();
    expect((await debitar(org, x, "sugestao")).statusCode).toBe(201);
    expect((await estornar(org, x, ["producao"])).statusCode).toBe(204);
    expect((await linhas(org)).find((l) => l.execucao_id === x)!.estornado).toBe(false);
    expect((await estornar(org, x)).statusCode).toBe(204);
    expect((await linhas(org)).find((l) => l.execucao_id === x)!.estornado).toBe(true);
  });

  it("rascunho por fotos (SPEC-006 R27, ADR-0028) custa 1 consulta: dono e projetista debitam e estornam; produção e leitura, não", async () => {
    const org = await empresaOuro();
    for (const p of ["dono", "projetista"]) {
      const r = await debitar(org, randomUUID(), "rascunho", [p]);
      expect(r.statusCode, r.body).toBe(201);
    }
    expect(await saldo(org)).toMatchObject({ usados: 2, restantes: 3 });
    for (const p of ["producao", "leitura"]) {
      const r = await debitar(org, randomUUID(), "rascunho", [p]);
      expect(r.statusCode).toBe(403);
      expect(r.json().codigo).toBe("SEM_PERMISSAO");
    }
    expect((await linhas(org)).map((l) => l.decimos)).toEqual([10, 10]);
    // Estorno: a produção não estorna rascunho (só perguntas); o dono e o projetista estornam.
    const [a, b] = (await linhas(org)).map((l) => l.execucao_id);
    expect((await estornar(org, a!, ["producao"])).statusCode).toBe(204);
    expect((await linhas(org)).find((l) => l.execucao_id === a)!.estornado).toBe(false);
    expect((await estornar(org, a!, ["dono"])).statusCode).toBe(204);
    expect((await estornar(org, b!, ["projetista"])).statusCode).toBe(204);
    expect((await linhas(org)).every((l) => l.estornado)).toBe(true);
    expect(await saldo(org)).toMatchObject({ usados: 0, restantes: 5 });
  });

  it("T-SPEC-006-08: o mesmo execucaoId duas vezes (repetição de rede) → um único débito", async () => {
    const org = await empresaOuro();
    const x = randomUUID();
    const a = await debitar(org, x);
    expect(a.statusCode).toBe(201);
    const b = await debitar(org, x.toUpperCase());   // mesmo id, outra grafia
    expect(b.statusCode).toBe(200);
    expect(b.json()).toEqual(a.json());
    expect((await debitar(org, x, "pergunta")).statusCode).toBe(200);   // a execução conta uma vez, qualquer que seja o tipo
    expect((await saldo(org)).usados).toBe(1);
    expect(await linhas(org)).toHaveLength(1);
  });

  it("repetição sem saldo continua idempotente (200), não vira 429", async () => {
    const org = await empresaOuro();
    const ids = Array.from({ length: 5 }, () => randomUUID());
    for (const x of ids) expect((await debitar(org, x)).statusCode).toBe(201);
    expect((await debitar(org, ids[0]!)).statusCode).toBe(200);
  });

  it("T-SPEC-006-09: 10 débitos concorrentes com saldo para 3 → exatamente 3 aceitos", async () => {
    const org = await empresaOuro();
    for (let i = 0; i < 2; i++) expect((await debitar(org, randomUUID())).statusCode).toBe(201);
    const rs = await Promise.all(Array.from({ length: 10 }, () => debitar(org, randomUUID())));
    const codigos = rs.map((r) => r.statusCode).sort();
    expect(codigos.filter((c) => c === 201)).toHaveLength(3);
    expect(codigos.filter((c) => c === 429)).toHaveLength(7);
    expect(await saldo(org)).toMatchObject({ usados: 5, restantes: 0 });
  });

  it("10 repetições concorrentes do mesmo execucaoId → um débito (um 201, nove 200)", async () => {
    const org = await empresaOuro();
    const x = randomUUID();
    const rs = await Promise.all(Array.from({ length: 10 }, () => debitar(org, x)));
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
    expect(await linhas(org)).toHaveLength(1);
  });

  it("primeiro acesso de uma empresa com débitos concorrentes: a assinatura nasce uma vez e o limite vale", async () => {
    relogio = BASE;
    const org = novaOrg();   // sem linha de assinatura: teste do Bronze (1 consulta)
    const rs = await Promise.all(Array.from({ length: 8 }, () => debitar(org, randomUUID())));
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 429, 429, 429, 429, 429, 429, 429]);
    expect(await saldo(org)).toMatchObject({ plano: "bronze", usados: 1 });
  });

  it("Z38 (propriedade): débitos, repetições e estornos concorrentes em ordem aleatória — soma do mês ≤ limite e cada execução uma vez", async () => {
    type Op = { t: "debitar"; id: number; tipo: "geracao" | "revisao" | "pergunta" | "sugestao" | "rascunho" } | { t: "estornar"; id: number };
    const arbOp: fc.Arbitrary<Op> = fc.oneof(
      { weight: 4, arbitrary: fc.record({ t: fc.constant("debitar" as const), id: fc.nat(11), tipo: fc.constantFrom("geracao" as const, "revisao" as const, "pergunta" as const, "sugestao" as const, "rascunho" as const) }) },
      { weight: 1, arbitrary: fc.record({ t: fc.constant("estornar" as const), id: fc.nat(11) }) },
    );
    await fc.assert(fc.asyncProperty(fc.array(fc.array(arbOp, { minLength: 1, maxLength: 8 }), { minLength: 1, maxLength: 4 }), async (lotes) => {
      const org = await empresaOuro();
      const ids = Array.from({ length: 12 }, () => randomUUID());
      for (const lote of lotes) {
        const rs = await Promise.all(lote.map((op) => (op.t === "debitar" ? debitar(org, ids[op.id]!, op.tipo) : estornar(org, ids[op.id]!))));
        for (const r of rs) expect([200, 201, 204, 429]).toContain(r.statusCode);
        const ls = await linhas(org);
        const soma = ls.filter((l) => !l.estornado).reduce((s, l) => s + l.decimos, 0);
        expect(soma).toBeLessThanOrEqual(50);
        expect(new Set(ls.map((l) => l.execucao_id)).size).toBe(ls.length);
        expect(ls.every((l) => (ids as string[]).includes(l.execucao_id))).toBe(true);
        const s = await saldo(org);
        expect(Math.round(s.usados * 10)).toBe(soma);
        expect(Math.round(s.restantes * 10)).toBe(50 - soma);
      }
    }), { numRuns: 12 });
  });

  it("entrada inválida → 422, sem débito; tenant no corpo é ignorado (a empresa vem do token)", async () => {
    const org = await empresaOuro();
    const outra = await empresaOuro();
    const auth = { authorization: await token(org) };
    for (const payload of [{ execucaoId: "nao-e-uuid", tipo: "geracao" }, { execucaoId: randomUUID(), tipo: "geracao'; DROP TABLE x;--" },
      { execucaoId: randomUUID() }, { tipo: "geracao" }, { execucaoId: randomUUID(), tipo: "GERACAO" }]) {
      const r = await app.inject({ method: "POST", url: "/interno/creditos-ia/consumos", headers: auth, payload });
      expect(r.statusCode, JSON.stringify(payload)).toBe(422);
    }
    expect(await linhas(org)).toHaveLength(0);
    const r = await app.inject({ method: "POST", url: "/interno/creditos-ia/consumos", headers: auth,
      payload: { execucaoId: randomUUID(), tipo: "geracao", tenant_id: tenantDaOrganizacao(outra), decimos: 1 } });
    expect([201, 422]).toContain(r.statusCode);
    expect(await linhas(outra)).toHaveLength(0);
    if (r.statusCode === 201) expect((await linhas(org))[0]!.decimos).toBe(10);
  });

  it("401 sem token; 403 para produção e leitura (só dono e projetista usam a IA), sem débito", async () => {
    const org = await empresaOuro();
    const x = randomUUID();
    expect((await app.inject({ method: "POST", url: "/interno/creditos-ia/consumos", payload: { execucaoId: x, tipo: "geracao" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "DELETE", url: `/interno/creditos-ia/consumos/${x}` })).statusCode).toBe(401);
    for (const p of ["producao", "leitura"]) {
      const r = await debitar(org, x, "geracao", [p]);
      expect(r.statusCode).toBe(403);
      expect(r.json().codigo).toBe("SEM_PERMISSAO");
    }
    expect(await linhas(org)).toHaveLength(0);
    expect((await debitar(org, x, "geracao", ["dono"])).statusCode).toBe(201);
    expect((await estornar(org, x, ["leitura"])).statusCode).toBe(403);
    expect((await estornar(org, x, ["producao"])).statusCode).toBe(204);   // produção só estorna perguntas: nada muda
    expect((await linhas(org))[0]!.estornado).toBe(false);
  });

  it("produção debita e estorna só perguntas (SPEC-006 R20)", async () => {
    const org = await empresaOuro();
    const p = randomUUID();
    expect((await debitar(org, p, "revisao", ["producao"])).statusCode).toBe(403);
    expect((await debitar(org, p, "pergunta", ["producao"])).statusCode).toBe(201);
    expect((await estornar(org, p, ["producao"])).statusCode).toBe(204);
    expect((await linhas(org))[0]!.estornado).toBe(true);
  });
});

describe("DELETE /interno/creditos-ia/consumos/:execucaoId (estorno, R16)", () => {
  it("o estorno devolve o saldo; é idempotente; execução inexistente → 204; repetir o débito estornado não debita de novo", async () => {
    const org = await empresaOuro();
    const x = randomUUID();
    expect((await debitar(org, x)).json()).toEqual({ restantes: 4 });
    expect((await estornar(org, x)).statusCode).toBe(204);
    expect(await saldo(org)).toMatchObject({ usados: 0, restantes: 5 });
    expect((await estornar(org, x)).statusCode).toBe(204);
    expect((await estornar(org, randomUUID())).statusCode).toBe(204);
    // Z38: a execução já existe (estornada) → repetição, sem novo débito
    expect((await debitar(org, x)).statusCode).toBe(200);
    expect((await saldo(org)).usados).toBe(0);
  });

  it("id malformado → 422", async () => {
    const org = await empresaOuro();
    expect((await estornar(org, "abc")).statusCode).toBe(422);
    expect((await estornar(org, "' OR 1=1 --")).statusCode).toBe(422);
  });
});

describe("mês de referência (Brasília) e plano efetivo", () => {
  it("virada do mês: créditos zeram às 03:00Z do dia 1, não à meia-noite UTC", async () => {
    const org = await empresaOuro();
    for (let i = 0; i < 5; i++) expect((await debitar(org, randomUUID())).statusCode).toBe(201);
    relogio = Date.UTC(2026, 11, 1, 2, 59, 59, 999);   // 30/11 23:59:59,999 em Brasília
    expect((await debitar(org, randomUUID())).statusCode).toBe(429);
    relogio = Date.UTC(2026, 11, 1, 3);
    expect(await saldo(org)).toEqual({ plano: "ouro", limite: 5, usados: 0, restantes: 5, renovaEm: "2027-01-01T03:00:00.000Z" });
    expect((await debitar(org, randomUUID())).statusCode).toBe(201);
    expect((await linhas(org)).map((l) => l.mes).sort()).toEqual(["2026-11", "2026-11", "2026-11", "2026-11", "2026-11", "2026-12"]);
  });

  it("fim do teste: situação expirada, sem consulta → 402 PLANO_EXPIRADO, sem débito; repetição continua idempotente", async () => {
    relogio = BASE;
    const org = novaOrg();
    const x = randomUUID();
    expect((await debitar(org, x)).statusCode).toBe(201);   // Bronze (teste): 1 consulta
    relogio = BASE + 8 * DIA_MS;
    expect(await saldo(org)).toMatchObject({ plano: null, limite: 0, usados: 1, restantes: 0 });
    for (const tipo of ["pergunta", "geracao"]) {
      const r = await debitar(org, randomUUID(), tipo);
      expect(r.statusCode).toBe(402);
      expect(r.headers["content-type"]).toContain("application/problem+json");
      expect(r.json()).toMatchObject({ codigo: "PLANO_EXPIRADO", situacao: "expirada", detail: "Seu teste acabou. Assine um plano para continuar usando a IA." });
    }
    expect((await debitar(org, x)).statusCode).toBe(200);
    expect(await linhas(org)).toHaveLength(1);
  });

  it("carência vencida: 402 PLANO_EXPIRADO com o texto do plano", async () => {
    const org = await empresaOuro();
    relogio = BASE + 98 * DIA_MS;   // pago até BASE + 90; carência até BASE + 97
    const r = await debitar(org, randomUUID());
    expect(r.statusCode).toBe(402);
    expect(r.json().detail).toBe("O plano venceu e a carência de 7 dias acabou. Assine um plano para continuar usando a IA.");
  });
});

describe("isolamento e banco", () => {
  it("outra empresa não vê, não estorna e não reaproveita o débito da primeira", async () => {
    const a = await empresaOuro();
    const b = await empresaOuro();
    const x = randomUUID();
    expect((await debitar(a, x)).statusCode).toBe(201);
    expect((await saldo(b)).usados).toBe(0);
    expect((await estornar(b, x)).statusCode).toBe(204);
    expect((await saldo(a)).usados).toBe(1);
    expect((await linhas(a))[0]!.estornado).toBe(false);
    expect((await debitar(b, x)).statusCode).toBe(201);   // é outra execução, da B
    expect((await saldo(a)).usados).toBe(1);
    expect(await linhas(b)).toHaveLength(1);
  });

  it("a aplicação não apaga consumo, não altera o valor e não desfaz um estorno", async () => {
    const org = await empresaOuro();
    const x = randomUUID();
    await debitar(org, x);
    await estornar(org, x);
    const tentar = async (sql: string, erro: RegExp) => {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
        await expect(c.query(sql)).rejects.toThrow(erro);
      } finally { await c.query("ROLLBACK"); c.release(); }
    };
    await tentar("DELETE FROM assinatura.consumo_ia", /permission denied/);
    await tentar("UPDATE assinatura.consumo_ia SET decimos = 1", /permission denied/);
    await tentar("UPDATE assinatura.consumo_ia SET estornado_em = NULL", /estorno é definitivo/);
    await tentar(`INSERT INTO assinatura.consumo_ia (tenant_id, execucao_id, tipo, decimos, mes, criado_em)
      VALUES ('${tenantDaOrganizacao(novaOrg())}', gen_random_uuid(), 'geracao', 10, '2026-11', now())`, /row-level security/);
    await tentar(`INSERT INTO assinatura.consumo_ia (tenant_id, execucao_id, tipo, decimos, mes, criado_em)
      VALUES ('${tenantDaOrganizacao(org)}', gen_random_uuid(), 'geracao', 0, '2026-11', now())`, /check constraint/);
    // Migração 12: o CHECK do tipo tem nome fixo e aceita só os tipos do core.
    await tentar(`INSERT INTO assinatura.consumo_ia (tenant_id, execucao_id, tipo, decimos, mes, criado_em)
      VALUES ('${tenantDaOrganizacao(org)}', gen_random_uuid(), 'outro', 2, '2026-11', now())`, /consumo_ia_tipo_check/);
    // Migração 13: o mesmo CHECK aceita rascunho e continua sendo o único CHECK de tipo, com os tipos do core.
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
      await c.query(`INSERT INTO assinatura.consumo_ia (tenant_id, execucao_id, tipo, decimos, mes, criado_em)
        VALUES ('${tenantDaOrganizacao(org)}', gen_random_uuid(), 'rascunho', 20, '2026-11', now())`);
    } finally { await c.query("ROLLBACK"); c.release(); }
    const { rows } = await pool.query<{ conname: string; def: string }>(`SELECT con.conname, pg_get_constraintdef(con.oid) AS def
      FROM pg_constraint con JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
      WHERE con.conrelid = 'assinatura.consumo_ia'::regclass AND con.contype = 'c' AND array_length(con.conkey, 1) = 1 AND att.attname = 'tipo'`);
    expect(rows.map((r) => r.conname)).toEqual(["consumo_ia_tipo_check"]);
    for (const t of TIPOS_USO_IA) expect(rows[0]!.def).toContain(`'${t}'`);
  });
});
