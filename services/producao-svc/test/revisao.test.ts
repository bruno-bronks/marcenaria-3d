// SPEC-006 R18/R19 (F5.2): rota interna de revisão técnica determinística, chamada pelo ia-svc antes da revisão pela IA.
// Mesmo padrão de autenticação, papéis e limites de /interno/engenharia/validar (R17).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import { CATALOGO_BASE, buscarItem, criarModulo, itemParaCentavos, type ItemCatalogoCentavos, type Modulo, type TipoModulo } from "@esquadro/core";
import { autenticadorOidc } from "@esquadro/identidade";
import type { FastifyInstance } from "fastify";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { criarServicoExportacao, type FonteProjetos } from "../src/application/exportacao";
import { criarServicoValidacao } from "../src/application/validacao";
import { criarServicoRevisao } from "../src/application/revisao";

const ISSUER = "https://auth.exemplo.com", PROJETO_ZITADEL = "398864433880760367", ORG = "398856000000000001";
const APP_URL = "https://marcenaria.exemplo.com";
const ROTA = "/interno/engenharia/revisar";
const AMBIENTE = { w: 3400, d: 2600, h: 2650 };

let catalogoDaEmpresa: ItemCatalogoCentavos[] = [];
let catalogoFalha = false;
let leituras = 0;
const fonte: FonteProjetos = {
  obter: async () => null,
  catalogo: async () => { leituras++; if (catalogoFalha) throw new Error("projeto-svc fora do ar"); return catalogoDaEmpresa; },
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
