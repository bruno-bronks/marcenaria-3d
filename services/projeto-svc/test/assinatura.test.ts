// F3.5a — assinatura, plano efetivo e limite de projetos ativos (SPEC-007 R9–R11, T-SPEC-007-17/18; contrato 1.12.0) com Postgres real.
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
describe("GET /v1/assinatura (R9a, R9b, R9d)", () => {
  it("primeiro acesso: 14 dias de oficina; dono vê a tabela de planos e a cobrança desligada", async () => {
    const org = novaOrg();
    const a = await assinatura(org);
    expect(a).toMatchObject({
      plano: "oficina", situacao: "teste", planoPago: null, fimPago: null, fimCarencia: null,
      fimTeste: new Date(relogio + 14 * DIA_MS).toISOString(),
      limites: { usuarios: 5, projetosAtivos: 50 }, uso: { projetosAtivos: 0 }, aviso: null, cobrancaHabilitada: false,
    });
    expect(a.planos).toEqual(PLANOS_PADRAO);
    // o segundo acesso, mais tarde, NÃO reinicia o teste
    relogio += 5 * DIA_MS;
    expect((await assinatura(org)).fimTeste).toBe(a.fimTeste);
    relogio -= 5 * DIA_MS;
  });

  it("outros papéis veem plano, limites e uso, mas não os preços nem os avisos", async () => {
    const org = novaOrg();
    const a = await assinatura(org, ["leitura"]);
    expect(a.plano).toBe("oficina");
    expect(a.planos).toBeUndefined();
    expect(a.aviso).toBeNull();
  });

  it("T-SPEC-007-18: no 15º dia, inicial (gratuita); aviso nos 3 últimos dias", async () => {
    const org = novaOrg();
    await assinatura(org);
    relogio += 11 * DIA_MS;
    expect((await assinatura(org)).aviso).toMatchObject({ tipo: "teste_acabando" });
    relogio += 3 * DIA_MS;
    expect(await assinatura(org)).toMatchObject({ plano: "inicial", situacao: "gratuita", limites: { usuarios: 1, projetosAtivos: 3 }, aviso: null });
    relogio -= 14 * DIA_MS;
  });

  it("cortesia: indústria sem limite de projetos", async () => {
    expect(await assinatura(ORG_CORTESIA)).toMatchObject({ plano: "industria", situacao: "cortesia", limites: { usuarios: 20, projetosAtivos: null }, aviso: null });
  });

  it("sem token → 401", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/assinatura" })).statusCode).toBe(401);
  });

  it("a aplicação não altera nem apaga a assinatura (só INSERT e SELECT nesta fase)", async () => {
    const org = novaOrg();
    await assinatura(org);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
      await expect(c.query("UPDATE assinatura.assinatura SET fim_teste = now() + interval '999 days'")).rejects.toThrow(/permission denied/);
    } finally { await c.query("ROLLBACK"); c.release(); }
  });
});

describe("limite de projetos ativos (R9c, T-SPEC-007-17)", () => {
  it("no inicial: o 4º projeto → 402; arquivar libera a vaga; desarquivar sem vaga → 402", async () => {
    const org = novaOrg();
    await assinatura(org);
    relogio += 15 * DIA_MS;   // teste vencido → inicial (3 projetos)
    try {
      for (const id of ["l1", "l2", "l3"]) expect((await criar(org, `${org}-${id}`)).statusCode).toBe(201);
      const r = await criar(org, `${org}-l4`);
      expect(r.statusCode).toBe(402);
      expect(r.json()).toMatchObject({ codigo: "PLANO_LIMITE_PROJETOS", limite: 3, emUso: 3, plano: "inicial" });
      expect((await pedir(org, "GET", `/v1/projetos/${org}-l4`)).statusCode).toBe(404);   // nada foi criado

      expect((await pedir(org, "POST", `/v1/projetos/${org}-l1/arquivar`)).statusCode).toBe(204);
      expect((await pedir(org, "POST", `/v1/projetos/${org}-l1/arquivar`)).statusCode).toBe(204);   // idempotente
      expect((await assinatura(org)).uso.projetosAtivos).toBe(2);
      // o arquivado continua legível, sai da lista e aparece em ?arquivados=true
      expect((await pedir(org, "GET", `/v1/projetos/${org}-l1`)).statusCode).toBe(200);
      expect(JSON.stringify((await pedir(org, "GET", "/v1/projetos")).json())).not.toContain(`${org}-l1`);
      expect((await pedir(org, "GET", "/v1/projetos?arquivados=true")).json().itens.map((p: { id: string }) => p.id)).toEqual([`${org}-l1`]);

      expect((await criar(org, `${org}-l4`)).statusCode).toBe(201);
      const d = await pedir(org, "POST", `/v1/projetos/${org}-l1/desarquivar`);
      expect(d.statusCode).toBe(402);
      expect(d.json().codigo).toBe("PLANO_LIMITE_PROJETOS");
      expect((await pedir(org, "POST", `/v1/projetos/${org}-l4/arquivar`)).statusCode).toBe(204);
      expect((await pedir(org, "POST", `/v1/projetos/${org}-l1/desarquivar`)).statusCode).toBe(204);
    } finally { relogio -= 15 * DIA_MS; }
  });

  it("acima do limite nada é retirado: editar o que existe continua liberado", async () => {
    const org = novaOrg();
    await assinatura(org);
    for (const id of ["e1", "e2", "e3", "e4"]) expect((await criar(org, `${org}-${id}`)).statusCode).toBe(201);   // no teste (50)
    relogio += 15 * DIA_MS;
    try {
      const r = await app.inject({ method: "PUT", url: `/v1/projetos/${org}-e4`, headers: { authorization: await token(org), "if-match": '"1"' },
        payload: { projeto: { ...projeto(`${org}-e4`), name: "Ainda edito" } } });
      expect(r.statusCode).toBe(200);
      expect((await assinatura(org)).uso.projetosAtivos).toBe(4);
      expect((await criar(org, `${org}-e5`)).statusCode).toBe(402);
    } finally { relogio -= 15 * DIA_MS; }
  });

  it("criações simultâneas não furam o limite", async () => {
    const org = novaOrg();
    await assinatura(org);
    relogio += 15 * DIA_MS;
    try {
      const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => criar(org, `${org}-c${i}`)));
      expect(rs.filter((r) => r.statusCode === 201)).toHaveLength(3);
      expect(rs.filter((r) => r.statusCode === 402)).toHaveLength(5);
    } finally { relogio -= 15 * DIA_MS; }
  });

  it("projeto que já existe continua 409 mesmo sem vaga (o editor trata como já sincronizado)", async () => {
    const org = novaOrg();
    await assinatura(org);
    relogio += 15 * DIA_MS;
    try {
      for (const id of ["j1", "j2", "j3"]) await criar(org, `${org}-${id}`);
      expect((await criar(org, `${org}-j1`)).statusCode).toBe(409);
    } finally { relogio -= 15 * DIA_MS; }
  });

  it("cortesia não tem limite de projetos", async () => {
    for (let i = 0; i < 4; i++) expect((await criar(ORG_CORTESIA, `cortesia-${i}`)).statusCode).toBe(201);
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
    const c = lerConfig({ PLANOS: JSON.stringify(PLANOS_PADRAO.map((p) => (p.id === "oficina" ? { ...p, mensal: 9_900, anual: 99_000 } : p))), COBRANCA_HABILITADA: "true", INFINITEPAY_HANDLE: "bruno-fernandes-x3v", APP_URL: "https://marcenaria.bronks.ia.br" });
    expect(c.assinatura.planos[1]!.mensal).toBe(9_900);
    expect(c.assinatura.cobrancaHabilitada).toBe(true);
  });
});
