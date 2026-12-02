// SPEC-006 R18/R19 (F5.2): rota interna de revisão técnica determinística, chamada pelo ia-svc antes da revisão pela IA.
// Mesmo padrão de autenticação, papéis e limites de /interno/engenharia/validar (R17).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import {
  CATALOGO_BASE, buscarItem, comprimentoCorredica, criarModulo, itemParaCentavos,
  type Aresta, type ItemCatalogo, type ItemCatalogoCentavos, type Modulo, type TipoModulo,
} from "@esquadro/core";
import { autenticadorOidc } from "@esquadro/identidade";
import type { FastifyInstance } from "fastify";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { criarServicoExportacao, type FonteProjetos } from "../src/application/exportacao";
import { criarServicoValidacao } from "../src/application/validacao";
import { LIMITES_MAPA_REVISAO, criarServicoRevisao, mapaDasRefs } from "../src/application/revisao";
import { criarServicoSimulacao } from "../src/application/simulacao";
import { FonteIndisponivel, criarFonteProjetoSvc } from "../src/adapters/out/projeto-svc";

const ISSUER = "https://auth.exemplo.com", PROJETO_ZITADEL = "398864433880760367", ORG = "398856000000000001";
const APP_URL = "https://marcenaria.exemplo.com";
const ROTA = "/interno/engenharia/revisar";
const AMBIENTE = { w: 3400, d: 2600, h: 2650 };

let catalogoDaEmpresa: ItemCatalogoCentavos[] = [];
let catalogoFalha = false;
let leituras = 0;
let arestasDaEmpresa: unknown[] = [];
let mapaFalha = false;
const tokensDoMapa: string[] = [];
const fonte: FonteProjetos = {
  obter: async () => null,
  catalogo: async () => { leituras++; if (catalogoFalha) throw new Error("projeto-svc fora do ar"); return catalogoDaEmpresa; },
  compatibilidade: async (authorization) => {
    tokensDoMapa.push(authorization);
    if (mapaFalha) throw new Error("mapa fora do ar");
    return arestasDaEmpresa as Aresta[];
  },
  orcamento: async () => null,
  baseProducao: async () => null,
  empresa: async () => null,
  logoEmpresa: async () => null,
};

let app: FastifyInstance;
let assinar: (papeis: string[]) => Promise<string>;

beforeAll(async () => {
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

const revisar = async (corpo: unknown, papeis = ["projetista"], url = ROTA) => app.inject({
  method: "POST", url, headers: { authorization: await assinar(papeis), "content-type": "application/json" },
  payload: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
});
let n = 0;
/** Módulo completo no formato `Modulo` do contrato (como o editor guarda). */
const modulo = (tipo: TipoModulo, over: Partial<Modulo> = {}): Modulo => criarModulo(tipo, over, () => `m${++n}`);
const codigos = (j: { achados: { codigo: string }[] }) => j.achados.map((a) => a.codigo);

describe("POST /interno/engenharia/revisar — achados e resumo", () => {
  it("T-SPEC-006-11: balcão com a caixa a 800 mm, sem tampo (830 com o tampo assumido) → REV_ALTURA_BANCADA (média), no formato AchadoRevisao", async () => {
    const r = await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { id: "b1", nome: "Balcão pia", h: 700 })] });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("application/json");
    const j = r.json();
    const a = j.achados.find((x: { codigo: string }) => x.codigo === "REV_ALTURA_BANCADA");
    expect(a).toEqual({
      id: "REV_ALTURA_BANCADA:b1", origem: "regra", severidade: "media", categoria: "ergonomia", modulo: 0, moduloId: "b1",
      codigo: "REV_ALTURA_BANCADA", mensagem: expect.stringContaining("830 mm"), sugestao: expect.any(String),
    });
    for (const x of j.achados) expect(Object.keys(x).every((k) => ["id", "origem", "severidade", "categoria", "modulo", "moduloId", "codigo", "mensagem", "sugestao"].includes(k))).toBe(true);
    expect(j.resumo).toMatchObject({ modulos: 1, temSobra: false });
    expect(j.resumo.pecas).toBeGreaterThan(0);
    expect(j.resumo.totalCentavos).toBeGreaterThan(0);
    expect(j.resumo.chapas).toBe(j.resumo.aproveitamento.reduce((s: number, g: { chapas: number }) => s + g.chapas, 0));
    for (const g of j.resumo.aproveitamento) {
      expect(g).toEqual({ material: expect.any(String), espessura: expect.any(Number), chapas: expect.any(Number), ocupacao: expect.any(Number) });
      expect(g.ocupacao).toBeGreaterThan(0);
      expect(g.ocupacao).toBeLessThanOrEqual(1);
    }
  });

  it("T-SPEC-006-12: aéreo 300 mm acima do balcão → REV_AEREO_BAIXO (média) no índice do aéreo", async () => {
    const j = (await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { x: 0 }), modulo("aereo", { id: "a1", x: 0, y: 1120 })] })).json();
    expect(j.achados).toContainEqual(expect.objectContaining({ id: "REV_AEREO_BAIXO:a1", modulo: 1, severidade: "media" }));
  });

  it("ordem: severidade, depois índice do módulo; sobreposição e fora do ambiente são altas", async () => {
    const j = (await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { x: 0 }), modulo("balcao", { x: 400 }), modulo("balcao", { x: 3000 })] })).json();
    const sev = { alta: 0, media: 1, baixa: 2 } as Record<string, number>;
    const ordem = j.achados.map((a: { severidade: string; modulo: number | null }) => [sev[a.severidade]!, a.modulo ?? 1e9]);
    expect(ordem).toEqual([...ordem].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    expect(j.achados.slice(0, 2).map((a: { codigo: string; modulo: number }) => [a.codigo, a.modulo]))
      .toEqual([["REV_SOBREPOSICAO", 1], ["REV_FORA_DO_AMBIENTE", 2]]);
  });

  it("projeto de exemplo do editor (cozinha com tampo): nenhum achado alto; determinística", async () => {
    const modulos = [
      modulo("gaveteiro", { x: 0 }), modulo("balcao", { x: 450 }), modulo("balcao", { x: 1250 }), modulo("tampo", { x: 0, w: 2050 }),
      modulo("torre", { x: 2050, doors: 2, drawers: 2, d: 600 }), modulo("aereo", { x: 0, w: 450, doors: 1 }), modulo("aereo", { x: 450 }), modulo("aereo", { x: 1250 }),
    ];
    const corpo = { ambiente: AMBIENTE, modulos, settings: { corte: "otimizada-v1" } };
    const a = await revisar(corpo, ["dono"]);
    const b = await revisar(corpo, ["dono"]);
    expect(a.statusCode).toBe(200);
    expect(a.json()).toEqual(b.json());
    expect(a.json().achados.filter((x: { severidade: string }) => x.severidade === "alta")).toEqual([]);
    expect(a.json().resumo.modulos).toBe(8);
  });

  it("módulo girado encostado na parede (canto com x negativo, como o editor deixa) é aceito e fica dentro", async () => {
    const r = await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { x: -120, z: 500, rot: 90 })] });
    expect(r.statusCode).toBe(200);
    expect(codigos(r.json())).not.toContain("REV_FORA_DO_AMBIENTE");
  });

  it("usa o catálogo efetivo da empresa (nome do material no achado de chapa ociosa e preço no total)", async () => {
    const corpo = { ambiente: AMBIENTE, modulos: [modulo("nicho")] };
    const antes = (await revisar(corpo)).json();
    const base = buscarItem(CATALOGO_BASE, "DTX-BRD")!;
    catalogoDaEmpresa = [itemParaCentavos({ ...base, nome: "Branco da Marcenaria", precos: Object.fromEntries(Object.keys(base.precos!).map((k) => [k, 9999])) })];
    try {
      const depois = (await revisar(corpo)).json();
      expect(depois.resumo.totalCentavos).toBeGreaterThan(antes.resumo.totalCentavos);
      const ociosa = depois.achados.find((a: { codigo: string }) => a.codigo === "REV_CHAPA_OCIOSA");
      expect(ociosa).toMatchObject({ id: "REV_CHAPA_OCIOSA:projeto", modulo: null });
      expect(ociosa.mensagem).toContain("Branco da Marcenaria");
    } finally {
      catalogoDaEmpresa = [];
    }
  });

  it("peça maior que a chapa: 200 com resumo.temSobra (a validação é quem bloqueia)", async () => {
    const j = (await revisar({ ambiente: AMBIENTE, settings: { sheetL: 600, sheetW: 500 }, modulos: [modulo("balcao")] })).json();
    expect(j.resumo.temSobra).toBe(true);
  });
});

describe("POST /interno/engenharia/revisar — corpo inválido", () => {
  it("fora do formato do contrato: 422 REQUISICAO_INVALIDA", async () => {
    const ok = modulo("balcao");
    const { id: _id, ...semId } = ok;
    for (const corpo of [
      { modulos: [ok] },                                                     // sem ambiente
      { ambiente: { w: 3400, d: 2600 }, modulos: [ok] },                     // ambiente sem h
      { ambiente: { ...AMBIENTE, h: 1999 }, modulos: [ok] },                 // pé-direito abaixo do contrato
      { ambiente: { ...AMBIENTE, w: 700 }, modulos: [ok] },
      { ambiente: AMBIENTE, modulos: [] },
      { ambiente: AMBIENTE, modulos: Array.from({ length: 41 }, (_, i) => modulo("balcao", { x: i * 10 })) },
      { ambiente: AMBIENTE, modulos: [{ ...ok, type: "geladeira" }] },
      { ambiente: AMBIENTE, modulos: [{ ...ok, rot: 45 }] },
      { ambiente: AMBIENTE, modulos: [{ ...ok, w: 100 }] },
      { ambiente: AMBIENTE, modulos: [{ ...ok, t: 16 }] },
      { ambiente: AMBIENTE, modulos: [{ ...ok, y: -1 }] },
      { ambiente: AMBIENTE, modulos: [{ ...ok, w: "largo" }] },
      { ambiente: AMBIENTE, modulos: [{ ...ok, mat: "minúsculo e espaço" }] },
      { ambiente: AMBIENTE, modulos: [{ ...ok, id: "id com espaço" }] },
      { ambiente: AMBIENTE, modulos: [semId] },
      { ambiente: AMBIENTE, modulos: [ok], settings: { sheetL: 10 } },
      "{não é json",
    ]) {
      const r = await revisar(corpo);
      expect(r.statusCode, JSON.stringify(corpo).slice(0, 120)).toBe(422);
      expect(r.headers["content-type"]).toContain("application/problem+json");
      expect(r.json()).toMatchObject({ codigo: "REQUISICAO_INVALIDA", status: 422 });
    }
    expect((await revisar({ ambiente: AMBIENTE, modulos: Array.from({ length: 40 }, (_, i) => modulo("nicho", { x: i * 10 })) })).statusCode).toBe(200);
  });

  it("módulo fora dos limites do core (portas estreitas) ou id repetido: 422 MODULO_INVALIDO com as violações", async () => {
    const r = await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { id: "ok" }), modulo("aereo", { id: "estreito", w: 200, doors: 6 })] });
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ codigo: "MODULO_INVALIDO", violacoes: [expect.objectContaining({ modulo: 1, moduloId: "estreito", campo: "doors" })] });
    const d = await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { id: "x" }), modulo("balcao", { id: "x", x: 900 })] });
    expect(d.statusCode).toBe(422);
    expect(d.json().violacoes).toEqual([expect.objectContaining({ modulo: 1, codigo: "MODULO_ID_DUPLICADO" })]);
  });

  it("ajustes de peça malformados (ov): 422 PROJETO_NAO_PROCESSAVEL, nunca 500", async () => {
    const r = await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { ov: { "lat-e": { ops: 5 } } as unknown as Modulo["ov"] })] });
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ codigo: "PROJETO_NAO_PROCESSAVEL" });
  });

  it("campos desconhecidos são ignorados; __proto__ e constructor nunca viram 500", async () => {
    const r = await revisar({ extra: 1, ambiente: { ...AMBIENTE, invento: true }, modulos: [{ ...modulo("balcao"), foo: "bar" }] });
    expect(r.statusCode).toBe(200);
    const m = JSON.stringify(modulo("balcao")).slice(1, -1);
    const p = await revisar(`{"ambiente":{"w":3400,"d":2600,"h":2650},"modulos":[{${m},"__proto__":{"w":1},"constructor":{"prototype":{"w":1}}}]}`);
    expect(p.statusCode).toBeLessThan(500);
    expect(({} as Record<string, unknown>).w).toBeUndefined();
  });
});

describe("POST /interno/engenharia/revisar — papéis, autenticação e limites", () => {
  const corpo = () => ({ ambiente: AMBIENTE, modulos: [modulo("balcao")] });

  it("papéis producao e leitura (ou nenhum): 403 SEM_PERMISSAO", async () => {
    for (const papeis of [["producao"], ["leitura"], []]) {
      const r = await revisar(corpo(), papeis);
      expect(r.statusCode).toBe(403);
      expect(r.json()).toMatchObject({ codigo: "SEM_PERMISSAO" });
    }
  });

  it("sem token ou token inválido: 401 antes de ler o corpo e sem consultar o catálogo", async () => {
    const antes = leituras;
    const sem = await app.inject({ method: "POST", url: ROTA, headers: { "content-type": "application/json" }, payload: JSON.stringify(corpo()) });
    expect(sem.statusCode).toBe(401);
    expect(sem.headers["www-authenticate"]).toContain("Bearer");
    expect(sem.json()).toMatchObject({ codigo: "NAO_AUTENTICADO" });
    const ruim = await app.inject({ method: "POST", url: ROTA, headers: { authorization: "Bearer lixo", "content-type": "application/json" }, payload: "{}" });
    expect(ruim.statusCode).toBe(401);
    expect(leituras).toBe(antes);
  });

  it("catálogo indisponível: 503 SERVICO_INDISPONIVEL", async () => {
    catalogoFalha = true;
    try {
      const r = await revisar(corpo());
      expect(r.statusCode).toBe(503);
      expect(r.json()).toMatchObject({ codigo: "SERVICO_INDISPONIVEL", status: 503 });
    } finally {
      catalogoFalha = false;
    }
  });

  it("corpo acima de 256 KB: 413 CORPO_GRANDE_DEMAIS", async () => {
    const r = await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { ov: { enorme: "x".repeat(300 * 1024) } as unknown as Modulo["ov"] })] });
    expect(r.statusCode).toBe(413);
    expect(r.json()).toMatchObject({ codigo: "CORPO_GRANDE_DEMAIS", status: 413 });
  });

  it("a rota NÃO existe sob /v1 (o BFF só repassa /v1/*) e só aceita POST", async () => {
    for (const url of ["/v1/interno/engenharia/revisar", "/v1/engenharia/revisar", "/v1/ia/revisar"]) {
      const r = await revisar(corpo(), ["dono"], url);
      expect(r.statusCode).toBe(404);
      expect(r.json()).toMatchObject({ codigo: "RECURSO_NAO_ENCONTRADO" });
    }
    const g = await app.inject({ method: "GET", url: ROTA, headers: { authorization: await assinar(["dono"]) } });
    expect(g.statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// F5.4 — o mapa de compatibilidade na revisão (SPEC-006 R22, R24; T-SPEC-006-18…21; ADR-0025)
// ---------------------------------------------------------------------------------------------------------------------
let k = 0;
const aresta = (a: Partial<Aresta>): Aresta => ({ id: `00000000-0000-4000-8000-${String(++k).padStart(12, "0")}`, criadoEm: "2026-12-02T12:00:00.000Z", criadoPor: "u1", ...a }) as Aresta;
/** Roda `fn` com o mapa (e, opcionalmente, o catálogo) da empresa e volta ao vazio no fim. */
async function comMapa<T>(arestas: unknown[], fn: () => Promise<T>, catalogo: ItemCatalogoCentavos[] = []): Promise<T> {
  arestasDaEmpresa = arestas;
  catalogoDaEmpresa = catalogo;
  try { return await fn(); } finally { arestasDaEmpresa = []; catalogoDaEmpresa = []; }
}
const nomeBase = (ref: string) => buscarItem(CATALOGO_BASE, ref)!.nome;
interface Achado { id: string; codigo: string; severidade: string; categoria: string; modulo: number | null; moduloId?: string; mensagem: string; troca?: { campo: string; atual: string; substitutos: { ref: string; nome: string; motivo: string }[] } }
const doCodigo = (j: { achados: Achado[] }, codigo: string) => j.achados.filter((a) => a.codigo === codigo);
const BALCAO = { mat: "DTX-BRD", matF: "DTX-HAN", matB: "GEN-MDF6-BR", hinge: "BLM-71B3550", slide: "FGV-TEL-45", handle: "HAF-PERF-160" };

describe("POST /interno/engenharia/revisar — mapa de compatibilidade (F5.4)", () => {
  it("sem arestas: compatibilidade vazia; o mapa é pedido com o token do usuário", async () => {
    tokensDoMapa.length = 0;
    const auth = await assinar(["projetista"]);
    const r = await app.inject({ method: "POST", url: ROTA, headers: { authorization: auth, "content-type": "application/json" },
      payload: JSON.stringify({ ambiente: AMBIENTE, modulos: [modulo("balcao", BALCAO)] }) });
    expect(r.statusCode).toBe(200);
    expect(r.json().compatibilidade).toEqual([]);
    expect(codigos(r.json())).not.toContain("REV_INCOMPATIVEL");
    expect(tokensDoMapa).toEqual([auth]);
  });

  it("T-SPEC-006-18: dobradiça que exige porta de 16 a 19 mm em portas de 25 mm → REV_REQUISITO_FERRAGEM com troca só por quem aceita 25 mm", async () => {
    const arestas = [
      aresta({ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 16, max: 19 } }),
      aresta({ tipo: "substitui", de: "BLM-71B3550", para: "HTT-8645I", nota: "mesma furação" }),
      aresta({ tipo: "exige", de: "HTT-8645I", requisito: { tipo: "espessura_porta", min: 15, max: 18 } }),   // não aceita 25 mm
    ];
    const j = await comMapa(arestas, async () => (await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { ...BALCAO, id: "b1", t: 25, doors: 2, drawers: 0 })] })).json());
    const [a, ...outros] = doCodigo(j, "REV_REQUISITO_FERRAGEM");
    expect(outros).toEqual([]);
    expect(a).toMatchObject({
      id: "REV_REQUISITO_FERRAGEM:b1:BLM-71B3550", origem: "regra", severidade: "alta", categoria: "ferragens", modulo: 0, moduloId: "b1",
      troca: { campo: "hinge", atual: "BLM-71B3550", substitutos: [{ ref: "FGV-DOB35-AMT", nome: nomeBase("FGV-DOB35-AMT"), motivo: "mesmo-tipo" }] },
    });
    expect(a!.mensagem).toContain("16 a 19 mm");
    // O mapa da referência usada vai para a IA; a HTT-8645I não é usada no projeto (fica de fora).
    expect(j.compatibilidade).toEqual([{
      ref: "BLM-71B3550", nome: nomeBase("BLM-71B3550"),
      substitutos: [{ ref: "HTT-8645I", nome: nomeBase("HTT-8645I"), motivo: "cadastrado", nota: "mesma furação" }],
      incompativelCom: [], exige: [{ tipo: "espessura_porta", min: 16, max: 19 }],
    }]);
  });

  it("T-SPEC-006-19: corrediça de 300/400/500 mm em balcão de 600 mm de profundidade (gerador usa 550) → REV_REQUISITO_FERRAGEM", async () => {
    const m = modulo("balcao", { ...BALCAO, id: "b1", d: 600, drawers: 1 });
    expect(comprimentoCorredica(m)).toBe(550);
    const arestas = [aresta({ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores: [300, 400, 500] } })];
    const j = await comMapa(arestas, async () => (await revisar({ ambiente: AMBIENTE, modulos: [m] })).json());
    const [a] = doCodigo(j, "REV_REQUISITO_FERRAGEM");
    expect(a).toMatchObject({ id: "REV_REQUISITO_FERRAGEM:b1:FGV-TEL-45", severidade: "alta", troca: { campo: "slide", atual: "FGV-TEL-45" } });
    expect(a!.mensagem).toContain("550 mm");
    // Substitutos do mesmo tipo, do mais barato ao mais caro.
    expect(a!.troca!.substitutos.map((s) => s.ref)).toEqual(["BLM-MOV-40", "HTT-ATIRA", "BLM-TBX-ANT"]);
    expect(j.compatibilidade).toEqual([expect.objectContaining({ ref: "FGV-TEL-45", exige: [{ tipo: "comprimentos_corredica", valores: [300, 400, 500] }] })]);
  });

  it("T-SPEC-006-20: puxador incompatível com a chapa da frente → REV_INCOMPATIVEL (um por par), troca no puxador sem o incompatível com a caixa", async () => {
    const arestas = [
      aresta({ tipo: "incompativel_com", de: "DTX-HAN", para: "HAF-PERF-160", nota: "o perfil risca o padrão amadeirado" }),
      aresta({ tipo: "incompativel_com", de: "DTX-BRD", para: "HAF-BOT-ESC" }),   // HAF-BOT-ESC não é usado, mas não pode ser substituto
      aresta({ tipo: "incompativel_com", de: "ARC-NOG", para: "HAF-PERF-160" }),   // par fora do módulo: sem achado
    ];
    const modulos = [modulo("balcao", { ...BALCAO, id: "b1", doors: 2 }), modulo("balcao", { ...BALCAO, id: "b2", x: 800, doors: 2, matF: "ARC-BSP" })];
    const j = await comMapa(arestas, async () => (await revisar({ ambiente: AMBIENTE, modulos })).json());
    const inc = doCodigo(j, "REV_INCOMPATIVEL");
    expect(inc).toHaveLength(1);
    expect(inc[0]).toMatchObject({
      id: "REV_INCOMPATIVEL:b1:DTX-HAN:HAF-PERF-160", severidade: "alta", categoria: "ferragens", modulo: 0,
      troca: { campo: "handle", atual: "HAF-PERF-160", substitutos: [{ ref: "GEN-CAVA", motivo: "mesmo-tipo" }] },
    });
    expect(inc[0]!.mensagem).toContain("o perfil risca o padrão amadeirado");
    // Só as referências usadas (as duas chapas de frente, a caixa e o puxador), na ordem em que aparecem.
    expect(j.compatibilidade).toEqual([
      { ref: "DTX-BRD", nome: nomeBase("DTX-BRD"), substitutos: [], incompativelCom: [{ ref: "HAF-BOT-ESC", nome: nomeBase("HAF-BOT-ESC") }], exige: [] },
      { ref: "DTX-HAN", nome: nomeBase("DTX-HAN"), substitutos: [], exige: [],
        incompativelCom: [{ ref: "HAF-PERF-160", nome: nomeBase("HAF-PERF-160"), nota: "o perfil risca o padrão amadeirado" }] },
      { ref: "HAF-PERF-160", nome: nomeBase("HAF-PERF-160"), substitutos: [], exige: [],
        incompativelCom: [{ ref: "DTX-HAN", nome: nomeBase("DTX-HAN"), nota: "o perfil risca o padrão amadeirado" }, { ref: "ARC-NOG", nome: nomeBase("ARC-NOG") }] },
    ]);
  });

  it("T-SPEC-006-21: chapa da empresa sem fita usada em peças com fita → REV_SEM_FITA (média, custo)", async () => {
    const semFita: ItemCatalogo = { ref: "EMP-SEMFITA", fab: "Marcenaria", nome: "MDF da casa sem fita", tipo: "chapa", cor: "#EEEEEE", tex: "liso", precos: { 15: 200, 18: 230, 25: 300 } };
    const j = await comMapa([], async () => (await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", { ...BALCAO, id: "b1", mat: "EMP-SEMFITA" })] })).json(),
      [itemParaCentavos(semFita)]);
    const [a] = doCodigo(j, "REV_SEM_FITA");
    expect(a).toMatchObject({ id: "REV_SEM_FITA:b1:EMP-SEMFITA", severidade: "media", categoria: "custo", modulo: 0 });
    expect(a!.mensagem).toContain("MDF da casa sem fita");
    expect(a).not.toHaveProperty("troca");
  });

  it("arestas inválidas para o catálogo de agora (item que saiu, tipo trocado, lixo) são ignoradas em silêncio", async () => {
    const arestas = [
      aresta({ tipo: "incompativel_com", de: "DTX-HAN", para: "SAIU-DO-CATALOGO" }),
      aresta({ tipo: "substitui", de: "HAF-PERF-160", para: "DTX-BRD" }),   // tipos diferentes
      { tipo: "exige", de: "BLM-71B3550" }, null, "lixo", 42,
    ];
    const r = await comMapa(arestas, () => revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", BALCAO)] }));
    expect(r.statusCode).toBe(200);
    expect(r.json().compatibilidade).toEqual([]);
    expect(codigos(r.json())).not.toContain("REV_INCOMPATIVEL");
  });

  it("mapa indisponível: 503 SERVICO_INDISPONIVEL, como o catálogo (sem revisar sem as regras do mapa)", async () => {
    mapaFalha = true;
    try {
      const r = await revisar({ ambiente: AMBIENTE, modulos: [modulo("balcao", BALCAO)] });
      expect(r.statusCode).toBe(503);
      expect(r.json()).toMatchObject({ codigo: "SERVICO_INDISPONIVEL", status: 503 });
    } finally {
      mapaFalha = false;
    }
  });
});

describe("mapaDasRefs (R24)", () => {
  it("referência que só é destino de um substitui não entra; listas param nos limites", () => {
    const m = modulo("balcao", { ...BALCAO, hinge: "HTT-8645I" });
    const cat: ItemCatalogo[] = [
      ...Array.from({ length: 60 }, (_, i): ItemCatalogo => ({ ref: `EMP-DOB-${i}`, fab: "X", nome: `Dobradiça ${i}`, tipo: "dobradica", cor: "#999", preco: 10 + i })),
      ...CATALOGO_BASE,
    ];
    const subs = Array.from({ length: 25 }, (_, i) => ({ tipo: "substitui" as const, de: "HAF-PERF-160", para: i % 2 ? "HAF-BOT-ESC" : "GEN-CAVA" }));
    const validas = [
      { tipo: "substitui" as const, de: "BLM-71B3550", para: "HTT-8645I" },   // HTT-8645I (usada) só é destino
      ...Array.from({ length: 60 }, (_, i) => ({ tipo: "incompativel_com" as const, de: `EMP-DOB-${i}`, para: "HAF-PERF-160" })),
      ...subs.slice(0, 2),
    ];
    const mapa = mapaDasRefs([m], validas, cat);
    expect(mapa.map((x) => x.ref)).toEqual(["HAF-PERF-160"]);
    expect(mapa[0]!.incompativelCom).toHaveLength(LIMITES_MAPA_REVISAO.incompativelCom);
    expect(mapa[0]!.incompativelCom[0]).toEqual({ ref: "EMP-DOB-0", nome: "Dobradiça 0" });   // ordem de cadastro
    expect(mapa[0]!.substitutos.map((s) => s.ref)).toEqual(["GEN-CAVA", "HAF-BOT-ESC"]);
    const muitos = Array.from({ length: 30 }, (_, i) => ({ tipo: "substitui" as const, de: "HAF-PERF-160", para: `EMP-DOB-${i}` }));
    expect(mapaDasRefs([m], muitos, cat)[0]!.substitutos).toHaveLength(LIMITES_MAPA_REVISAO.substitutos);
  });
});

describe("adaptador do projeto-svc: mapa de compatibilidade (F5.4)", () => {
  const TOKEN = "Bearer abc";
  const servidor = (resposta: () => Response) => {
    const pedidos: { url: string; authorization: string | null }[] = [];
    const f = (async (url: string | URL, init?: RequestInit) => {
      pedidos.push({ url: String(url), authorization: new Headers(init?.headers).get("authorization") });
      return resposta();
    }) as typeof fetch;
    return { fonte: criarFonteProjetoSvc("http://projeto-svc", f), pedidos };
  };
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

  it("GET /v1/catalogo/compatibilidade com o Authorization do usuário; devolve as arestas como vieram", async () => {
    const a = aresta({ tipo: "substitui", de: "DTX-BRD", para: "DTX-HAN" });
    const { fonte: fo, pedidos } = servidor(() => json({ arestas: [a], limite: 2000 }));
    expect(await fo.compatibilidade(TOKEN)).toEqual([a]);
    expect(pedidos).toEqual([{ url: "http://projeto-svc/v1/catalogo/compatibilidade", authorization: TOKEN }]);
  });

  it("status de erro, corpo fora do formato ou rede caída → FonteIndisponivel", async () => {
    for (const status of [401, 403, 404, 500]) {
      await expect(servidor(() => json({ codigo: "x" }, status)).fonte.compatibilidade(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
    }
    for (const ruim of [{}, { arestas: "x" }, { arestas: [1] }, { arestas: [null] }, { arestas: [[]] }, null]) {
      await expect(servidor(() => json(ruim)).fonte.compatibilidade(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
    }
    await expect(servidor(() => new Response("não é json", { status: 200 })).fonte.compatibilidade(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
    const caido = criarFonteProjetoSvc("http://projeto-svc", (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch);
    await expect(caido.compatibilidade(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
  });
});
