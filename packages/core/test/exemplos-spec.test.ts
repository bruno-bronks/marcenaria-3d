// Exemplos das SPECs (T-SPEC-*). Cada teste leva o ID do exemplo no nome.
import { describe, expect, it } from "vitest";
import {
  calcularFerragens, canecos, criarModulo, gerarPecas, maxRectsBSSF, maxRectsBSSFLegado, paraCentavos, precoVenda,
  ratearCentavos, validarModulo, validarPlano, metrosDeFita, overridesOrfaos, proximoX, normalizarProjeto,
  precoChapa, CATALOGO_BASE, consolidar,
} from "../src/index";

const ids = () => { let n = 0; return () => `m${++n}`; };
const nomes = (m: ReturnType<typeof criarModulo>) => gerarPecas(m).map((p) => p.nome);

describe("SPEC-001 — módulo paramétrico", () => {
  it("T-SPEC-001-01: balcão padrão", () => {
    const m = criarModulo("balcao", {}, ids());
    expect([m.w, m.h, m.d, m.y, m.doors, m.drawers, m.shelves]).toEqual([800, 720, 560, 100, 2, 1, 1]);
    const p = gerarPecas(m);
    const por = (k: string) => p.find((x) => x.key === k)!;
    expect([por("fundo").L, por("fundo").W, por("fundo").t, por("fundo").edges]).toEqual([720, 800, 6, [0, 0, 0, 0]]);
    expect([por("lat-e").L, por("lat-e").W, por("lat-e").t]).toEqual([720, 554, 18]);
    expect([por("base").L, por("base").W]).toEqual([764, 554]);
    expect(p.filter((x) => x.key.startsWith("fg-"))).toHaveLength(1);
    expect(p.filter((x) => x.key.startsWith("pt-"))).toHaveLength(2);
    expect(nomes(m)).toContain("Travessa divisória");
  });

  it("T-SPEC-001-02: canecos de porta de 700 mm", () => {
    expect(canecos(700, 397, true).map((f) => [f.x, f.y])).toEqual([[100, 22.5], [600, 22.5]]);
  });

  it("T-SPEC-001-03: canecos de porta de 2297 mm abrindo à direita", () => {
    const f = canecos(2297, 447, false);
    expect(f).toHaveLength(5);
    expect(f[0]!.x).toBe(100);
    expect(f[4]!.x).toBe(2197);
    expect(f.every((o) => o.y === 424.5 && o.d === 35 && o.auto)).toBe(true);
  });

  it("T-SPEC-001-04: painel 1800 × 1000", () => {
    const p = gerarPecas(criarModulo("painel", {}, ids()));
    expect(p).toHaveLength(1);
    expect([p[0]!.L, p[0]!.W, p[0]!.edges]).toEqual([1800, 1000, [1, 1, 1, 1]]);
  });

  it("T-SPEC-001-05: gaveteiro padrão", () => {
    const m = criarModulo("gaveteiro", {}, ids());
    const p = gerarPecas(m);
    expect(p).toHaveLength(29);
    expect(p.some((x) => x.door || x.shelf || x.key === "trav")).toBe(false);
    const hw = calcularFerragens(m, p);
    expect(hw["FGV-TEL-45"]).toBe(4);
    expect(hw["GEN-PE-100"]).toBe(4);
    expect(hw["BLM-71B3550"]).toBeUndefined();
  });

  it("validarModulo aceita os padrões de todos os tipos", () => {
    for (const t of ["balcao", "aereo", "gaveteiro", "torre", "estante", "nicho", "painel", "tampo"] as const)
      expect(validarModulo(criarModulo(t, {}, ids())), t).toEqual([]);
  });

  it("validarModulo rejeita porta estreita demais para o caneco (achado do Z35)", () => {
    expect(validarModulo(criarModulo("balcao", { w: 150, doors: 4, drawers: 0, shelves: 0 }, ids())).map((x) => x.campo)).toContain("doors");
    expect(validarModulo(criarModulo("balcao", { w: 172, doors: 4, drawers: 0, shelves: 0 }, ids()))).toEqual([]);   // 172/4 − 3 = 40
  });

  it("validarModulo rejeita gaveta em caixa rasa (corrediça mínima de 250 mm sairia pelo fundo)", () => {
    const v = validarModulo(criarModulo("gaveteiro", { d: 200 }, ids()));
    expect(v.map((x) => x.campo)).toContain("d");
  });
});

describe("SPEC-002 — plano de corte", () => {
  const peca = (L: number, W: number, canRot = true) => ({ L, W, canRot, part: { code: `${L}x${W}` } });

  it("T-SPEC-002-01: peça do tamanho exato da área útil cabe", () => {
    const r = maxRectsBSSF.empacotar([peca(2730, 1830)], 2730, 1830, 4);
    expect(r.sheets).toHaveLength(1);
    expect(r.over).toHaveLength(0);
  });

  it("T-SPEC-002-02: peça maior que a chapa vai para a sobra", () => {
    const r = maxRectsBSSF.empacotar([peca(3000, 1000)], 2730, 1830, 4);
    expect(r.sheets).toHaveLength(0);
    expect(r.over).toHaveLength(1);
  });

  it("T-SPEC-002-03: quatro quartos de chapa com veio e kerf 0 = 1 chapa a 100 %", () => {
    const r = maxRectsBSSF.empacotar([1, 2, 3, 4].map(() => peca(1365, 915, false)), 2730, 1830, 0);
    expect(r.sheets).toHaveLength(1);
    expect(r.sheets[0]!.area).toBe(2730 * 1830);
  });

  it("T-SPEC-002-07: com rotação livre a heurística rápida usa 2 chapas (ótimo = 1) — referência para a estratégia otimizada", () => {
    const r = maxRectsBSSF.empacotar([1, 2, 3, 4].map(() => peca(1365, 915, true)), 2730, 1830, 0);
    expect(r.sheets).toHaveLength(2);
    expect(r.sheets[0]!.used[0]!.rot).toBe(true); // BSSF prefere girar: sobra 465 mm < 915 mm
  });

  it("T-SPEC-002-08: regressão do kerf entre peças (contraexemplo encontrado pelo fast-check)", () => {
    const tam: [number, number, boolean][] = [[20, 20, false], [20, 20, false], [20, 20, false], [22, 20, false], [20, 20, false], [20, 20, false],
      [67, 180, false], ...Array.from({ length: 16 }, (): [number, number, boolean] => [20, 20, false]), [23, 20, false], [180, 23, true],
      [20, 20, false], [138, 20, true], [20, 20, false], [20, 20, false], [20, 20, false]];
    const pecas = tam.map(([L, W, canRot], i) => ({ L, W, canRot, part: { code: `P${i + 1}` } }));
    const legado = maxRectsBSSFLegado.empacotar(pecas, 300, 200, 1);
    expect(validarPlano(pecas, legado, 300, 200, 1).map((v) => v.invariante)).toContain("Z11");
    expect(validarPlano(pecas, maxRectsBSSF.empacotar(pecas, 300, 200, 1), 300, 200, 1)).toEqual([]);
  });

  it("T-SPEC-002-04: veio impede rotação", () => {
    expect(maxRectsBSSF.empacotar([peca(400, 1000, false)], 1100, 500, 4).over).toHaveLength(1);
    const lisa = maxRectsBSSF.empacotar([peca(400, 1000, true)], 1100, 500, 4);
    expect(lisa.over).toHaveLength(0);
    expect(lisa.sheets[0]!.used[0]!.rot).toBe(true);
  });
});

describe("SPEC-003 — orçamento", () => {
  it("T-SPEC-003-01: margem 35 %, impostos 6 %, à vista 5 %", () => {
    const r = precoVenda(10000, { margem: 35, impostos: 6, descontoVista: 5 });
    expect(paraCentavos(r.comMargem)).toBe(1350000);
    expect(paraCentavos(r.total)).toBe(1436170);
    expect(paraCentavos(r.vista)).toBe(1364362);
  });

  it("T-SPEC-003-02: impostos acima de 60 % são limitados a 60 %", () => {
    expect(precoVenda(100, { margem: 0, impostos: 80, descontoVista: 0 }).total).toBeCloseTo(250, 10);
  });

  it("T-SPEC-003-03: fita de lateral 720 × 554 com C1, perda 10 %, R$ 1,90/m", () => {
    const m = metrosDeFita([{ L: 720, W: 554, edges: [1, 0, 0, 0] }], 10);
    expect(m).toBeCloseTo(0.792, 10);
    expect(paraCentavos(m * 1.9)).toBe(150);
  });

  it("T-SPEC-003-04: rateio fecha o total em centavos", () => {
    expect(ratearCentavos(10000, [1, 1, 1])).toEqual([3334, 3333, 3333]);
    expect(ratearCentavos(10000, [1, 3, 1])).toEqual([2000, 6000, 2000]);
  });

  it("paraCentavos arredonda meio-para-par (half-even)", () => {
    expect(paraCentavos(0.125)).toBe(12);
    expect(paraCentavos(0.135)).toBe(14);
    expect(paraCentavos(-0.125)).toBe(-12);
  });
});
