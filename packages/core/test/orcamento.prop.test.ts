// Propriedades Z15–Z19, T1, T2 (docs/03-notacao-z/especificacao-formal.md §5).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import projetos from "./caracterizacao/projetos.golden.json";
import { consolidar, paraCentavos, precoVenda, ratearCentavos, type Projeto } from "../src/index";

const N = Number(process.env.FC_RUNS ?? 500);
const arbCfg = fc.record({
  margem: fc.integer({ min: 0, max: 300 }),
  impostos: fc.integer({ min: 0, max: 100 }),
  descontoVista: fc.integer({ min: 0, max: 100 }),
});

describe("T1/T2: preço de venda", () => {
  it("total ≥ comMargem ≥ custo ≥ 0 e vista ≤ total", () => {
    fc.assert(fc.property(fc.double({ min: 0, max: 1e7, noNaN: true }), arbCfg, (custo, cfg) => {
      const r = precoVenda(custo, cfg);
      expect(r.comMargem).toBeGreaterThanOrEqual(custo);
      expect(r.total).toBeGreaterThanOrEqual(r.comMargem);
      expect(r.vista).toBeLessThanOrEqual(r.total);
      expect(r.vista).toBeGreaterThanOrEqual(0);
    }), { numRuns: N });
  });

  it("Z17: total × (1 − min(impostos,60)/100) = comMargem", () => {
    fc.assert(fc.property(fc.double({ min: 0, max: 1e7, noNaN: true }), arbCfg, (custo, cfg) => {
      const r = precoVenda(custo, cfg);
      expect(r.total * (1 - Math.min(cfg.impostos, 60) / 100)).toBeCloseTo(r.comMargem, 4);
    }), { numRuns: N });
  });
});

describe("Z19: rateio em centavos fecha o total", () => {
  it("Σ partes = total, partes ≥ 0, proporcional ±1 centavo", () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 1e9 }),
      fc.array(fc.integer({ min: 0, max: 1e7 }), { minLength: 1, maxLength: 40 }),
      (total, areas) => {
        const partes = ratearCentavos(total, areas);
        expect(partes).toHaveLength(areas.length);
        expect(partes.reduce((a, b) => a + b, 0)).toBe(total);
        const soma = areas.reduce((a, b) => a + b, 0);
        partes.forEach((v, i) => {
          expect(v).toBeGreaterThanOrEqual(0);
          if (soma > 0) expect(Math.abs(v - (total * areas[i]!) / soma)).toBeLessThanOrEqual(areas.length);
        });
      },
    ), { numRuns: N });
  });
});

describe("Z15–Z19 sobre os projetos de referência", () => {
  for (const caso of projetos) {
    it(caso.nome, () => {
      const R = consolidar(caso.entrada as unknown as Projeto);
      const S = R.config;
      expect(R.custo).toBeCloseTo(R.matCost + R.fitaCost + R.hwCost + R.mo + S.instalacao + S.frete, 6);
      expect(R.centavos.perMod.reduce((a, b) => a + b.valor, 0)).toBe(R.centavos.total);
      expect(R.centavos.total).toBe(paraCentavos(R.total));
    });
  }
});
