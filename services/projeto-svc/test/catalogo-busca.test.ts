// F5.5 — POST /interno/catalogo/buscar (SPEC-006 R13, R25; Z42) com Postgres real: catálogo efetivo pontuado como na busca
// de perguntas, preços em centavos, mapa de compatibilidade de cada item, papéis, limites e isolamento entre empresas.
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import pgLib from "pg";
import { CATALOGO_BASE, buscarItem, itemParaCentavos } from "@esquadro/core";
import { autenticadorOidc } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioCatalogo } from "../src/modulos/catalogo/repositorio";
import { criarRepositorioCompatibilidade } from "../src/modulos/catalogo/compatibilidade";
import { criarRepositorioConhecimento } from "../src/modulos/conhecimento/repositorio";
import { melhoresItens } from "../src/modulos/conhecimento/catalogo-busca";
import { termosDaPergunta } from "../src/modulos/conhecimento/texto";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ROTA = "/interno/catalogo/buscar";
let pool: pgLib.Pool;
let app: FastifyInstance;
let token: (org: string, papeis?: string[]) => Promise<string>;
let seq = 0;
const novaOrg = () => `3988560000099${String(++seq).padStart(5, "0")}`;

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
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO });
  app = criarApp({
    config, verificacoes: [],
    catalogo: criarRepositorioCatalogo(pool), compatibilidade: criarRepositorioCompatibilidade(pool), conhecimento: criarRepositorioConhecimento(pool),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

interface ItemBusca {
  ref: string; nome: string; fab: string; tipo: string; precos?: Record<string, number>; preco?: number; fita?: number;
  compatibilidade: { substitutos: { ref: string; nome: string }[]; incompativelCom: { ref: string; nome: string }[]; exige: unknown[] };
}
const chamar = async (org: string, corpo: unknown, papeis?: string[]) =>
  app.inject({ method: "POST", url: ROTA, headers: { authorization: await token(org, papeis) }, payload: corpo as object });
const buscar = async (org: string, corpo: unknown, papeis?: string[]): Promise<ItemBusca[]> => {
  const r = await chamar(org, corpo, papeis);
  expect(r.statusCode, r.body).toBe(200);
  return r.json().itens;
};
const aresta = async (org: string, corpo: object) => {
  const r = await app.inject({ method: "POST", url: "/v1/catalogo/compatibilidade", headers: { authorization: await token(org) }, payload: corpo });
  expect(r.statusCode, r.body).toBe(201);
};
const importar = async (org: string, planilha: string) => {
  const r = await app.inject({ method: "POST", url: "/v1/catalogo/importacoes", headers: { authorization: await token(org, ["dono"]) }, payload: { conteudo: planilha, confirmar: true } });
  expect(r.statusCode, r.body).toBe(200);
};
const problema = (r: LightMyRequestResponse, status: number, codigo: string) => {
  expect(r.statusCode, r.body).toBe(status);
  expect(r.headers["content-type"]).toContain("application/problem+json");
  expect(r.json()).toMatchObject({ status, codigo });
};

describe("POST /interno/catalogo/buscar — resultado", () => {
  it("chapa: preços por espessura e fita em centavos inteiros; ordem e seleção iguais à busca de perguntas", async () => {
    const itens = await buscar(novaOrg(), { termo: "MDF Branco Diamante" });
    const [primeiro] = itens;
    const base = itemParaCentavos(buscarItem(CATALOGO_BASE, "DTX-BRD")!);
    expect(primeiro).toEqual({
      ref: "DTX-BRD", nome: "MDF Branco Diamante", fab: "Duratex", tipo: "chapa", precos: { 15: 25_500, 18: 28_900, 25: 40_500 }, fita: 190,
      compatibilidade: { substitutos: [], incompativelCom: [], exige: [] },
    });
    expect(base.precos).toEqual(primeiro!.precos);
    for (const i of itens) for (const v of [...Object.values(i.precos ?? {}), i.preco, i.fita]) if (v !== undefined) expect(Number.isInteger(v)).toBe(true);
    // Mesmo código da busca de perguntas: a seleção é a de melhoresItens sobre o catálogo efetivo.
    const esperado = melhoresItens(CATALOGO_BASE, termosDaPergunta("MDF Branco Diamante"), 10).map((i) => i.ref);
    expect(itens.map((i) => i.ref)).toEqual(esperado);
  });

  it("ferragem: preço em centavos (preco), sem precos nem fita; resposta determinística", async () => {
    const org = novaOrg();
    const a = await buscar(org, { termo: "dobradiça Blumotion" });
    const b = await buscar(org, { termo: "dobradiça Blumotion" });
    expect(a).toEqual(b);
    const blum = a.find((i) => i.ref === "BLM-71B3550")!;
    expect(blum).toMatchObject({ nome: "Dobradiça Clip top Blumotion 110° reta", fab: "Blum", tipo: "dobradica", preco: 3890 });
    expect(blum.precos).toBeUndefined();
    expect(blum.fita).toBeUndefined();
    expect(a[0]!.ref).toBe("BLM-71B3550");   // maior pontuação primeiro
  });

  it("só pontuação > 0: termo sem correspondência e termo só com palavras vazias devolvem lista vazia", async () => {
    expect(await buscar(novaOrg(), { termo: "zzzxyzzy" })).toEqual([]);
    expect(await buscar(novaOrg(), { termo: "de da do" })).toEqual([]);
    expect(await buscar(novaOrg(), { termo: "&|!():*'" })).toEqual([]);
  });

  it("tipo filtra; limite padrão 10 e máximo 20; limite respeitado", async () => {
    const org = novaOrg();
    const chapas = await buscar(org, { termo: "mdf", tipo: "chapa" });
    expect(chapas.length).toBeGreaterThan(1);
    expect(chapas.every((i) => i.tipo === "chapa")).toBe(true);
    expect(await buscar(org, { termo: "mdf", tipo: "dobradica" })).toEqual([]);
    expect((await buscar(org, { termo: "mdf", limite: 2 }))).toHaveLength(2);
    const muitos = await buscar(org, { termo: "mdf duratex chapa" });
    expect(muitos.length).toBeLessThanOrEqual(10);
    const todos = await buscar(org, { termo: "duratex blum hettich fgvtn mdf dobradiça corrediça", limite: 20 });
    expect(todos.length).toBeLessThanOrEqual(20);
    expect(todos.length).toBeGreaterThan(10);
  });

  it("catálogo efetivo: o item da empresa vence o base com a mesma referência e itens novos aparecem", async () => {
    const org = novaOrg();
    await importar(org, "Código;Descrição;Marca;Tipo;Espessura;Preço\nCP-PUX-ZETA;Puxador zeta cava;Marca Zeta;puxador;;12,34\nBLM-71B3550;Dobradiça Blum da oficina;Blum;dobradiça;;40,01\n");
    const itens = await buscar(org, { termo: "puxador zeta" });
    expect(itens[0]).toMatchObject({ ref: "CP-PUX-ZETA", nome: "Puxador zeta cava", fab: "Marca Zeta", tipo: "puxador", preco: 1234 });
    const blum = (await buscar(org, { termo: "Blumotion oficina" })).filter((i) => i.ref === "BLM-71B3550");
    expect(blum).toHaveLength(1);
    expect(blum[0]).toMatchObject({ nome: "Dobradiça Blum da oficina", preco: 4001 });
    // Outra empresa não vê o item da primeira e continua com o preço do base.
    expect((await buscar(novaOrg(), { termo: "puxador zeta" })).map((i) => i.ref)).not.toContain("CP-PUX-ZETA");
    expect((await buscar(novaOrg(), { termo: "Blumotion" })).find((i) => i.ref === "BLM-71B3550")).toMatchObject({ preco: 3890 });
  });

  it("compatibilidade: substitutos, incompatíveis (simétrico) e exigências com os nomes; só da própria empresa", async () => {
    const A = novaOrg(), B = novaOrg();
    await aresta(A, { tipo: "substitui", de: "BLM-71B3550", para: "HTT-8645I", nota: "mesma furação" });
    await aresta(A, { tipo: "substitui", de: "BLM-71B3550", para: "FGV-DOB35-AMT" });
    await aresta(A, { tipo: "incompativel_com", de: "BLM-71B3550", para: "DTX-PTX" });
    await aresta(A, { tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 15, max: 19 } });
    const blum = (await buscar(A, { termo: "Blumotion" })).find((i) => i.ref === "BLM-71B3550")!;
    expect(blum.compatibilidade).toEqual({
      substitutos: [
        { ref: "HTT-8645I", nome: "Dobradiça Sensys 8645i 110° com amortecedor" },
        { ref: "FGV-DOB35-AMT", nome: "Dobradiça caneco 35 mm com amortecedor" },
      ],
      incompativelCom: [{ ref: "DTX-PTX", nome: "MDF Preto Texturizado" }],
      exige: [{ tipo: "espessura_porta", min: 15, max: 19 }],
    });
    expect(JSON.stringify(blum)).not.toContain("mesma furação");   // a nota é texto livre da empresa: não vai na resposta
    // A incompatibilidade é simétrica; o substituto não: HTT-8645I não lista o BLM como substituto.
    const preto = (await buscar(A, { termo: "MDF Preto Texturizado" })).find((i) => i.ref === "DTX-PTX")!;
    expect(preto.compatibilidade.incompativelCom).toEqual([{ ref: "BLM-71B3550", nome: "Dobradiça Clip top Blumotion 110° reta" }]);
    const sensys = (await buscar(A, { termo: "Sensys 8645i" })).find((i) => i.ref === "HTT-8645I")!;
    expect(sensys.compatibilidade.substitutos).toEqual([]);
    // A empresa B busca o mesmo item: nenhuma aresta da A (RLS).
    const daB = (await buscar(B, { termo: "Blumotion" })).find((i) => i.ref === "BLM-71B3550")!;
    expect(daB.compatibilidade).toEqual({ substitutos: [], incompativelCom: [], exige: [] });
  });

  it("aresta cujo item saiu do catálogo não aparece", async () => {
    const org = novaOrg();
    await importar(org, "Código;Descrição;Marca;Tipo;Espessura;Preço\nCP-CORR-Y;Corrediça ípsilon;Marca;corrediça;;30,00\n");
    await aresta(org, { tipo: "substitui", de: "FGV-TEL-45", para: "CP-CORR-Y" });
    const antes = (await buscar(org, { termo: "corrediça telescópica" })).find((i) => i.ref === "FGV-TEL-45")!;
    expect(antes.compatibilidade.substitutos).toEqual([{ ref: "CP-CORR-Y", nome: "Corrediça ípsilon" }]);
    await app.inject({ method: "DELETE", url: "/v1/catalogo/itens/CP-CORR-Y", headers: { authorization: await token(org, ["dono"]) } });
    const depois = (await buscar(org, { termo: "corrediça telescópica" })).find((i) => i.ref === "FGV-TEL-45")!;
    expect(depois.compatibilidade.substitutos).toEqual([]);
  });
});

describe("POST /interno/catalogo/buscar — papéis, autenticação e limites", () => {
  it("todos os papéis leem o catálogo", async () => {
    for (const papeis of [["dono"], ["projetista"], ["producao"], ["leitura"]]) {
      expect((await buscar(novaOrg(), { termo: "dobradiça" }, papeis)).length, papeis.join()).toBeGreaterThan(0);
    }
  });

  it("sem papel nenhum: 403 SEM_PERMISSAO", async () => {
    problema(await chamar(novaOrg(), { termo: "dobradiça" }, []), 403, "SEM_PERMISSAO");
  });

  it("sem token ou com token inválido: 401 antes de ler o corpo", async () => {
    const sem = await app.inject({ method: "POST", url: ROTA, payload: { termo: "dobradiça" } });
    problema(sem, 401, "NAO_AUTENTICADO");
    expect(sem.headers["www-authenticate"]).toContain("Bearer");
    problema(await app.inject({ method: "POST", url: ROTA, headers: { authorization: "Bearer x.y.z" }, payload: "{" }), 401, "NAO_AUTENTICADO");
  });

  it("corpo fora do formato: 422 REQUISICAO_INVALIDA", async () => {
    const org = novaOrg();
    for (const corpo of [
      {}, { termo: "a" }, { termo: "x".repeat(101) }, { termo: 5 }, { termo: "mdf", tipo: "geladeira" }, { termo: "mdf", limite: 0 },
      { termo: "mdf", limite: 21 }, { termo: "mdf", limite: 1.5 },
    ]) problema(await chamar(org, corpo), 422, "REQUISICAO_INVALIDA");
    expect((await chamar(org, { termo: "mdf", extra: 1 })).statusCode).toBe(200);   // campo desconhecido é ignorado
  });

  it("corpo acima de 4 KB: 413; só aceita POST e não existe sob /v1", async () => {
    const org = novaOrg();
    expect((await chamar(org, { termo: "mdf", lixo: "x".repeat(5000) })).statusCode).toBe(413);
    expect((await app.inject({ method: "GET", url: ROTA, headers: { authorization: await token(org) } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/v1/catalogo/buscar", headers: { authorization: await token(org) }, payload: { termo: "mdf" } })).statusCode).toBe(404);
  });

  it("não grava nada: o catálogo e o mapa da empresa ficam como estavam", async () => {
    const org = novaOrg();
    const lido = async () => {
      const h = { authorization: await token(org) };
      return [(await app.inject({ method: "GET", url: "/v1/catalogo/itens", headers: h })).body, (await app.inject({ method: "GET", url: "/v1/catalogo/compatibilidade", headers: h })).body];
    };
    const antes = await lido();
    await buscar(org, { termo: "dobradiça" });
    expect(await lido()).toEqual(antes);
  });
});
