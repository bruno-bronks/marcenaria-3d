// Assinatura e plano efetivo (SPEC-007 R9–R11 v1.5, ADR-0031; contrato 1.27.0) com Postgres real. O limite de projetos
// novos no mês (Z48) está em limite-projetos.test.ts.
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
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
const ORG_CORTESIA = "398856000000077777";
let pool: pgLib.Pool;
let app: FastifyInstance;
let token: (org: string, papeis?: string[]) => Promise<string>;
let relogio = Date.UTC(2026, 10, 12, 15);
let seq = 700;
const novaOrg = () => `3988560000000${String(++seq).padStart(5, "0")}`;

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
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO, ASSINATURA_CORTESIA: ORG_CORTESIA });
  app = criarApp({
    config, verificacoes: [],
    projetos: criarRepositorioProjetos(pool),
    assinatura: criarServicoAssinatura({ repo: criarRepositorioAssinatura(pool), config: config.assinatura, agora: () => relogio }),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

let k = 0;
const projeto = (id: string) => normalizarProjeto({ id, name: `Projeto ${id}`, modules: [criarModulo("balcao", { x: 0 }, () => `m-${++k}`)] }, () => `m-${++k}`);
const pedir = async (org: string, method: "GET" | "POST", url: string, payload?: object, papeis?: string[]) =>
  app.inject({ method, url, headers: { authorization: await token(org, papeis) }, ...(payload ? { payload } : {}) });
const criar = (org: string, id: string) => pedir(org, "POST", "/v1/projetos", { projeto: projeto(id) });
const assinatura = async (org: string, papeis?: string[]) => (await pedir(org, "GET", "/v1/assinatura", undefined, papeis)).json();
/** Grava um pagamento direto no banco (superusuário): o crédito pela API está em cobranca.test.ts. */
async function pagar(org: string, plano: string, fimPago: number) {
  const su = new pgLib.Client({ connectionString: inject("urlSu") });
  await su.connect();
  try { await su.query("UPDATE assinatura.assinatura SET plano_pago = $2, fim_pago = $3 WHERE tenant_id = $1", [tenantDaOrganizacao(org), plano, new Date(fimPago)]); }
  finally { await su.end(); }
}

describe("GET /v1/assinatura (R9a, R9b, R9d — v1.5)", () => {
  it("primeiro acesso: 7 dias de Bronze; dono vê a tabela de planos, os limites, o uso do mês e a cobrança desligada", async () => {
    const org = novaOrg();
    const a = await assinatura(org);
    expect(a).toMatchObject({
      plano: "bronze", situacao: "teste", planoPago: null, fimPago: null, fimCarencia: null,
      fimTeste: new Date(relogio + 7 * DIA_MS).toISOString(),
      limites: { usuarios: 1, projetosNoMes: 3, consultasIa: 1 },
      uso: { projetosNoMes: 0, consultasIa: null, renovaEm: "2026-12-01T03:00:00.000Z" },
      aviso: null, cobrancaHabilitada: false,
    });
    expect(a.planos).toEqual(PLANOS_PADRAO);
    expect(a.limites).not.toHaveProperty("projetosAtivos");
    // o segundo acesso, mais tarde, NÃO reinicia o teste
    relogio += 5 * DIA_MS;
    expect((await assinatura(org)).fimTeste).toBe(a.fimTeste);
    relogio -= 5 * DIA_MS;
  });

  it("outros papéis veem plano, limites e uso, mas não os preços nem os avisos", async () => {
    const org = novaOrg();
    const a = await assinatura(org, ["leitura"]);
    expect(a).toMatchObject({ plano: "bronze", limites: { projetosNoMes: 3 } });
    expect(a.planos).toBeUndefined();
    expect(a.aviso).toBeNull();
  });

  it("aviso a partir do 5º dia do teste; no 8º dia, expirada: sem plano, limites zerados, nada apagado", async () => {
    const org = novaOrg();
    await assinatura(org);
    await criar(org, `${org}-p1`);
    relogio += 3.9 * DIA_MS;
    expect((await assinatura(org)).aviso).toBeNull();
    relogio += 0.1 * DIA_MS;
    expect((await assinatura(org)).aviso).toMatchObject({ tipo: "teste_acabando" });
    relogio += 3 * DIA_MS;
    try {
      expect(await assinatura(org)).toMatchObject({
        plano: null, situacao: "expirada", limites: { usuarios: 0, projetosNoMes: 0, consultasIa: 0 }, aviso: null, uso: { projetosNoMes: 1 },
      });
      expect((await pedir(org, "GET", `/v1/projetos/${org}-p1`)).statusCode).toBe(200);
    } finally { relogio -= 7 * DIA_MS; }
  });

  it("cortesia: Ouro sem vencimento", async () => {
    expect(await assinatura(ORG_CORTESIA)).toMatchObject({
      plano: "ouro", situacao: "cortesia", limites: { usuarios: 3, projetosNoMes: 10, consultasIa: 5 }, aviso: null,
    });
  });

  it("sem token → 401", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/assinatura" })).statusCode).toBe(401);
  });

  it("a aplicação não altera o teste nem a marca de exclusão (que nasce false)", async () => {
    const org = novaOrg();
    await assinatura(org);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
      expect((await c.query("SELECT excluir_ao_fim_do_teste FROM assinatura.assinatura")).rows).toEqual([{ excluir_ao_fim_do_teste: false }]);
      await expect(c.query("SAVEPOINT a; UPDATE assinatura.assinatura SET fim_teste = now() + interval '999 days'")).rejects.toThrow(/permission denied/);
      await c.query("ROLLBACK TO SAVEPOINT a");
      await expect(c.query("UPDATE assinatura.assinatura SET excluir_ao_fim_do_teste = true")).rejects.toThrow(/permission denied/);
    } finally { await c.query("ROLLBACK"); c.release(); }
  });

  it("o banco só aceita os ids novos de plano", async () => {
    const org = novaOrg();
    await assinatura(org);
    await expect(pagar(org, "oficina", relogio + 30 * DIA_MS)).rejects.toThrow(/check/i);
    await pagar(org, "prata", relogio + 30 * DIA_MS);
    expect(await assinatura(org)).toMatchObject({ plano: "prata", situacao: "ativa", limites: { usuarios: 2, projetosNoMes: 5, consultasIa: 3 } });
  });
});

describe("situação expirada (R9b passo 5, R9c): nada novo, mas o que existe continua", () => {
  it("teste vencido: criar → 402 PLANO_EXPIRADO; editar, arquivar e desarquivar continuam; id existente → 409", async () => {
    const org = novaOrg();
    await assinatura(org);
    expect((await criar(org, `${org}-e1`)).statusCode).toBe(201);
    relogio += 8 * DIA_MS;
    try {
      const r = await criar(org, `${org}-e2`);
      expect(r.statusCode).toBe(402);
      expect(r.headers["content-type"]).toMatch(/problem\+json/);
      expect(r.json()).toMatchObject({ codigo: "PLANO_EXPIRADO", situacao: "expirada", detail: "Seu teste acabou. Assine um plano para continuar criando projetos." });
      expect((await pedir(org, "GET", `/v1/projetos/${org}-e2`)).statusCode).toBe(404);   // nada foi criado
      expect((await criar(org, `${org}-e1`)).statusCode).toBe(409);
      const put = await app.inject({ method: "PUT", url: `/v1/projetos/${org}-e1`, headers: { authorization: await token(org), "if-match": '"1"' },
        payload: { projeto: { ...projeto(`${org}-e1`), name: "Ainda edito" } } });
      expect(put.statusCode).toBe(200);
      expect((await pedir(org, "POST", `/v1/projetos/${org}-e1/arquivar`)).statusCode).toBe(204);
      expect((await pedir(org, "POST", `/v1/projetos/${org}-e1/desarquivar`)).statusCode).toBe(204);
    } finally { relogio -= 8 * DIA_MS; }
  });

  it("carência vencida: o texto fala do plano, não do teste", async () => {
    const org = novaOrg();
    await assinatura(org);
    await pagar(org, "bronze", relogio + 10 * DIA_MS);
    relogio += 18 * DIA_MS;   // fim do pago + 8 dias: passou da carência de 7
    try {
      const r = await criar(org, `${org}-c1`);
      expect(r.statusCode).toBe(402);
      expect(r.json()).toMatchObject({ codigo: "PLANO_EXPIRADO", detail: "O plano venceu e a carência de 7 dias acabou. Assine um plano para continuar criando projetos." });
      expect(await assinatura(org)).toMatchObject({ plano: null, situacao: "expirada", planoPago: "bronze" });
    } finally { relogio -= 18 * DIA_MS; }
  });

  it("na carência ainda cria (com o plano pago)", async () => {
    const org = novaOrg();
    await assinatura(org);
    await pagar(org, "prata", relogio + 10 * DIA_MS);
    relogio += 15 * DIA_MS;
    try {
      expect(await assinatura(org)).toMatchObject({ plano: "prata", situacao: "carencia" });
      expect((await criar(org, `${org}-k1`)).statusCode).toBe(201);
    } finally { relogio -= 15 * DIA_MS; }
  });

  it("arquivar: papel leitura → 403; projeto de outra empresa → 404", async () => {
    const org = novaOrg(), outra = novaOrg();
    await criar(org, `${org}-x`);
    expect((await pedir(org, "POST", `/v1/projetos/${org}-x/arquivar`, undefined, ["leitura"])).statusCode).toBe(403);
    expect((await pedir(outra, "POST", `/v1/projetos/${org}-x/arquivar`)).statusCode).toBe(404);
  });
});

describe("configuração (ADR-0021 §4)", () => {
  it("PLANOS inválido derruba a subida; cortesia com id inválido também", () => {
    expect(() => lerConfig({ PLANOS: "[{}]" })).toThrow(/PLANOS/);
    expect(() => lerConfig({ PLANOS: "{" })).toThrow(/JSON/);
    expect(() => lerConfig({ ASSINATURA_CORTESIA: "abc" })).toThrow(/ASSINATURA_CORTESIA/);
    expect(() => lerConfig({ COBRANCA_HABILITADA: "sim" })).toThrow(/COBRANCA_HABILITADA/);
    // Tabela antiga (com projetosAtivos e ids antigos) não sobe mais.
    expect(() => lerConfig({ PLANOS: JSON.stringify([{ id: "inicial", nome: "Inicial", mensal: 0, anual: null, usuarios: 1, projetosAtivos: 3, creditosIa: 5 }]) })).toThrow(/PLANOS/);
    expect(() => lerConfig({ PLANOS: JSON.stringify(PLANOS_PADRAO.map(({ projetosNoMes, ...p }) => ({ ...p, projetosAtivos: projetosNoMes }))) })).toThrow(/limite/);
    const c = lerConfig({ PLANOS: JSON.stringify(PLANOS_PADRAO.map((p) => (p.id === "prata" ? { ...p, mensal: 9_900, anual: 99_000, projetosNoMes: null } : p))), COBRANCA_HABILITADA: "true", INFINITEPAY_HANDLE: "bruno-fernandes-x3v", APP_URL: "https://marcenaria.bronks.ia.br" });
    expect(c.assinatura.planos[1]).toMatchObject({ id: "prata", mensal: 9_900, projetosNoMes: null });
    expect(c.assinatura.cobrancaHabilitada).toBe(true);
  });
});
