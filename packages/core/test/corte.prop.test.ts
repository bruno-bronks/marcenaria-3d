// Propriedades Z7–Z14 (docs/03-notacao-z/especificacao-formal.md §4).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { maxRectsBSSF, validarPlano, type PecaCorte } from "../src/index";

const N = Number(process.env.FC_RUNS ?? 500);

const arbCfg = fc.record({
  SW: fc.integer({ min: 300, max: 2730 }),
  SH: fc.integer({ min: 200, max: 1830 }),
  kerf: fc.integer({ min: 0, max: 10 }),
});

const arbPecas = fc.array(
  fc.record({ L: fc.integer({ min: 1, max: 3000 }), W: fc.integer({ min: 1, max: 2000 }), canRot: fc.boolean() }),
  { maxLength: 60 },
).map((ps) => ps.map((p, i): PecaCorte<{ code: string }> => ({ ...p, part: { code: `P${i + 1}` } })));

describe("Z7–Z14: todo plano produzido pela estratégia rápida satisfaz o invariante PlanoDeCorte", () => {
  it("validarPlano não encontra violações", () => {
    fc.assert(fc.property(arbCfg, arbPecas, ({ SW, SH, kerf }, pecas) => {
      const r = maxRectsBSSF.empacotar(pecas, SW, SH, kerf);
      expect(validarPlano(pecas, r, SW, SH, kerf)).toEqual([]);
    }), { numRuns: N });
  });

  it("peças pequenas e numerosas (stress de sobreposição)", () => {
    const pequenas = fc.array(
      fc.record({ L: fc.integer({ min: 20, max: 400 }), W: fc.integer({ min: 20, max: 400 }), canRot: fc.boolean() }),
      { minLength: 30, maxLength: 120 },
    ).map((ps) => ps.map((p, i) => ({ ...p, part: { code: `P${i + 1}` } })));
    fc.assert(fc.property(arbCfg, pequenas, ({ SW, SH, kerf }, pecas) => {
      expect(validarPlano(pecas, maxRectsBSSF.empacotar(pecas, SW, SH, kerf), SW, SH, kerf)).toEqual([]);
    }), { numRuns: Math.max(50, N / 5) });
  });
});

describe("validarPlano detecta violações (o validador também é testado)", () => {
  const p = (code: string, L: number, W: number, canRot = true) => ({ L, W, canRot, part: { code } });

  it("sobreposição considerando kerf (Z11)", () => {
    const pecas = [p("A", 100, 100), p("B", 100, 100)];
    const plano = { over: [], sheets: [{ area: 20000, free: [], used: [
      { x: 0, y: 0, w: 100, h: 100, rot: false, p: pecas[0]! },
      { x: 102, y: 0, w: 100, h: 100, rot: false, p: pecas[1]! },
    ] }] };
    expect(validarPlano(pecas, plano, 1000, 1000, 4).map((v) => v.invariante)).toContain("Z11");
    expect(validarPlano(pecas, plano, 1000, 1000, 2)).toEqual([]);
  });

  it("fora da área útil (Z8), rotação com veio (Z10), peça perdida (Z7), sobra indevida (Z12), chapa vazia (Z13)", () => {
    const a = p("A", 300, 100, false), b = p("B", 50, 50), c = p("C", 10, 10);
    const plano = { over: [b], sheets: [
      { area: 30000, free: [], used: [{ x: 950, y: 0, w: 100, h: 300, rot: true, p: a }] },
      { area: 0, free: [], used: [] },
    ] };
    const inv = validarPlano([a, b, c], plano, 1000, 1000, 0).map((v) => v.invariante);
    expect(inv).toEqual(expect.arrayContaining(["Z7", "Z8", "Z10", "Z12", "Z13"]));
  });

  it("dimensão alterada (Z9)", () => {
    const a = p("A", 300, 100);
    const plano = { over: [], sheets: [{ area: 1, free: [], used: [{ x: 0, y: 0, w: 299, h: 100, rot: false, p: a }] }] };
    expect(validarPlano([a], plano, 1000, 1000, 0).map((v) => v.invariante)).toContain("Z9");
  });
});
