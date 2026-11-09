// F2.4 — catálogo da empresa (SPEC-004 v1.1) com Postgres real: prévia não grava, confirmação grava em centavos,
// isolamento por empresa (RLS), papéis, histórico append-only, ETag.
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import pgLib from "pg";
import { autenticadorOidc, tenantDaOrganizacao } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioProjetos } from "../src/adapters/out/db/repositorio-projetos";
import { criarRepositorioCatalogo } from "../src/modulos/catalogo/repositorio";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ORG_A = "398856000000000101", ORG_B = "398856000000000102";
let pool: pgLib.Pool;
let app: FastifyInstance;
let token: (org: string, papeis: string[]) => Promise<string>;

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  token = (org, papeis) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": org,
    [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [org]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(`u-${org}`).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO });
  app = criarApp({
    config, verificacoes: [], projetos: criarRepositorioProjetos(pool), catalogo: criarRepositorioCatalogo(pool),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

const PLANILHA = "Código;Descrição;Marca;Tipo;Espessura;Preço\nMDF-NOG;MDF Nogueira amadeirado;Arauco;MDF;18;1.289,90\nMDF-NOG;MDF Nogueira amadeirado;Arauco;MDF;15;1.099,00\nDOB-35;Dobradiça 35 mm;Blum;dobradiça;;24,50\nRUIM;Sem preço;X;corrediça;;\n";
const importar = async (org: string, conteudo: string, confirmar: boolean, papeis = ["dono"]) =>
  app.inject({ method: "POST", url: "/v1/catalogo/importacoes", headers: { authorization: await token(org, papeis) }, payload: { conteudo, confirmar } });
const listar = async (org: string, papeis = ["dono"], h: Record<string, string> = {}) =>
  app.inject({ method: "GET", url: "/v1/catalogo/itens", headers: { authorization: await token(org, papeis), ...h } });

describe("importação (SPEC-004 R3)", () => {
  it("pré-visualização: relatório completo e NADA gravado", async () => {
    const r = await importar(ORG_A, PLANILHA, false);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ aplicada: false, novos: ["MDF-NOG", "DOB-35"], atualizados: [], rejeitadas: [{ linha: 5 }] });
    expect(r.json().itens.find((i: { ref: string }) => i.ref === "MDF-NOG").precos).toEqual({ 15: 109900, 18: 128990 });
    expect((await listar(ORG_A)).json().itens).toEqual([]);
  });

  it("confirmação grava (valores em centavos inteiros, como no contrato)", async () => {
    const r = await importar(ORG_A, PLANILHA, true);
    expect(r.json()).toMatchObject({ aplicada: true, novos: ["MDF-NOG", "DOB-35"], rejeitadas: [{ linha: 5 }] });
    const itens = (await listar(ORG_A)).json().itens;
    expect(itens.map((i: { ref: string }) => i.ref)).toEqual(["DOB-35", "MDF-NOG"]);
    expect(itens.find((i: { ref: string }) => i.ref === "DOB-35")).toMatchObject({ preco: 2450, tipo: "dobradica", source: "tabela" });
  });

  it("reimportar a mesma planilha: nada muda, histórico não cresce", async () => {
    const antes = (await listar(ORG_A)).json().versao;
    const r = await importar(ORG_A, PLANILHA, true);
    expect(r.json()).toMatchObject({ novos: [], atualizados: [], inalterados: 2 });
    expect((await listar(ORG_A)).json().versao).toBe(antes);
  });

  it("arquivo inválido: 422 com o motivo", async () => {
    const r = await importar(ORG_A, "nome;cor\nx;#fff\n", true);
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ codigo: "CATALOGO_IMPORTACAO_INVALIDA", detail: expect.stringContaining("preço") });
  });
});

describe("isolamento e papéis", () => {
  it("empresa B não vê o catálogo da empresa A (RLS)", async () => {
    expect((await listar(ORG_B)).json().itens).toEqual([]);
  });

  it("produção e leitura consultam, mas não importam nem removem", async () => {
    for (const papel of ["producao", "leitura"]) {
      expect((await listar(ORG_A, [papel])).statusCode).toBe(200);
      expect((await importar(ORG_A, PLANILHA, true, [papel])).statusCode).toBe(403);
      const del = await app.inject({ method: "DELETE", url: "/v1/catalogo/itens/DOB-35", headers: { authorization: await token(ORG_A, [papel]) } });
      expect(del.statusCode).toBe(403);
    }
  });

  it("sem token: 401", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/catalogo/itens" })).statusCode).toBe(401);
  });
});

describe("remoção, histórico e ETag", () => {
  it("ETag: If-None-Match igual → 304; muda depois de remover", async () => {
    const r = await listar(ORG_A);
    expect((await listar(ORG_A, ["dono"], { "if-none-match": r.headers.etag as string })).statusCode).toBe(304);
    const del = await app.inject({ method: "DELETE", url: "/v1/catalogo/itens/DOB-35", headers: { authorization: await token(ORG_A, ["projetista"]) } });
    expect(del.statusCode).toBe(204);
    expect((await listar(ORG_A, ["dono"], { "if-none-match": r.headers.etag as string })).statusCode).toBe(200);
    const de2 = await app.inject({ method: "DELETE", url: "/v1/catalogo/itens/DOB-35", headers: { authorization: await token(ORG_A, ["dono"]) } });
    expect(de2.statusCode).toBe(404);
  });

  it("histórico de preços: cada mudança é uma linha nova; a aplicação não consegue apagar nem alterar (R9)", async () => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(ORG_A)]);
      const h = await c.query<{ ref: string; removido: boolean }>("SELECT ref, item IS NULL AS removido FROM catalogo.item_historico ORDER BY id");
      expect(h.rows).toEqual([{ ref: "MDF-NOG", removido: false }, { ref: "DOB-35", removido: false }, { ref: "DOB-35", removido: true }]);
      await expect(c.query("DELETE FROM catalogo.item_historico")).rejects.toThrow(/permission denied/);
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      c.release();
    }
  });

  it("sem app.tenant_id a consulta FALHA (nunca devolve o catálogo de todas as empresas)", async () => {
    await expect(pool.query("SELECT count(*) FROM catalogo.item")).rejects.toThrow(/app.tenant_id/);
  });
});
