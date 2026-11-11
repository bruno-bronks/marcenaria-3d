// Notação Z §6 (Z26–Z28): propriedades da flecha de prateleira.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { espessuraQueAtende, flechaPrateleira, nivelFlecha, vaoMaximo } from "../src/index";

const arb = fc.record({
  L: fc.integer({ min: 150, max: 2400 }),
  W: fc.integer({ min: 100, max: 800 }),
  t: fc.integer({ min: 6, max: 40 }),
  E: fc.integer({ min: 800, max: 12000 }),
  cargaKgM: fc.integer({ min: 1, max: 120 }),
});
const ORDEM = { nenhum: 0, atencao: 1, critico: 2 } as const;
const OPC = { numRuns: 2000 };

describe("Z26: nível pela flecha imediata", () => {
  it("crítico ⇔ δ > L/150; atenção ⇔ L/300 < δ ≤ L/150", () => {
    fc.assert(fc.property(arb, (x) => {
      const d = flechaPrateleira(x), n = nivelFlecha(d, x.L);
      return (n === "critico") === d > x.L / 150 && (n === "atencao") === (d > x.L / 300 && d <= x.L / 150) && (n === "nenhum") === d <= x.L / 300;
    }), OPC);
  });
});

describe("Z27: monotonia", () => {
  it("δ cresce com L e carga; decresce com t, W e E", () => {
    fc.assert(fc.property(arb, (x) => {
      const d = flechaPrateleira(x);
      return flechaPrateleira({ ...x, L: x.L + 1 }) > d && flechaPrateleira({ ...x, cargaKgM: x.cargaKgM + 1 }) > d
        && flechaPrateleira({ ...x, t: x.t + 1 }) < d && flechaPrateleira({ ...x, W: x.W + 1 }) < d && flechaPrateleira({ ...x, E: x.E + 1 }) < d;
    }), OPC);
  });
  it("o nível nunca melhora quando o vão aumenta ou a carga sobe", () => {
    fc.assert(fc.property(arb, fc.integer({ min: 1, max: 600 }), (x, mais) => {
      const n = ORDEM[nivelFlecha(flechaPrateleira(x), x.L)];
      return ORDEM[nivelFlecha(flechaPrateleira({ ...x, L: x.L + mais }), x.L + mais)] >= n
        && ORDEM[nivelFlecha(flechaPrateleira({ ...x, cargaKgM: x.cargaKgM + mais }), x.L)] >= n;
    }), OPC);
  });
});

describe("Z28: sugestões corretas e mínimas", () => {
  it("espessura sugerida atende e é a menor das disponíveis que atende", () => {
    fc.assert(fc.property(arb, fc.uniqueArray(fc.integer({ min: 6, max: 60 }), { minLength: 1, maxLength: 6 }), (x, esp) => {
      const s = espessuraQueAtende(x, esp);
      const atende = (t: number) => flechaPrateleira({ ...x, t }) <= x.L / 300;
      if (s === null) return esp.every((t) => !atende(t));
      return esp.includes(s) && atende(s) && esp.filter((t) => t < s).every((t) => !atende(t));
    }), OPC);
  });
  it("vão máximo: inteiro, atende, e 1 mm a mais não atende", () => {
    fc.assert(fc.property(arb, (x) => {
      const v = vaoMaximo(x);
      const atende = (L: number) => flechaPrateleira({ ...x, L }) <= L / 300;
      return Number.isInteger(v) && v >= 1 && atende(v) && !atende(v + 1);
    }), OPC);
  });
});
