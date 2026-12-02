// SPEC-006 R13/R25 (F5.5, Z42): rota interna de simulação para o servidor MCP, chamada só pelo ia-svc com o token do usuário.
// Só lê e calcula: nunca grava. Fonte falsa no padrão de revisao.test.ts; o teste de "só GET" usa o adaptador HTTP real com fetch falso.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import {
  CATALOGO_BASE, buscarItem, catalogoEfetivo, consolidar, criarModulo, itemParaCentavos, normalizarProjeto,
  type Aresta, type ItemCatalogoCentavos, type ProjetoNormalizado, type TipoModulo,
} from "@esquadro/core";
import { autenticadorOidc } from "@esquadro/identidade";
import type { FastifyInstance } from "fastify";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { criarServicoExportacao, type FonteProjetos } from "../src/application/exportacao";
import { criarServicoValidacao } from "../src/application/validacao";
import { criarServicoRevisao } from "../src/application/revisao";
import { criarServicoSimulacao } from "../src/application/simulacao";
import { criarFonteProjetoSvc } from "../src/adapters/out/projeto-svc";

const ISSUER = "https://auth.exemplo.com", PROJETO_ZITADEL = "398864433880760367", ORG = "398856000000000001";
const APP_URL = "https://marcenaria.exemplo.com";
const ROTA = "/interno/engenharia/simular";
const ID = "8c1f6e0a-1b2c-4d3e-8f40-5a6b7c8d9e01";
const ID_OUTRA_EMPRESA = "8c1f6e0a-1b2c-4d3e-8f40-5a6b7c8d9e02";
const ID_QUEBRADO = "8c1f6e0a-1b2c-4d3e-8f40-5a6b7c8d9e03";
const ID_COM_SOBRA = "8c1f6e0a-1b2c-4d3e-8f40-5a6b7c8d9e04";

let n = 0;
const gid = () => `m${++n}`;
const modulo = (tipo: TipoModulo, over: Record<string, unknown> = {}) => criarModulo(tipo, over, gid);

function projeto(id: string, nome: string, extra: Partial<ProjetoNormalizado> = {}): ProjetoNormalizado {
  return normalizarProjeto({
    id, name: nome, client: { name: "Maria Silva", phone: "(11) 99999-0000", addr: "Rua A, 1" },
    modules: [modulo("balcao", { x: 0, h: 700 }), modulo("aereo", { x: 0 }), modulo("gaveteiro", { x: 800 })],
    ...extra,
  }, gid);
}

const projetos = new Map<string, { rev: number; projeto: ProjetoNormalizado }>();
let catalogoDaEmpresa: ItemCatalogoCentavos[] = [];
let arestasDaEmpresa: unknown[] = [];
let fonteFora = false;
const tokens: string[] = [];
const fonte: FonteProjetos = {
  obter: async (pid, authorization) => { tokens.push(authorization); if (fonteFora) throw new Error("projeto-svc fora do ar"); return projetos.get(pid) ?? null; },
  catalogo: async (authorization) => { tokens.push(authorization); if (fonteFora) throw new Error("projeto-svc fora do ar"); return catalogoDaEmpresa; },
  compatibilidade: async (authorization) => { tokens.push(authorization); return arestasDaEmpresa as Aresta[]; },
  orcamento: async () => null,
  baseProducao: async () => null,
  empresa: async () => null,
  logoEmpresa: async () => null,
};

let app: FastifyInstance;
let assinar: (papeis: string[]) => Promise<string>;

beforeAll(async () => {
  projetos.set(ID, { rev: 7, projeto: projeto(ID, "Cozinha Silva") });
  projetos.set(ID_QUEBRADO, {
    rev: 2,
    projeto: projeto(ID_QUEBRADO, "Quebrado", { modules: [modulo("balcao", { ov: { "lat-e": { ops: 5 } } })] }),
  });
  projetos.set(ID_COM_SOBRA, {
    rev: 1,
    projeto: projeto(ID_COM_SOBRA, "Com sobra", { modules: [modulo("balcao")], settings: { sheetL: 600, sheetW: 500 } as ProjetoNormalizado["settings"] }),
  });

  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  assinar = (papeis) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": ORG,
    [`urn:zitadel:iam:org:project:${PROJETO_ZITADEL}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [ORG]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject("u1").setIssuer(ISSUER).setAudience(PROJETO_ZITADEL).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO_ZITADEL, APP_URL });
  app = criarApp({
    config,
    autenticar: autenticadorOidc({ ...config.oidc, chaves: createLocalJWKSet({ keys: [jwk] }) }),
    gerar: criarServicoExportacao({ fonte, appUrl: APP_URL }),
    validar: criarServicoValidacao({ fonte }),
    revisar: criarServicoRevisao({ fonte }),
    simular: criarServicoSimulacao({ fonte }),
  });
});
afterAll(() => app.close());

const simular = async (corpo: unknown, papeis = ["projetista"], url = ROTA) => app.inject({
  method: "POST", url, headers: { authorization: await assinar(papeis), "content-type": "application/json" },
  payload: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
});

describe("POST /interno/engenharia/simular — resposta", () => {
  it("projeto salvo: corte, orçamento e revisão no formato combinado, coerentes com o core", async () => {
    const r = await simular({ projetoId: ID }, ["dono"]);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("application/json");
    const j = r.json();
    expect(j.projeto).toEqual({ id: ID, nome: "Cozinha Silva", revisao: 7 });
    expect(Object.keys(j).sort()).toEqual(["corte", "orcamento", "projeto", "revisao"]);

    const esperado = consolidar(projetos.get(ID)!.projeto, { catalogo: catalogoEfetivo([]) });
    expect(j.corte.pecas).toBe(esperado.parts.length);
    expect(j.corte.totalChapas).toBe(esperado.cut.reduce((a, g) => a + g.resultado.sheets.length, 0));
    expect(j.corte.totalChapas).toBeGreaterThan(0);
    expect(j.corte.temSobra).toBe(false);
    expect(j.corte.chapas).toHaveLength(esperado.cut.length);
    for (const c of j.corte.chapas) {
      expect(c).toEqual({ material: expect.any(String), nome: expect.any(String), espessura: expect.any(Number), quantidade: expect.any(Number), aproveitamento: expect.any(Number) });
      expect(Number.isInteger(c.quantidade)).toBe(true);
      expect(c.aproveitamento).toBeGreaterThan(0);
      expect(c.aproveitamento).toBeLessThanOrEqual(1);
      expect(Math.round(c.aproveitamento * 1000)).toBe(c.aproveitamento * 1000);   // três casas
    }
    expect(Math.round(j.corte.metrosFita * 10)).toBe(j.corte.metrosFita * 10);   // uma casa
    expect(j.corte.metrosFita).toBeGreaterThan(0);
    for (const x of j.corte.retalhos) expect(x).toEqual({ material: expect.any(String), espessura: expect.any(Number), comprimento: expect.any(Number), largura: expect.any(Number) });

    expect(j.orcamento.totalCentavos).toBe(esperado.centavos.total);
    expect(Number.isInteger(j.orcamento.totalCentavos)).toBe(true);
    expect(j.orcamento.grupos.map((g: { grupo: string }) => g.grupo)).toEqual(["Chapas", "Fita de borda", "Ferragens", "Mão de obra", "Instalação", "Frete"]);
    for (const g of j.orcamento.grupos) expect(Number.isInteger(g.centavos)).toBe(true);
    expect(j.orcamento.grupos[0].centavos).toBeGreaterThan(0);
    expect(j.orcamento.config).toEqual({
      margem: esperado.config.margem, impostos: esperado.config.impostos, descontoVista: esperado.config.descontoVista,
      parcelas: esperado.config.parcelas, validade: esperado.config.validade,
    });

    expect(Array.isArray(j.revisao)).toBe(true);
    expect(j.revisao).toContainEqual(expect.objectContaining({ codigo: "REV_ALTURA_BANCADA", origem: "regra", moduloId: expect.any(String) }));
  });

  it("deterministica e sem dados do cliente final na resposta", async () => {
    const a = await simular({ projetoId: ID }, ["projetista"]);
    const b = await simular({ projetoId: ID }, ["projetista"]);
    expect(a.body).toBe(b.body);
    expect(a.body).not.toContain("Maria Silva");
    expect(a.body).not.toContain("99999");
  });

  it("usa o catálogo efetivo da empresa (preço e nome do material) e repassa o token do usuário", async () => {
    const antes = (await simular({ projetoId: ID }, ["dono"])).json();
    const base = buscarItem(CATALOGO_BASE, "DTX-BRD")!;
    catalogoDaEmpresa = [itemParaCentavos({ ...base, nome: "Branco da Marcenaria", precos: Object.fromEntries(Object.keys(base.precos!).map((k) => [k, 9999])) })];
    tokens.length = 0;
    try {
      const token = await assinar(["dono"]);
      const r = await app.inject({ method: "POST", url: ROTA, headers: { authorization: token, "content-type": "application/json" }, payload: JSON.stringify({ projetoId: ID }) });
      const j = r.json();
      expect(j.orcamento.totalCentavos).toBeGreaterThan(antes.orcamento.totalCentavos);
      expect(j.corte.chapas.map((c: { nome: string }) => c.nome)).toContain("Branco da Marcenaria");
      expect(tokens).toHaveLength(3);   // projeto, catálogo e mapa
      for (const t of tokens) expect(t).toBe(token);
    } finally {
      catalogoDaEmpresa = [];
    }
  });

  it("peça maior que a chapa: 200 com corte.temSobra (quem chama decide o que fazer)", async () => {
    const r = await simular({ projetoId: ID_COM_SOBRA });
    expect(r.statusCode).toBe(200);
    expect(r.json().corte.temSobra).toBe(true);
  });
});

describe("POST /interno/engenharia/simular — papéis (o orçamento só sai para quem vê valores)", () => {
  it("dono e projetista recebem o orçamento; produção e leitura recebem orcamento: null e o resto igual", async () => {
    const completo = (await simular({ projetoId: ID }, ["dono"])).json();
    for (const papeis of [["projetista"], ["dono", "leitura"]]) {
      expect((await simular({ projetoId: ID }, papeis)).json().orcamento).not.toBeNull();
    }
    for (const papeis of [["producao"], ["leitura"]]) {
      const r = await simular({ projetoId: ID }, papeis);
      expect(r.statusCode).toBe(200);
      const j = r.json();
      expect(j.orcamento).toBeNull();
      expect(j.corte).toEqual(completo.corte);
      expect(j.revisao).toEqual(completo.revisao);
      expect(r.body).not.toContain("totalCentavos");
    }
  });

  it("sem papel nenhum: 403 SEM_PERMISSAO, sem consultar a fonte", async () => {
    tokens.length = 0;
    const r = await simular({ projetoId: ID }, []);
    expect(r.statusCode).toBe(403);
    expect(r.json()).toMatchObject({ codigo: "SEM_PERMISSAO", status: 403 });
    expect(tokens).toEqual([]);
  });

  it("sem token ou token inválido: 401 antes de ler o corpo e sem consultar a fonte", async () => {
    tokens.length = 0;
    const sem = await app.inject({ method: "POST", url: ROTA, headers: { "content-type": "application/json" }, payload: JSON.stringify({ projetoId: ID }) });
    expect(sem.statusCode).toBe(401);
    expect(sem.headers["www-authenticate"]).toContain("Bearer");
    expect(sem.json()).toMatchObject({ codigo: "NAO_AUTENTICADO" });
    const ruim = await app.inject({ method: "POST", url: ROTA, headers: { authorization: "Bearer lixo", "content-type": "application/json" }, payload: "{}" });
    expect(ruim.statusCode).toBe(401);
    expect(tokens).toEqual([]);
  });
});

describe("POST /interno/engenharia/simular — erros", () => {
  it("projeto inexistente ou de outra empresa: 404 PROJETO_NAO_ENCONTRADO", async () => {
    const r = await simular({ projetoId: ID_OUTRA_EMPRESA });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toMatchObject({ codigo: "PROJETO_NAO_ENCONTRADO", status: 404 });
  });

  it("projeto salvo que não consolida (ov malformado): 422 PROJETO_NAO_PROCESSAVEL, nunca 500", async () => {
    const r = await simular({ projetoId: ID_QUEBRADO });
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ codigo: "PROJETO_NAO_PROCESSAVEL", status: 422 });
  });

  it("fonte fora do ar: 503 SERVICO_INDISPONIVEL", async () => {
    fonteFora = true;
    try {
      const r = await simular({ projetoId: ID });
      expect(r.statusCode).toBe(503);
      expect(r.json()).toMatchObject({ codigo: "SERVICO_INDISPONIVEL", status: 503 });
    } finally {
      fonteFora = false;
    }
  });

  it("corpo fora do formato: 422 REQUISICAO_INVALIDA; campos extras são ignorados", async () => {
    for (const corpo of [{}, { projetoId: "../x" }, { projetoId: "a b" }, { projetoId: "x".repeat(65) }, { projetoId: "" }, "{não é json"]) {
      const r = await simular(corpo);
      expect(r.statusCode, JSON.stringify(corpo)).toBe(422);
      expect(r.json()).toMatchObject({ codigo: "REQUISICAO_INVALIDA", status: 422 });
    }
    expect((await simular({ projetoId: ID, extra: 1 })).statusCode).toBe(200);
  });

  it("corpo acima do limite (1 KB): 413 CORPO_GRANDE_DEMAIS", async () => {
    const r = await simular({ projetoId: ID, lixo: "x".repeat(4096) });
    expect(r.statusCode).toBe(413);
    expect(r.json()).toMatchObject({ codigo: "CORPO_GRANDE_DEMAIS", status: 413 });
  });

  it("a rota NÃO existe sob /v1 (o BFF só repassa /v1/*) e só aceita POST", async () => {
    for (const url of ["/v1/interno/engenharia/simular", "/v1/engenharia/simular", "/v1/ia/simular"]) {
      const r = await simular({ projetoId: ID }, ["dono"], url);
      expect(r.statusCode).toBe(404);
      expect(r.json()).toMatchObject({ codigo: "RECURSO_NAO_ENCONTRADO" });
    }
    const g = await app.inject({ method: "GET", url: ROTA, headers: { authorization: await assinar(["dono"]) } });
    expect(g.statusCode).toBe(404);
  });
});

describe("POST /interno/engenharia/simular — somente leitura (Z42)", () => {
  it("nenhuma chamada além de GET ao projeto-svc, sempre com o token do usuário", async () => {
    const chamadas: { metodo: string; url: string; authorization: string | null }[] = [];
    const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
    const falso = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const url = String(entrada);
      const h = new Headers(init?.headers);
      chamadas.push({ metodo: init?.method ?? "GET", url, authorization: h.get("authorization") });
      if (url.endsWith(`/v1/projetos/${ID}`)) return resposta({ rev: 7, projeto: projetos.get(ID)!.projeto });
      if (url.endsWith("/v1/catalogo/itens")) return resposta({ itens: [] });
      if (url.endsWith("/v1/catalogo/compatibilidade")) return resposta({ arestas: [], limite: 2000 });
      return resposta({ codigo: "RECURSO_NAO_ENCONTRADO" }, 404);
    }) as typeof fetch;
    const real = criarServicoSimulacao({ fonte: criarFonteProjetoSvc("http://projeto-svc", falso) });
    const r = await real({ projetoId: ID, comOrcamento: true }, "Bearer abc");
    expect(r.ok).toBe(true);
    expect(chamadas).toHaveLength(3);
    for (const c of chamadas) {
      expect(c.metodo).toBe("GET");
      expect(c.authorization).toBe("Bearer abc");
    }
    expect(chamadas.map((c) => c.url.replace("http://projeto-svc", "")).sort())
      .toEqual([`/v1/catalogo/compatibilidade`, "/v1/catalogo/itens", `/v1/projetos/${ID}`]);
  });
});
