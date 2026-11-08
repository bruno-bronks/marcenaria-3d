// Propriedades Z1–Z6 (docs/03-notacao-z/especificacao-formal.md §3) + determinismo (RNF-013).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { canecos, gerarPecas, hashCanonico } from "../src/index";
import { arbModuloValido } from "./arbitrarios";

const N = Number(process.env.FC_RUNS ?? 500);

describe("Z1–Z5: invariantes de gerarPecas", () => {
  it("Z1 pertencimento, Z2 espessura, papel=fundo ⇒ 6 mm sem fita e sem veio", () => {
    fc.assert(fc.property(arbModuloValido, (m) => {
      for (const p of gerarPecas(m)) {
        expect(p.mod).toBe(m.id);
        if (p.role === "fundo") {
          expect(p.t).toBe(6);
          expect(p.edges).toEqual([0, 0, 0, 0]);
          expect(p.grain).toBe(false);
        } else expect(p.t).toBe(m.t);
      }
    }), { numRuns: N });
  });

  it("Z3/Z4/Z5: quantidade de peças por tipo", () => {
    fc.assert(fc.property(arbModuloValido, (m) => {
      const p = gerarPecas(m);
      if (m.type === "painel") expect(p).toHaveLength(1);
      else if (m.type === "tampo") expect(p).toHaveLength(2);
      else expect(p.filter((x) => x.role === "fundo" && x.L === m.h && x.W === m.w)).toHaveLength(1);
    }), { numRuns: N });
  });

  it("medidas positivas e peça contida no volume do módulo (frentes podem avançar t)", () => {
    fc.assert(fc.property(arbModuloValido, (m) => {
      for (const p of gerarPecas(m)) {
        expect(p.L, p.nome).toBeGreaterThan(0);
        expect(p.W, p.nome).toBeGreaterThan(0);
        expect(Math.min(p.x0, p.y0, p.z0), p.nome).toBeGreaterThanOrEqual(0);
        expect(p.x0 + p.sx, p.nome).toBeLessThanOrEqual(m.w + 1e-9);
        expect(p.y0 + p.sy, p.nome).toBeLessThanOrEqual(m.h + 1e-9);
        expect(p.z0 + p.sz, p.nome).toBeLessThanOrEqual(m.d + m.t + 1e-9);
      }
    }), { numRuns: N });
  });

  it("chaves de peça únicas dentro do módulo (necessário para overrides — RF-005)", () => {
    fc.assert(fc.property(arbModuloValido, (m) => {
      const keys = gerarPecas(m).map((p) => p.key);
      expect(new Set(keys).size).toBe(keys.length);
    }), { numRuns: N });
  });
});

describe("Z6: canecos", () => {
  it("entre 2 e 5 e monotônico na altura da porta", () => {
    fc.assert(fc.property(fc.integer({ min: 201, max: 3000 }), fc.integer({ min: 0, max: 500 }), (L, delta) => {
      const a = canecos(L, 400, true).length, b = canecos(L + delta, 400, true).length;
      expect(a).toBeGreaterThanOrEqual(2);
      expect(a).toBeLessThanOrEqual(5);
      expect(b).toBeGreaterThanOrEqual(a);
    }), { numRuns: N });
  });

  it("furos dentro da porta", () => {
    fc.assert(fc.property(fc.integer({ min: 201, max: 3000 }), fc.integer({ min: 100, max: 1200 }), fc.boolean(), (L, W, left) => {
      for (const f of canecos(L, W, left)) {
        expect(f.x).toBeGreaterThanOrEqual(0);
        expect(f.x).toBeLessThanOrEqual(L);
        expect(f.y).toBeGreaterThanOrEqual(0);
        expect(f.y).toBeLessThanOrEqual(W);
      }
    }), { numRuns: N });
  });
});

describe("RNF-013: determinismo", () => {
  it("gerarPecas é função: mesma entrada → mesmo hash; entrada não é mutada", () => {
    fc.assert(fc.property(arbModuloValido, (m) => {
      const antes = hashCanonico(m);
      const h1 = hashCanonico(gerarPecas(m));
      const h2 = hashCanonico(gerarPecas(structuredClone(m)));
      expect(h1).toBe(h2);
      expect(hashCanonico(m)).toBe(antes);
    }), { numRuns: Math.min(N, 200) });
  });
});
