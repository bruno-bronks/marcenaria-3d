// SPEC-006 R3/R17 e ADR-0023 §5: rota interna que diz, de forma determinística, se módulos propostos por um modelo de IA valem para o core.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import { CATALOGO_BASE, buscarItem, itemParaCentavos, type ItemCatalogoCentavos } from "@esquadro/core";
import { autenticadorOidc } from "@esquadro/identidade";
import type { FastifyInstance } from "fastify";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { criarServicoExportacao, type FonteProjetos } from "../src/application/exportacao";
import { criarServicoValidacao } from "../src/application/validacao";
import { criarServicoRevisao } from "../src/application/revisao";
import { criarServicoSimulacao } from "../src/application/simulacao";

const ISSUER = "https://auth.exemplo.com", PROJETO_ZITADEL = "398864433880760367", ORG = "398856000000000001";
const APP_URL = "https://marcenaria.exemplo.com";
const ROTA = "/interno/engenharia/validar";

let catalogoDaEmpresa: ItemCatalogoCentavos[] = [];
let catalogoFalha = false;
let leituras = 0;
const fonte: FonteProjetos = {
  obter: async () => null,
  catalogo: async () => { leituras++; if (catalogoFalha) throw new Error("projeto-svc fora do ar"); return catalogoDaEmpresa; },
  orcamento: async () => null,
  baseProducao: async () => null,
  empresa: async () => null,
  compatibilidade: async () => [],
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

const validar = async (corpo: unknown, papeis = ["projetista"], url = ROTA) => app.inject({
  method: "POST", url, headers: { authorization: await assinar(papeis), "content-type": "application/json" },
  payload: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
});
const balcao = (extra: Record<string, unknown> = {}) => ({ type: "balcao", ...extra });

describe("POST /interno/engenharia/validar — módulos válidos", () => {
  it("balcão padrão: válido, sem violações, com resumo de peças, chapas e total", async () => {
    const r = await validar({ modulos: [balcao()] });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("application/json");
    const j = r.json();
    expect(j.valido).toBe(true);
    expect(j.violacoes).toEqual([]);
    expect(Array.isArray(j.avisosEstruturais)).toBe(true);
    expect(j.resumo).toMatchObject({ modulos: 1, temSobra: false });
    expect(j.resumo.pecas).toBeGreaterThan(0);
    expect(j.resumo.chapas).toBeGreaterThan(0);
    expect(j.resumo.totalCentavos).toBeGreaterThan(0);
  });

  it("dono também valida; resposta determinística (duas chamadas iguais)", async () => {
    const a = await validar({ modulos: [balcao(), { type: "aereo", x: 900 }] }, ["dono"]);
    const b = await validar({ modulos: [balcao(), { type: "aereo", x: 900 }] }, ["dono"]);
    expect(a.statusCode).toBe(200);
    expect(a.json()).toEqual(b.json());
    expect(a.json().resumo.modulos).toBe(2);
  });

  it("usa o catálogo efetivo da empresa: item próprio com a mesma referência muda o total", async () => {
    const antes = (await validar({ modulos: [balcao()] })).json().resumo.totalCentavos;
    const base = buscarItem(CATALOGO_BASE, "DTX-BRD")!;
    catalogoDaEmpresa = [itemParaCentavos({ ...base, precos: Object.fromEntries(Object.keys(base.precos!).map((k) => [k, 9999])) })];
    try {
      const depois = (await validar({ modulos: [balcao()] })).json().resumo.totalCentavos;
      expect(depois).toBeGreaterThan(antes);
    } finally {
      catalogoDaEmpresa = [];
    }
  });

  it("ambiente e settings opcionais são aceitos", async () => {
    const r = await validar({ ambiente: { w: 3400, d: 2600, h: 2650 }, settings: { sheetL: 2750, sheetW: 1850, kerf: 4, corte: "otimizada-v1" }, modulos: [balcao()] });
    expect(r.statusCode).toBe(200);
    expect(r.json().valido).toBe(true);
  });
});

describe("POST /interno/engenharia/validar — violações com os códigos do core", () => {
  it("porta estreita, tipo inexistente e medidas fora dos limites, cada um no seu índice", async () => {
    const r = await validar({
      modulos: [
        balcao({ id: "ok" }),
        balcao({ id: "estreito", w: 150, doors: 6 }),
        { type: "geladeira", id: "g1" },
        balcao({ id: "fora", w: 5000, h: 10, d: 2000 }),
      ],
    });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.valido).toBe(false);
    const de = (i: number) => j.violacoes.filter((v: { modulo: number }) => v.modulo === i);
    expect(de(0)).toEqual([]);
    expect(de(1)).toContainEqual(expect.objectContaining({ moduloId: "estreito", codigo: "MODULO_PARAMETRO_INVALIDO", campo: "doors" }));
    expect(de(1).every((v: { moduloId: string }) => v.moduloId === "estreito")).toBe(true);
    expect(de(2)).toEqual([{ modulo: 2, moduloId: "g1", codigo: "MODULO_TIPO_DESCONHECIDO", mensagem: "Tipo de módulo desconhecido.", campo: "type" }]);
    expect(de(3).map((v: { campo: string }) => v.campo)).toContain("w");
    for (const v of j.violacoes) expect(typeof v.mensagem).toBe("string");
    expect(j.resumo.modulos).toBe(4);
    expect(j.resumo.pecas).toBeGreaterThan(0);   // o módulo válido ainda é contado
  });

  it("valores absurdos (NaN-like, negativos, enormes, rotação torta) viram violação, nunca 500", async () => {
    const r = await validar({ modulos: [balcao({ w: 1e308, h: -5, d: 0.5, t: 7, rot: 45, x: -1, doors: 999, drawers: -2, drawerPos: "meio", uso: "pedras" })] });
    expect(r.statusCode).toBe(200);
    const campos = r.json().violacoes.map((v: { campo: string }) => v.campo);
    expect(campos).toEqual(expect.arrayContaining(["t", "rot", "w", "x", "uso"]));
    expect(r.json().valido).toBe(false);
  });

  it("drawerPos desconhecido vira violação", async () => {
    const r = await validar({ modulos: [balcao({ drawerPos: "meio" })] });
    expect(r.json().violacoes).toEqual([expect.objectContaining({ modulo: 0, campo: "drawerPos" })]);
  });

  it("ids repetidos: o segundo módulo é violação MODULO_ID_DUPLICADO", async () => {
    const r = await validar({ modulos: [balcao({ id: "a" }), balcao({ id: "a", x: 900 })] });
    expect(r.json().violacoes).toEqual([expect.objectContaining({ modulo: 1, moduloId: "a", codigo: "MODULO_ID_DUPLICADO" })]);
  });

  it("ambiente fora de 800–20000 mm: violação global (modulo null)", async () => {
    const r = await validar({ ambiente: { w: 300, d: 2600, h: 30_000 }, modulos: [balcao()] });
    const j = r.json();
    expect(j.valido).toBe(false);
    expect(j.violacoes).toEqual([
      expect.objectContaining({ modulo: null, codigo: "AMBIENTE_FORA_DOS_LIMITES", campo: "ambiente.w" }),
      expect.objectContaining({ modulo: null, codigo: "AMBIENTE_FORA_DOS_LIMITES", campo: "ambiente.h" }),
    ]);
  });

  it("peça maior que a chapa: inválido, com PRODUCAO_PLANO_COM_SOBRA no módulo e resumo.temSobra", async () => {
    const r = await validar({ settings: { sheetL: 600, sheetW: 500 }, modulos: [balcao({ id: "grande" })] });
    const j = r.json();
    expect(j.valido).toBe(false);
    expect(j.resumo.temSobra).toBe(true);
    expect(j.violacoes).toEqual([expect.objectContaining({ modulo: 0, moduloId: "grande", codigo: "PRODUCAO_PLANO_COM_SOBRA" })]);
  });

  it("ajustes de peça malformados (ov) não derrubam o serviço", async () => {
    const r = await validar({ modulos: [balcao({ ov: { P1: { edges: 5, ops: "x" }, lixo: null } })] });
    expect(r.statusCode).toBe(200);
    expect(typeof r.json().valido).toBe("boolean");
  });
});

describe("POST /interno/engenharia/validar — corpo, papéis e autenticação", () => {
  it("41 módulos, lista vazia, sem modulos ou tipo de dado errado: 422 REQUISICAO_INVALIDA", async () => {
    for (const corpo of [
      { modulos: Array.from({ length: 41 }, () => balcao()) },
      { modulos: [] }, {}, { modulos: "balcao" }, { modulos: [{ w: 800 }] }, { modulos: [balcao({ w: "largo" })] },
      { settings: { sheetL: 10 }, modulos: [balcao()] }, "{não é json",
    ]) {
      const r = await validar(corpo);
      expect(r.statusCode).toBe(422);
      expect(r.headers["content-type"]).toContain("application/problem+json");
      expect(r.json()).toMatchObject({ codigo: "REQUISICAO_INVALIDA", status: 422 });
    }
    expect((await validar({ modulos: Array.from({ length: 40 }, (_, i) => balcao({ x: i * 10 })) })).statusCode).toBe(200);
  });

  it("papéis producao e leitura: 403 SEM_PERMISSAO; sem papel nenhum também", async () => {
    for (const papeis of [["producao"], ["leitura"], []]) {
      const r = await validar({ modulos: [balcao()] }, papeis);
      expect(r.statusCode).toBe(403);
      expect(r.json()).toMatchObject({ codigo: "SEM_PERMISSAO" });
    }
  });

  it("sem token ou token inválido: 401 antes de ler o corpo e sem consultar o catálogo", async () => {
    const antes = leituras;
    const sem = await app.inject({ method: "POST", url: ROTA, headers: { "content-type": "application/json" }, payload: JSON.stringify({ modulos: [balcao()] }) });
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
      const r = await validar({ modulos: [balcao()] });
      expect(r.statusCode).toBe(503);
      expect(r.headers["content-type"]).toContain("application/problem+json");
      expect(r.json()).toMatchObject({ codigo: "SERVICO_INDISPONIVEL", status: 503 });
    } finally {
      catalogoFalha = false;
    }
  });

  it("corpo acima de 256 KB: 413 CORPO_GRANDE_DEMAIS", async () => {
    const r = await validar({ modulos: [balcao({ ov: { enorme: "x".repeat(300 * 1024) } })] });
    expect(r.statusCode).toBe(413);
    expect(r.headers["content-type"]).toContain("application/problem+json");
    expect(r.json()).toMatchObject({ codigo: "CORPO_GRANDE_DEMAIS", status: 413 });
  });

  it("campos desconhecidos (no corpo, no ambiente, nas settings e no módulo) são ignorados, sem 500", async () => {
    const r = await validar({
      extra: 1, ambiente: { w: 3000, d: 2500, h: 2600, invento: true }, settings: { kerf: 4, inventado: 9 },
      modulos: [balcao({ foo: "bar", gaveta_magica: { a: 1 } })],
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().valido).toBe(true);
  });

  it("__proto__ e constructor no corpo nunca viram 500 nem mudam o módulo", async () => {
    const r = await validar('{"modulos":[{"type":"balcao","__proto__":{"w":1},"constructor":{"prototype":{"w":1}}}]}');
    expect(r.statusCode).toBeLessThan(500);
    if (r.statusCode === 200) expect(r.json().valido).toBe(true);
    expect(({} as Record<string, unknown>).w).toBeUndefined();
  });

  it("a rota NÃO existe sob /v1 (o BFF só repassa /v1/*)", async () => {
    for (const url of ["/v1/interno/engenharia/validar", "/v1/engenharia/validar"]) {
      const r = await validar({ modulos: [balcao()] }, ["dono"], url);
      expect(r.statusCode).toBe(404);
      expect(r.json()).toMatchObject({ codigo: "RECURSO_NAO_ENCONTRADO" });
    }
  });

  it("só aceita POST", async () => {
    const r = await app.inject({ method: "GET", url: ROTA, headers: { authorization: await assinar(["dono"]) } });
    expect(r.statusCode).toBe(404);
  });
});
