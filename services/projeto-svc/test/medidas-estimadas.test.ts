// F5.7 — medidas estimadas por fotos bloqueiam a emissão (SPEC-006 R27 item 4; SPEC-003 R13 v1.3; Z44; ADR-0028)
// com Postgres real. T-SPEC-006-34 e T-SPEC-006-35.
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import fc from "fast-check";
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

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ORG_A = "398856000000000601", ORG_B = "398856000000000602";
let pool: pgLib.Pool;
let app: FastifyInstance;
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
    config, verificacoes: [], agora: () => Date.UTC(2026, 11, 3, 15),
    projetos: criarRepositorioProjetos(pool), catalogo: criarRepositorioCatalogo(pool), comercial: criarRepositorioComercial(pool),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

let n = 0, seq = 0;
/** Cria o projeto; `marca` undefined = projeto antigo, sem o campo. */
async function criarProjeto(org = ORG_A, marca?: boolean) {
  let k = 0;
  const p = normalizarProjeto({ id: `me-${++n}`, name: "Cozinha por fotos", client: { name: "Maria" },
    modules: [criarModulo("balcao", { x: 0 }, () => `me${n}-${++k}`), criarModulo("aereo", { x: 0 }, () => `me${n}-${++k}`)] }, () => `me${n}-${++k}`);
  if (marca !== undefined) p.room = { ...p.room, medidasEstimadas: marca };
  const r = await app.inject({ method: "POST", url: "/v1/projetos", headers: { authorization: await token(org) }, payload: { projeto: p } });
  expect(r.statusCode, r.body).toBe(201);
  return { id: p.id, rev: r.json().rev as number };
}
const operar = async (id: string, campos: Record<string, unknown>, org = ORG_A, papeis?: string[]) =>
  app.inject({ method: "POST", url: `/v1/projetos/${id}/operacoes`, headers: { authorization: await token(org, papeis) },
    payload: { dispositivoId: "disp-me", operacoes: [{ seq: ++seq, comando: { t: "ambiente.alterar", campos } }] } });
const emitir = async (projetoId: string, rev: number, org = ORG_A, papeis?: string[]) =>
  app.inject({ method: "POST", url: "/v1/orcamentos", headers: { authorization: await token(org, papeis) }, payload: { projetoId, rev } });
const lerProjeto = async (id: string, org = ORG_A) =>
  (await app.inject({ method: "GET", url: `/v1/projetos/${id}`, headers: { authorization: await token(org) } })).json();
/** Orçamentos gravados do projeto, contados direto no banco com o tenant da empresa (RLS). */
async function orcamentosNoBanco(projetoId: string, org = ORG_A) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
    const o = await c.query("SELECT 1 FROM comercial.orcamento WHERE projeto_id = $1", [projetoId]);
    const e = await c.query("SELECT 1 FROM comercial.orcamento_evento e JOIN comercial.orcamento o ON o.id = e.orcamento_id WHERE o.projeto_id = $1", [projetoId]);
    return o.rowCount! + e.rowCount!;
  } finally { await c.query("ROLLBACK"); c.release(); }
}

const ESPERADO = {
  status: 422, codigo: "PROJETO_MEDIDAS_ESTIMADAS", type: "https://esquadro.app/erros/PROJETO_MEDIDAS_ESTIMADAS",
  title: "As medidas do ambiente foram estimadas por fotos. Confira na obra antes de emitir.",
};

describe("Z44 na emissão (POST /v1/orcamentos)", () => {
  it("T-SPEC-006-34: rascunho aplicado por ambiente.alterar → 422 PROJETO_MEDIDAS_ESTIMADAS e nada gravado (nenhuma versão consumida)", async () => {
    const p = await criarProjeto();
    const op = await operar(p.id, { w: 3900, d: 2400, h: 2700, medidasEstimadas: true });
    expect(op.json()).toMatchObject({ aplicadas: 1, rejeitadas: [] });
    const rev = op.json().rev as number;
    expect((await lerProjeto(p.id)).projeto.room).toMatchObject({ w: 3900, medidasEstimadas: true });   // preservado na gravação

    for (const papeis of [["dono"], ["projetista"]]) {
      const r = await emitir(p.id, rev, ORG_A, papeis);
      expect(r.statusCode).toBe(422);
      expect(r.headers["content-type"]).toContain("application/problem+json");
      expect(r.json()).toMatchObject(ESPERADO);
    }
    expect(await orcamentosNoBanco(p.id)).toBe(0);

    // T-SPEC-006-35: "Conferi as medidas na obra" → revisão nova, com o autor; emite como v1 (nenhuma versão foi gasta).
    const conferido = await operar(p.id, { medidasEstimadas: false }, ORG_A, ["projetista"]);
    expect(conferido.json()).toMatchObject({ rev: rev + 1, aplicadas: 1 });
    const revisoes = (await app.inject({ method: "GET", url: `/v1/projetos/${p.id}/revisoes`, headers: { authorization: await token(ORG_A) } })).json().itens;
    expect(revisoes[0]).toMatchObject({ rev: rev + 1, autor: `u-${ORG_A}` });
    expect((await lerProjeto(p.id)).projeto.room.medidasEstimadas).toBe(false);
    const ok = await emitir(p.id, rev + 1);
    expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json()).toMatchObject({ versao: 1, projetoRev: rev + 1 });
    // A revisão antiga, com a marca, continua sem orçamento (e agora é uma revisão diferente da atual).
    expect((await emitir(p.id, rev)).statusCode).toBe(409);
  });

  it("projeto antigo, sem o campo, ou com a marca false → emite como antes", async () => {
    for (const marca of [undefined, false]) {
      const p = await criarProjeto(ORG_A, marca);
      const r = await emitir(p.id, p.rev);
      expect(r.statusCode, r.body).toBe(201);
    }
  });

  it("projeto gravado inteiro (POST/PUT) com a marca também é recusado; revisão errada continua 409 antes do 422", async () => {
    const p = await criarProjeto(ORG_A, true);
    expect((await emitir(p.id, p.rev)).json()).toMatchObject(ESPERADO);
    expect((await emitir(p.id, p.rev + 1)).statusCode).toBe(409);
    expect(await orcamentosNoBanco(p.id)).toBe(0);
  });

  it("valor não booleano é recusado na operação (VALOR_INVALIDO) e no documento inteiro (422 REQUISICAO_INVALIDA); a marca não muda", async () => {
    const p = await criarProjeto(ORG_A, true);
    for (const ruim of ["false", 0, null, {}]) {
      const r = await operar(p.id, { medidasEstimadas: ruim });
      expect(r.json().aplicadas).toBe(0);
      expect(r.json().rejeitadas[0].violacoes[0]).toMatchObject({ campo: "medidasEstimadas", codigo: "VALOR_INVALIDO" });
    }
    expect((await lerProjeto(p.id)).projeto.room.medidasEstimadas).toBe(true);
    const doc = (await lerProjeto(p.id)).projeto;
    const put = await app.inject({ method: "PUT", url: `/v1/projetos/${p.id}`, headers: { authorization: await token(ORG_A), "if-match": `"${p.rev}"` },
      payload: { projeto: { ...doc, room: { ...doc.room, medidasEstimadas: "não" } } } });
    expect(put.json()).toMatchObject({ status: 422, codigo: "REQUISICAO_INVALIDA" });
    expect((await emitir(p.id, p.rev)).json()).toMatchObject(ESPERADO);
  });

  it("isolamento: outra empresa não emite nem desliga a marca do projeto (404); a produção não desliga (403)", async () => {
    const p = await criarProjeto(ORG_A, true);
    expect((await emitir(p.id, p.rev, ORG_B)).statusCode).toBe(404);
    expect((await operar(p.id, { medidasEstimadas: false }, ORG_B)).statusCode).toBe(404);
    expect((await operar(p.id, { medidasEstimadas: false }, ORG_A, ["producao"])).statusCode).toBe(403);
    expect((await lerProjeto(p.id)).projeto.room.medidasEstimadas).toBe(true);
    // O mesmo id na empresa B é outro projeto, sem a marca: emite lá sem afetar o da A.
    const naB = await app.inject({ method: "POST", url: "/v1/projetos", headers: { authorization: await token(ORG_B) },
      payload: { projeto: normalizarProjeto({ id: p.id, name: "Outro", modules: [criarModulo("balcao", { x: 0 }, () => "b-1")] }, () => "b-2") } });
    expect(naB.statusCode).toBe(201);
    expect((await emitir(p.id, naB.json().rev, ORG_B)).statusCode).toBe(201);
    expect((await emitir(p.id, p.rev, ORG_A)).json()).toMatchObject(ESPERADO);
    expect(await orcamentosNoBanco(p.id, ORG_A)).toBe(0);
  });

  it("Z44 (propriedade): sequências aleatórias de ambiente.alterar — emissão recusada ⇔ a marca está ligada na revisão", async () => {
    await fc.assert(fc.asyncProperty(
      fc.option(fc.boolean(), { nil: undefined }),
      fc.array(fc.record({ medidasEstimadas: fc.option(fc.boolean(), { nil: undefined }), w: fc.option(fc.integer({ min: 1500, max: 6000 }), { nil: undefined }) }),
        { minLength: 1, maxLength: 4 }),
      async (inicial, passos) => {
        const p = await criarProjeto(ORG_A, inicial);
        let marca = inicial === true, rev = p.rev;
        for (const passo of passos) {
          const campos = Object.fromEntries(Object.entries(passo).filter(([, v]) => v !== undefined));
          if (!Object.keys(campos).length) continue;
          const r = await operar(p.id, campos);
          expect(r.json().aplicadas).toBe(1);
          rev = r.json().rev;
          if (passo.medidasEstimadas !== undefined) marca = passo.medidasEstimadas;
        }
        const r = await emitir(p.id, rev);
        if (marca) {
          expect(r.json()).toMatchObject(ESPERADO);
          expect(await orcamentosNoBanco(p.id)).toBe(0);
        } else expect(r.statusCode, r.body).toBe(201);
      }), { numRuns: 15 });
  });
});
