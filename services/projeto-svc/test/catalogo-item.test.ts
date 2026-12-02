// F5.6 — item avulso do catálogo (SPEC-004 R11; T-SPEC-004-07…09; ADR-0027) com Postgres real: cria (201) ou atualiza
// (200), mesma normalização da importação, origem só tabela ou ia-nao-verificado, histórico e versão, papéis, RLS e corrida.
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
import { criarRepositorioCatalogo } from "../src/modulos/catalogo/repositorio";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
let pool: pgLib.Pool;
let app: FastifyInstance;
let token: (org: string, papeis: string[]) => Promise<string>;
let seq = 0;
const novaOrg = () => `3988560000007${String(++seq).padStart(5, "0")}`;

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
    config, verificacoes: [], catalogo: criarRepositorioCatalogo(pool),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

type Item = Record<string, unknown> & { ref: string };
const CORREDICA: Item = { ref: "FGV-TEL-45", fab: "FGV", nome: "Corrediça telescópica 450 mm", tipo: "corredica", cor: "#9aa0a6", tex: "liso", preco: 3890, source: "ia-nao-verificado" };
const CHAPA: Item = { ref: "ARA-NOG", fab: "Arauco", nome: "MDF Nogueira", tipo: "chapa", cor: "#6B4A2F", tex: "madeira", precos: { 15: 25500, 18: 28900 }, fita: 190, source: "tabela" };

const gravar = async (org: string, ref: string, corpo: unknown, papeis = ["projetista"]) =>
  app.inject({ method: "PUT", url: `/v1/catalogo/itens/${encodeURIComponent(ref)}`, headers: { authorization: await token(org, papeis) }, payload: corpo as object });
const listar = async (org: string) => {
  const r = await app.inject({ method: "GET", url: "/v1/catalogo/itens", headers: { authorization: await token(org, ["producao"]) } });
  expect(r.statusCode).toBe(200);
  return { ...(r.json() as { itens: Item[]; versao: string }), etag: r.headers.etag };
};
/** Histórico da empresa, visto com o tenant dela (RLS). */
const historico = async (org: string) => {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
    return (await c.query<{ ref: string; item: Item; autor: string }>("SELECT ref, item, autor FROM catalogo.item_historico ORDER BY id")).rows;
  } finally { await c.query("ROLLBACK"); c.release(); }
};
const invalido = (r: { statusCode: number; body: string; headers: Record<string, unknown>; json: () => { codigo: string } }, caso: string) => {
  expect(r.statusCode, `${caso}: ${r.body}`).toBe(422);
  expect(String(r.headers["content-type"])).toContain("application/problem+json");
  expect(r.json().codigo, caso).toBe("CATALOGO_ITEM_INVALIDO");
};

describe("PUT /v1/catalogo/itens/{ref} (SPEC-004 R11)", () => {
  it("T-SPEC-004-07: sugestão da IA conferida → 201; aparece na lista com a mesma origem; histórico e versão mudam", async () => {
    const org = novaOrg();
    const antes = await listar(org);
    const r = await gravar(org, "FGV-TEL-45", CORREDICA);
    expect(r.statusCode, r.body).toBe(201);
    // Normalizado como na importação: cor em maiúsculas; preço em centavos inteiros; origem preservada.
    expect(r.json()).toEqual({ ref: "FGV-TEL-45", fab: "FGV", nome: "Corrediça telescópica 450 mm", tipo: "corredica", cor: "#9AA0A6", tex: "liso", preco: 3890, source: "ia-nao-verificado" });
    const depois = await listar(org);
    expect(depois.itens).toEqual([r.json()]);
    expect(depois.versao).not.toBe(antes.versao);
    expect(depois.etag).not.toBe(antes.etag);
    expect(await historico(org)).toEqual([{ ref: "FGV-TEL-45", item: r.json(), autor: `u-${org}` }]);
  });

  it("regravar: 200 com o item novo e mais uma linha no histórico; o mesmo corpo de novo → 200 sem mudar a versão", async () => {
    const org = novaOrg();
    expect((await gravar(org, "FGV-TEL-45", CORREDICA, ["dono"])).statusCode).toBe(201);
    const v1 = (await listar(org)).versao;
    const r = await gravar(org, "FGV-TEL-45", { ...CORREDICA, preco: 4100, source: "tabela" }, ["dono"]);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ preco: 4100, source: "tabela" });
    const v2 = (await listar(org)).versao;
    expect(v2).not.toBe(v1);
    expect(await historico(org)).toHaveLength(2);
    const igual = await gravar(org, "FGV-TEL-45", { ...CORREDICA, preco: 4100, source: "tabela" }, ["dono"]);
    expect(igual.statusCode).toBe(200);
    expect((await listar(org)).versao).toBe(v2);
    expect(await historico(org)).toHaveLength(2);
  });

  it("chapa: preço por espessura; o PUT substitui o item inteiro (espessura que saiu do corpo sai do item)", async () => {
    const org = novaOrg();
    const r = await gravar(org, "ARA-NOG", CHAPA);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toEqual({ ...CHAPA, cor: "#6B4A2F", precos: { 15: 25500, 18: 28900 } });
    const s = await gravar(org, "ARA-NOG", { ...CHAPA, precos: { 18: 29900 } });
    expect(s.statusCode).toBe(200);
    expect((await listar(org)).itens[0]!.precos).toEqual({ 18: 29900 });
    // Sem fita, a chapa recebe o padrão da importação (R$ 2,20 por metro).
    const semFita: Item = { ...CHAPA, ref: "ARA-BRA" }; delete semFita.fita;
    expect((await gravar(org, "ARA-BRA", semFita)).json().fita).toBe(220);
  });

  it("referência em minúsculas no corpo: normalizada e comparada com a do caminho", async () => {
    const org = novaOrg();
    const r = await gravar(org, "FGV-TEL-45", { ...CORREDICA, ref: " fgv-tel-45 " });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().ref).toBe("FGV-TEL-45");
  });

  it("T-SPEC-004-08: ref divergente, sem preço, origem base e demais violações → 422 CATALOGO_ITEM_INVALIDO; nada gravado", async () => {
    const org = novaOrg();
    const semPreco: Item = { ...CORREDICA }; delete semPreco.preco;
    const semFab: Item = { ...CORREDICA }; delete semFab.fab;
    const casos: [string, string, unknown][] = [
      ["ref divergente", "FGV-TEL-45", { ...CORREDICA, ref: "FGV-TEL-50" }],
      ["caminho em minúsculas", "fgv-tel-45", { ...CORREDICA, ref: "fgv-tel-45" }],
      ["sem preço", "FGV-TEL-45", semPreco],
      ["preço zero", "FGV-TEL-45", { ...CORREDICA, preco: 0 }],
      ["preço negativo", "FGV-TEL-45", { ...CORREDICA, preco: -100 }],
      ["preço fracionário", "FGV-TEL-45", { ...CORREDICA, preco: 38.9 }],
      ["preço acima do limite", "FGV-TEL-45", { ...CORREDICA, preco: 100_000_001 }],
      ["origem base", "FGV-TEL-45", { ...CORREDICA, source: "base" }],
      ["origem de conector", "FGV-TEL-45", { ...CORREDICA, source: "conector:Distribuidora X" }],
      ["sem origem", "FGV-TEL-45", { ...CORREDICA, source: undefined }],
      ["sem fabricante", "FGV-TEL-45", semFab],
      ["tipo desconhecido", "FGV-TEL-45", { ...CORREDICA, tipo: "parafuso" }],
      ["cor fora do padrão", "FGV-TEL-45", { ...CORREDICA, cor: "vermelho" }],
      ["textura desconhecida", "FGV-TEL-45", { ...CORREDICA, tex: "fosco" }],
      ["ferragem com preço por espessura", "FGV-TEL-45", { ...CORREDICA, precos: { 18: 100 } }],
      ["ferragem com fita", "FGV-TEL-45", { ...CORREDICA, fita: 100 }],
      ["chapa sem precos", "ARA-NOG", { ...CHAPA, precos: undefined }],
      ["chapa com precos vazio", "ARA-NOG", { ...CHAPA, precos: {} }],
      ["chapa com preço unitário", "ARA-NOG", { ...CHAPA, precos: undefined, preco: 28900 }],
      ["chapa com espessura não numérica", "ARA-NOG", { ...CHAPA, precos: { abc: 100 } }],
      ["chapa com espessura fora de 2–60 mm", "ARA-NOG", { ...CHAPA, precos: { 99: 100 } }],
      ["chapa com espessura repetida", "ARA-NOG", { ...CHAPA, precos: { 6: 100, "06": 200 } }],
      ["chapa com preço zero numa espessura", "ARA-NOG", { ...CHAPA, precos: { 15: 0, 18: 28900 } }],
      ["referência com aspas e SQL", "X'; DROP TABLE ITEM;--", { ...CORREDICA, ref: "X'; DROP TABLE ITEM;--" }],
      ["referência longa demais", "A".repeat(41), { ...CORREDICA, ref: "A".repeat(41) }],
      ["corpo que é lista", "FGV-TEL-45", [CORREDICA]],
      ["corpo vazio", "FGV-TEL-45", {}],
    ];
    for (const [caso, ref, corpo] of casos) invalido(await gravar(org, ref, corpo), caso);
    expect((await listar(org)).itens).toEqual([]);
    expect(await historico(org)).toEqual([]);
  });

  it("T-SPEC-004-09: produção e leitura → 403; sem token ou com token inválido → 401; nada gravado", async () => {
    const org = novaOrg();
    for (const p of ["producao", "leitura"]) {
      const r = await gravar(org, "FGV-TEL-45", CORREDICA, [p]);
      expect(r.statusCode).toBe(403);
      expect(r.json().codigo).toBe("SEM_PERMISSAO");
    }
    for (const authorization of [undefined, "Bearer abc.def.ghi"]) {
      const r = await app.inject({ method: "PUT", url: "/v1/catalogo/itens/FGV-TEL-45", headers: authorization ? { authorization } : {}, payload: CORREDICA });
      expect(r.statusCode).toBe(401);
    }
    expect((await listar(org)).itens).toEqual([]);
  });

  it("isolamento (RLS): a B grava a mesma referência; é item dela, o da A não muda e não aparece para a B", async () => {
    const a = novaOrg(), b = novaOrg();
    expect((await gravar(a, "FGV-TEL-45", CORREDICA)).statusCode).toBe(201);
    expect((await gravar(a, "SO-DA-A", { ...CORREDICA, ref: "SO-DA-A" })).statusCode).toBe(201);
    const r = await gravar(b, "FGV-TEL-45", { ...CORREDICA, preco: 1, tenant_id: tenantDaOrganizacao(a) });
    expect(r.statusCode).toBe(201);   // na B é novo: a chave é por empresa
    expect((await listar(a)).itens.find((i) => i.ref === "FGV-TEL-45")!.preco).toBe(3890);
    expect((await listar(b)).itens.map((i) => i.ref)).toEqual(["FGV-TEL-45"]);
    expect(await historico(a)).toHaveLength(2);
    expect(await historico(b)).toHaveLength(1);
  });

  it("importação regrava o item da IA como tabela (comportamento da importação inalterado)", async () => {
    const org = novaOrg();
    expect((await gravar(org, "FGV-TEL-45", CORREDICA)).statusCode).toBe(201);
    const imp = await app.inject({ method: "POST", url: "/v1/catalogo/importacoes", headers: { authorization: await token(org, ["dono"]) },
      payload: { conteudo: "Código;Descrição;Marca;Tipo;Preço\nFGV-TEL-45;Corrediça telescópica 450 mm;FGV;corrediça;41,00\n", confirmar: true } });
    expect(imp.json()).toMatchObject({ aplicada: true, atualizados: ["FGV-TEL-45"] });
    expect((await listar(org)).itens[0]).toMatchObject({ preco: 4100, source: "tabela" });
  });

  it("corrida: 10 gravações simultâneas da mesma referência → um 201, nove 200, um item, histórico coerente", async () => {
    const org = novaOrg();
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => gravar(org, "FGV-TEL-45", { ...CORREDICA, preco: 3000 + i })));
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
    const { itens } = await listar(org);
    expect(itens).toHaveLength(1);
    const h = await historico(org);
    expect(h).toHaveLength(10);   // preços diferentes: cada gravação muda o item
    expect(h.at(-1)!.item).toEqual(itens[0]);   // o último do histórico é o que ficou
  });

  it("corpo acima de 16 KB → 413, nada gravado", async () => {
    const org = novaOrg();
    const r = await gravar(org, "FGV-TEL-45", { ...CORREDICA, extra: "x".repeat(17 * 1024) });
    expect(r.statusCode).toBe(413);
    expect((await listar(org)).itens).toEqual([]);
  });

  it("campos fora do contrato são descartados (o item é remontado só com os campos conhecidos)", async () => {
    const org = novaOrg();
    const r = await gravar(org, "FGV-TEL-45", { ...CORREDICA, espessuras: [18], fontesDosPrecos: { preco: 1 }, item: { ref: "OUTRA" } });
    expect(r.statusCode, r.body).toBe(201);
    expect(Object.keys(r.json()).sort()).toEqual(["cor", "fab", "nome", "preco", "ref", "source", "tex", "tipo"]);
  });
});

describe("migração 12 (créditos de IA: tipo sugestao)", () => {
  it("um único CHECK no tipo, com nome fixo, que aceita sugestao", async () => {
    const r = await pool.query<{ conname: string; def: string }>(
      `SELECT con.conname, pg_get_constraintdef(con.oid) AS def FROM pg_constraint con
       JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
       WHERE con.conrelid = 'assinatura.consumo_ia'::regclass AND con.contype = 'c' AND att.attname = 'tipo'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.conname).toBe("consumo_ia_tipo_check");
    for (const t of ["geracao", "revisao", "pergunta", "sugestao"]) expect(r.rows[0]!.def).toContain(`'${t}'`);
  });
});
