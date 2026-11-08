// Testes de unidade dos ramos não cobertos por caracterização/propriedades.
import { describe, expect, it } from "vitest";
import {
  CATALOGO_BASE, CONFIG_PADRAO, consolidar, criarModulo, gerarPecas, jsonCanonico, normalizarProjeto,
  overridesOrfaos, paraCentavos, precoChapa, proximoX, ratearCentavos, validarModulo, type Modulo, type Projeto,
} from "../src/index";

const ids = () => { let n = 0; return () => `m${++n}`; };
const mod = (tipo: Modulo["type"], over: Partial<Modulo> = {}) => criarModulo(tipo, over, ids());
const campos = (m: Modulo) => validarModulo(m).map((v) => v.campo);

describe("normalizarProjeto (fixProject)", () => {
  it("aplica padrões, descarta tipos desconhecidos e não muta a entrada", () => {
    const entrada = {
      id: "p", name: "X", settings: { margem: 50 }, room: { w: 5000 },
      modules: [{ type: "balcao", id: "a", x: 10 }, { type: "geladeira", id: "b" }],
    } as unknown as Projeto;
    const copia = JSON.parse(JSON.stringify(entrada));
    const p = normalizarProjeto(entrada, ids());
    expect(entrada).toEqual(copia);
    expect(p.settings).toEqual({ ...CONFIG_PADRAO, margem: 50 });
    expect(p.room).toEqual({ w: 5000, d: 2600, h: 2650, wallR: false, floor: "madeira" });
    expect(p.client).toEqual({ name: "", phone: "", addr: "" });
    expect(p.modules).toHaveLength(1);
    expect(p.modules[0]).toMatchObject({ id: "a", x: 10, w: 800, ov: {} });
  });

  it("projeto vazio", () => {
    expect(normalizarProjeto({ id: "p", name: "v" } as unknown as Projeto, ids()).modules).toEqual([]);
  });
});

describe("proximoX (nextX)", () => {
  it("considera só a mesma faixa de altura, ignora tampos e usa a profundidade quando girado", () => {
    const mods = [
      mod("balcao", { x: 0, w: 800 }),
      mod("balcao", { x: 800, w: 600, rot: 90, d: 560 }),
      mod("aereo", { x: 0, w: 2000 }),
      mod("tampo", { x: 0, w: 3000 }),
    ];
    expect(proximoX(mods, "gaveteiro")).toBe(1360);
    expect(proximoX(mods, "aereo")).toBe(2000);
    expect(proximoX([], "balcao")).toBe(0);
  });
});

describe("overridesOrfaos (SPEC-001 R12)", () => {
  it("lista chaves de override sem peça correspondente", () => {
    const m = mod("estante", { ov: { "lat-e": { edges: [1, 1, 0, 0] }, "pt-9": { mat: "X" } } });
    expect(overridesOrfaos(m)).toEqual(["pt-9"]);
    expect(overridesOrfaos(mod("nicho"))).toEqual([]);
  });

  it("override substitui material e fita e acrescenta operações", () => {
    const m = mod("estante", { ov: { "lat-e": { mat: "BER-VSL", edges: [1, 1, 1, 1], ops: [{ k: "furo", x: 1, y: 1, d: 5 }] } } });
    const p = gerarPecas(m).find((x) => x.key === "lat-e")!;
    expect([p.mat, p.edges, p.ops.length]).toEqual(["BER-VSL", [1, 1, 1, 1], 1]);
  });
});

describe("validarModulo (SPEC-001 §3 + restrições da Fase F0)", () => {
  it("tipo desconhecido", () => {
    expect(validarModulo({ ...mod("balcao"), type: "geladeira" } as unknown as Modulo)[0]!.codigo).toBe("MODULO_TIPO_DESCONHECIDO");
  });
  it("espessura, rotação, largura e posição", () => {
    expect(campos(mod("balcao", { t: 12, rot: 45, w: 100, x: -1 }))).toEqual(["t", "rot", "w", "x"]);
  });
  it("painel", () => {
    expect(campos(mod("painel", { h: 100 }))).toEqual(["h"]);
    expect(campos(mod("painel", { h: 1000 }))).toEqual([]);
  });
  it("tampo", () => {
    expect(campos(mod("tampo", { h: 300, d: 100 }))).toEqual(["h", "d"]);
  });
  it("faixas de caixa e contagens", () => {
    expect(campos(mod("balcao", { h: 100, d: 100, doors: 7, drawers: 9, shelves: 13, div: 7 })))
      .toEqual(["h", "d", "doors", "drawers", "shelves", "div"]);
  });
  it("gaveta: profundidade mínima e altura de frente (a largura mínima de 150 já garante a contrafrente)", () => {
    expect(campos(mod("gaveteiro", { d: 200 }))).toEqual(["d"]);
    expect(campos(mod("gaveteiro", { w: 150, t: 25 }))).toEqual([]);
    expect(campos(mod("gaveteiro", { h: 300, drawers: 4 }))).toEqual(["drawers"]);
  });
  it("porta baixa demais", () => {
    expect(campos(mod("balcao", { h: 300, drawers: 1 }))).toContain("doors");
  });
  it("vão entre divisórias e altura interna", () => {
    expect(campos(mod("estante", { w: 400, div: 3 }))).toEqual(["div"]);
    expect(campos(mod("nicho", { h: 150, t: 25, shelves: 1, doors: 1, drawers: 1 }))).toEqual(expect.arrayContaining(["h"]));
  });
});

describe("precoChapa — bordas", () => {
  it("precos vazio → 0; sem precos e sem preco → 0; espessura ausente escala do mais próximo", () => {
    expect(precoChapa({ ref: "A", fab: "", nome: "", tipo: "chapa", cor: "#000000", precos: {} }, 18)).toBe(0);
    expect(precoChapa({ ref: "A", fab: "", nome: "", tipo: "acessorio", cor: "#000000" }, 18)).toBe(0);
    const frp = CATALOGO_BASE.find((i) => i.ref === "DTX-FRP")!;
    expect(precoChapa(frp, 25)).toBeCloseTo((372 * 25) / 18, 10);
  });
});

describe("dinheiro — bordas", () => {
  it("ratearCentavos: lista vazia, soma zero, total inválido", () => {
    expect(ratearCentavos(100, [])).toEqual([]);
    expect(ratearCentavos(100, [0, 0])).toEqual([100, 0]);
    expect(() => ratearCentavos(-1, [1])).toThrow(RangeError);
    expect(() => ratearCentavos(1.5, [1])).toThrow(RangeError);
  });
  it("paraCentavos normaliza -0 e valores comuns", () => {
    expect(Object.is(paraCentavos(-0.001), 0)).toBe(true);
    expect(paraCentavos(14361.702127659574)).toBe(1436170);
  });
});

describe("consolidar — opções", () => {
  it("usa catálogo informado (item customizado e preço de ferragem ausente)", () => {
    const m = mod("nicho", { mat: "MEU-MDF", matB: "MEU-MDF" });
    const catalogo = [...CATALOGO_BASE, { ref: "MEU-MDF", fab: "X", nome: "Meu MDF", tipo: "chapa", cor: "#FFFFFF", tex: "madeira", precos: { 18: 100, 6: 50 }, fita: 1 }];
    const R = consolidar({ id: "p", name: "n", modules: [m] }, { catalogo });
    expect(R.lines.every((l) => l.item?.ref === "MEU-MDF")).toBe(true);
    expect(R.cut.every((g) => g.wood)).toBe(true);
    expect(R.temSobra).toBe(false);
    const semMinifix = consolidar({ id: "p", name: "n", modules: [m] }, { catalogo: catalogo.filter((i) => i.ref !== "HAF-MINIFIX") });
    expect(semMinifix.hwLines.find((h) => h.ref === "HAF-MINIFIX")).toMatchObject({ item: null, unit: 0, cost: 0 });
  });

  it("projeto sem settings usa CONFIG_PADRAO; projeto sem módulos não divide por zero", () => {
    const R = consolidar({ id: "p", name: "vazio", modules: [] });
    expect(R.config).toEqual(CONFIG_PADRAO);
    expect(R.total).toBeCloseTo((450 + 180) * 1.35 / 0.94, 9);
    expect(R.centavos.perMod).toEqual([]);
  });
});

describe("jsonCanonico — bordas", () => {
  it("undefined em array vira null e em objeto é omitido", () => {
    expect(jsonCanonico([1, undefined, { a: undefined, b: null }])).toBe('[1,null,{"b":null}]');
    expect(jsonCanonico(undefined)).toBe("null");
  });
});
