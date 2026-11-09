// F3.1 — orçamentos emitidos imutáveis (SPEC-003 R5/R13/R14, RF-034) com Postgres real.
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import pgLib from "pg";
import { CATALOGO_BASE, buscarItem, criarModulo, normalizarProjeto, verificarOrcamento, type ItemCatalogo } from "@esquadro/core";
import { autenticadorOidc, tenantDaOrganizacao } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioProjetos } from "../src/adapters/out/db/repositorio-projetos";
import { criarRepositorioCatalogo } from "../src/modulos/catalogo/repositorio";
import { criarRepositorioComercial } from "../src/modulos/comercial/repositorio";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ORG_A = "398856000000000201", ORG_B = "398856000000000202";
let pool: pgLib.Pool;
let app: FastifyInstance;
let relogio = Date.UTC(2026, 10, 9, 15);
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
    projetos: criarRepositorioProjetos(pool), catalogo: criarRepositorioCatalogo(pool), comercial: criarRepositorioComercial(pool),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

let n = 0;
async function criarProjeto(org = ORG_A, mexer?: (p: ReturnType<typeof normalizarProjeto>) => void) {
  let k = 0;
  const p = normalizarProjeto({ id: `orc-${++n}`, name: "Cozinha Silva", client: { name: "Maria" },
    modules: [criarModulo("balcao", { x: 0 }, () => `m${n}-${++k}`), criarModulo("aereo", { x: 0 }, () => `m${n}-${++k}`)] }, () => `m${n}-${++k}`);
  mexer?.(p);
  const r = await app.inject({ method: "POST", url: "/v1/projetos", headers: { authorization: await token(org) }, payload: { projeto: p } });
  expect(r.statusCode).toBe(201);
  return { id: p.id, rev: r.json().rev as number, projeto: p };
}
const emitir = async (projetoId: string, rev: number, org = ORG_A, papeis?: string[]) =>
  app.inject({ method: "POST", url: "/v1/orcamentos", headers: { authorization: await token(org, papeis) }, payload: { projetoId, rev } });
const obter = async (id: string, org = ORG_A, papeis?: string[]) =>
  app.inject({ method: "GET", url: `/v1/orcamentos/${id}`, headers: { authorization: await token(org, papeis) } });

describe("emissão (R13)", () => {
  it("emite v1 congelada: 201, Location, total em centavos; leitura traz foto, hash e trilha de eventos", async () => {
    const p = await criarProjeto();
    const r = await emitir(p.id, p.rev);
    expect(r.statusCode).toBe(201);
    expect(r.headers.location).toBe(`/v1/orcamentos/${r.json().id}`);
    expect(r.json()).toMatchObject({ versao: 1, projetoRev: p.rev, status: "emitido", emitidoPor: `u-${ORG_A}` });
    expect(Number.isInteger(r.json().total) && r.json().total > 0).toBe(true);
    const o = (await obter(r.json().id)).json();
    expect(o.eventos.map((e: { tipo: string }) => e.tipo)).toEqual(["emitido"]);
    expect(o.snapshot.projeto.client.name).toBe("Maria");
    expect(verificarOrcamento(o.snapshot, o.hash)).toEqual({ ok: true });   // a foto sobrevive ao jsonb e recalcula igual
  });

  it("nova emissão vira v2; a v1 passa a 'substituído' (cálculo na leitura, nada é regravado)", async () => {
    const p = await criarProjeto();
    const v1 = (await emitir(p.id, p.rev)).json();
    const v2 = (await emitir(p.id, p.rev)).json();
    expect(v2.versao).toBe(2);
    const lista = (await app.inject({ method: "GET", url: `/v1/projetos/${p.id}/orcamentos`, headers: { authorization: await token(ORG_A) } })).json().itens;
    expect(lista.map((o: { versao: number; status: string }) => [o.versao, o.status])).toEqual([[2, "emitido"], [1, "substituido"]]);
    expect((await obter(v1.id)).json().status).toBe("substituido");
  });

  it("5 emissões simultâneas do mesmo projeto: v1…v5, sem buraco nem repetição", async () => {
    const p = await criarProjeto();
    const rs = await Promise.all(Array.from({ length: 5 }, () => emitir(p.id, p.rev)));
    expect(rs.every((r) => r.statusCode === 201)).toBe(true);
    expect(rs.map((r) => r.json().versao).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("revisão diferente da atual: 409 com a revisão atual (o orçamento nunca sai de outra versão do projeto)", async () => {
    const p = await criarProjeto();
    const r = await emitir(p.id, p.rev + 1);
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ codigo: "PROJETO_REVISAO_DIFERENTE", revAtual: p.rev });
  });

  it("R5: item inexistente no catálogo bloqueia com 422 e diz qual", async () => {
    const p = await criarProjeto(ORG_A, (x) => { x.modules[0]!.mat = "NAO-EXISTE"; });
    const r = await emitir(p.id, p.rev);
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ codigo: "ORC_ITEM_SEM_PRECO", refs: ["NAO-EXISTE"] });
  });

  it("peça maior que a chapa: 422 ORC_PLANO_COM_SOBRA (o editor já avisa que não pode emitir)", async () => {
    const p = await criarProjeto(ORG_A, (x) => { x.settings = { ...x.settings, sheetL: 600, sheetW: 400 }; });
    const r = await emitir(p.id, p.rev);
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ codigo: "ORC_PLANO_COM_SOBRA" });
    expect(r.json().pecas.length).toBeGreaterThan(0);
  });

  it("usa o catálogo da EMPRESA: o preço próprio da chapa muda o total", async () => {
    const org = "398856000000000299";
    const p = await criarProjeto(org);
    const antes = (await emitir(p.id, p.rev, org)).json().total;
    const base = buscarItem(CATALOGO_BASE, p.projeto.modules[0]!.mat)!;
    const caro: ItemCatalogo = { ...base, precos: Object.fromEntries(Object.keys(base.precos!).map((k) => [k, base.precos![+k]! * 3])) };
    const conteudo = JSON.stringify(Object.entries(caro.precos!).map(([esp, preco]) => ({ ref: caro.ref, nome: caro.nome, fab: caro.fab, tipo: caro.tipo, esp, preco, cor: caro.cor, tex: caro.tex })));
    const imp = await app.inject({ method: "POST", url: "/v1/catalogo/importacoes", headers: { authorization: await token(org) }, payload: { conteudo, confirmar: true } });
    expect(imp.statusCode).toBe(200);
    expect((await emitir(p.id, p.rev, org)).json().total).toBeGreaterThan(antes);
  });
});

describe("validade (R14)", () => {
  it("passou da validade sem decisão do cliente: 'expirado' (calculado, sem job)", async () => {
    const p = await criarProjeto();
    const o = (await emitir(p.id, p.rev)).json();
    const antes = relogio;
    relogio = new Date(o.validoAte).getTime() + 1000;
    try { expect((await obter(o.id)).json().status).toBe("expirado"); }
    finally { relogio = antes; }
  });
});

describe("autenticação antes de ler o corpo", () => {
  it("sem login, corpo inválido ou enorme: 401 em todas as rotas de escrita (o servidor nem processa o corpo)", async () => {
    const grande = "x".repeat(1_000_000);
    for (const [url, payload] of [["/v1/orcamentos", {}], ["/v1/projetos", { lixo: 1 }], ["/v1/catalogo/importacoes", { conteudo: grande }]] as const) {
      const r = await app.inject({ method: "POST", url, payload });
      expect(r.statusCode, url).toBe(401);
      expect(r.json()).toMatchObject({ codigo: "NAO_AUTENTICADO" });
    }
  });
});

describe("isolamento e papéis", () => {
  it("outra empresa: não emite sobre o projeto (404) nem lê o orçamento (404)", async () => {
    const p = await criarProjeto();
    const o = (await emitir(p.id, p.rev)).json();
    expect((await emitir(p.id, p.rev, ORG_B)).statusCode).toBe(404);
    expect((await obter(o.id, ORG_B)).statusCode).toBe(404);
  });

  it("produção e leitura não emitem nem leem orçamentos (dados do cliente e preços); sem token: 401", async () => {
    const p = await criarProjeto();
    const o = (await emitir(p.id, p.rev)).json();
    for (const papel of ["producao", "leitura"]) {
      expect((await emitir(p.id, p.rev, ORG_A, [papel])).statusCode).toBe(403);
      expect((await obter(o.id, ORG_A, [papel])).statusCode).toBe(403);
    }
    expect((await app.inject({ method: "GET", url: `/v1/orcamentos/${o.id}` })).statusCode).toBe(401);
  });
});

describe("imutabilidade garantida pelo banco", () => {
  it("a aplicação não consegue alterar nem apagar orçamentos nem eventos", async () => {
    const p = await criarProjeto();
    const o = (await emitir(p.id, p.rev)).json();
    const c = await pool.connect();
    try {
      for (const sql of ["UPDATE comercial.orcamento SET total_centavos = 1 WHERE id = $1", "DELETE FROM comercial.orcamento WHERE id = $1",
        "UPDATE comercial.orcamento_evento SET tipo = 'aprovado' WHERE orcamento_id = $1", "DELETE FROM comercial.orcamento_evento WHERE orcamento_id = $1"]) {
        // Com a empresa certa definida: a recusa tem de vir da FALTA DE PERMISSÃO, não do RLS.
        await c.query("BEGIN");
        try {
          await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(ORG_A)]);
          await expect(c.query(sql, [o.id])).rejects.toThrow(/permission denied/);
        } finally {
          await c.query("ROLLBACK");   // nunca devolver ao pool uma conexão com transação abortada
        }
      }
    } finally { c.release(); }
  });

  it("foto adulterada direto no banco (pelo dono) não é servida: 500 ORC_INTEGRIDADE", async () => {
    const p = await criarProjeto();
    const o = (await emitir(p.id, p.rev)).json();
    const dono = new pgLib.Client({ connectionString: inject("urlDono") });
    await dono.connect();
    try {
      await dono.query("ALTER TABLE comercial.orcamento DISABLE ROW LEVEL SECURITY");
      await dono.query("UPDATE comercial.orcamento SET snapshot = jsonb_set(snapshot, '{resultado,total}', '1') WHERE id = $1", [o.id]);
      await dono.query("ALTER TABLE comercial.orcamento ENABLE ROW LEVEL SECURITY");
    } finally { await dono.end(); }
    const r = await obter(o.id);
    expect(r.statusCode).toBe(500);
    expect(r.json()).toMatchObject({ codigo: "ORC_INTEGRIDADE" });
  });
});
