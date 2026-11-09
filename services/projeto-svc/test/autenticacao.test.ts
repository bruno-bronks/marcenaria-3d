// F2.3 — SPEC-007 R4/R5: a API de projetos só atende com access token JWT válido do Zitadel,
// lê tenant e papéis das claims e isola empresas pelo RLS (T-SPEC-007-02/03).
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
type CryptoKey = webcrypto.CryptoKey;
import { criarModulo, normalizarProjeto } from "@esquadro/core";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioProjetos } from "../src/adapters/out/db/repositorio-projetos";
import { autenticadorOidc } from "../src/adapters/in/http/autenticador-oidc";
import { tenantDaOrganizacao } from "../src/application/identidade";
import type pg from "pg";

const ISSUER = "https://auth.exemplo.com";
const PROJETO = "398864433880760367";
const ORG_A = "398856000000000001";
const ORG_B = "398856000000000002";

let pool: pg.Pool;
let app: FastifyInstance;
let chavePrivada: CryptoKey;
let outraChave: CryptoKey;

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  const par = await generateKeyPair("RS256");
  chavePrivada = par.privateKey;
  outraChave = (await generateKeyPair("RS256")).privateKey;
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO });
  app = criarApp({
    config, verificacoes: [], projetos: criarRepositorioProjetos(pool),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

interface OpcoesToken { org?: string; papeis?: Record<string, string[]>; sub?: string; aud?: string; iss?: string; exp?: number; chave?: CryptoKey }
async function token({ org = ORG_A, papeis, sub, aud = PROJETO, iss = ISSUER, exp, chave }: OpcoesToken = {}) {
  const concedidos = papeis ?? { projetista: [org] };
  const claimPapeis = Object.fromEntries(Object.entries(concedidos).map(([p, orgs]) => [p, Object.fromEntries(orgs.map((o) => [o, "esquadro.exemplo.com"]))]));
  const jwt = new SignJWT({ "urn:zitadel:iam:user:resourceowner:id": org, [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: claimPapeis })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setSubject(sub ?? `u-${org}`).setIssuer(iss).setAudience([aud, "cliente-bff"]).setIssuedAt()
    .setExpirationTime(exp ?? Math.floor(Date.now() / 1000) + 300);
  return "Bearer " + (await jwt.sign(chave ?? chavePrivada));
}

let k = 0;
const projeto = () => normalizarProjeto({ id: `a-${++k}-${randomUUID().slice(0, 8)}`, name: "Cozinha",
  modules: [criarModulo("balcao", { x: 0 }, () => `m-${k}`)] }, () => `m-${k}-${randomUUID().slice(0, 4)}`);
const criar = (auth: string) => app.inject({ method: "POST", url: "/v1/projetos", headers: { authorization: auth }, payload: { projeto: projeto() } });
const listar = (auth?: string) => app.inject({ method: "GET", url: "/v1/projetos", headers: auth ? { authorization: auth } : {} });

describe("autenticação", () => {
  it("sem token: 401 com WWW-Authenticate", async () => {
    const r = await listar();
    expect(r.statusCode).toBe(401);
    expect(r.headers["www-authenticate"]).toContain("Bearer");
    expect(r.json()).toMatchObject({ codigo: "NAO_AUTENTICADO" });
  });

  it("token expirado: 401", async () => {
    expect((await listar(await token({ exp: Math.floor(Date.now() / 1000) - 120 }))).statusCode).toBe(401);
  });

  it("audiência de outro projeto: 401", async () => {
    expect((await listar(await token({ aud: "999" }))).statusCode).toBe(401);
  });

  it("outro emissor: 401", async () => {
    expect((await listar(await token({ iss: "https://malicioso.exemplo.com" }))).statusCode).toBe(401);
  });

  it("assinado com outra chave: 401", async () => {
    expect((await listar(await token({ chave: outraChave }))).statusCode).toBe(401);
  });

  it("token malformado ou esquema errado: 401", async () => {
    for (const a of ["Bearer abc.def.ghi", "Basic dXNlcjpzZW5oYQ==", "Bearer"]) expect((await listar(a)).statusCode).toBe(401);
  });

  it("token sem a organização: 401", async () => {
    expect((await listar(await token({ org: "" }))).statusCode).toBe(401);
  });

  it("algoritmo 'none' é recusado", async () => {
    const cab = Buffer.from('{"alg":"none"}').toString("base64url");
    const corpo = Buffer.from(JSON.stringify({ sub: "x", iss: ISSUER, aud: PROJETO, exp: 9999999999, "urn:zitadel:iam:user:resourceowner:id": ORG_A })).toString("base64url");
    expect((await listar(`Bearer ${cab}.${corpo}.`)).statusCode).toBe(401);
  });
});

describe("papéis (SPEC-007 R5)", () => {
  it("projetista cria; a revisão registra o usuário como autor", async () => {
    const auth = await token({ sub: "usuario-123" });
    const r = await criar(auth);
    expect(r.statusCode).toBe(201);
    const rev = await app.inject({ method: "GET", url: `/v1/projetos/${r.json().id}/revisoes`, headers: { authorization: auth } });
    expect(rev.json().itens[0].autor).toBe("usuario-123");
  });

  it("producao e leitura só leem: escrita 403, leitura 200 (T-SPEC-007-03)", async () => {
    for (const papel of ["producao", "leitura"]) {
      const auth = await token({ papeis: { [papel]: [ORG_A] } });
      const escrita = await criar(auth);
      expect(escrita.statusCode).toBe(403);
      expect(escrita.json()).toMatchObject({ codigo: "SEM_PERMISSAO" });
      expect((await listar(auth)).statusCode).toBe(200);
    }
  });

  it("sem papel no projeto: 403 até para ler", async () => {
    expect((await listar(await token({ papeis: {} }))).statusCode).toBe(403);
  });

  it("papel concedido em OUTRA organização não vale nesta", async () => {
    expect((await criar(await token({ org: ORG_A, papeis: { dono: [ORG_B] } }))).statusCode).toBe(403);
  });

  it("papel desconhecido é ignorado", async () => {
    expect((await criar(await token({ papeis: { superadmin: [ORG_A] } }))).statusCode).toBe(403);
  });
});

describe("isolamento entre empresas (T-SPEC-007-02)", () => {
  it("projeto da organização A não aparece nem abre para a organização B (404 uniforme)", async () => {
    const a = await token({ org: ORG_A, papeis: { dono: [ORG_A] } });
    const b = await token({ org: ORG_B, papeis: { dono: [ORG_B] } });
    const criado = (await criar(a)).json();
    expect((await listar(b)).json().itens.map((i: { id: string }) => i.id)).not.toContain(criado.id);
    const abrir = await app.inject({ method: "GET", url: `/v1/projetos/${criado.id}`, headers: { authorization: b } });
    expect(abrir.statusCode).toBe(404);
  });

  it("tenant é UUIDv5 estável e diferente por organização", () => {
    expect(tenantDaOrganizacao(ORG_A)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(tenantDaOrganizacao(ORG_A)).toBe(tenantDaOrganizacao(ORG_A));
    expect(tenantDaOrganizacao(ORG_A)).not.toBe(tenantDaOrganizacao(ORG_B));
  });
});
