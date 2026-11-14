// SPEC-002 v1.2 R10–R16 e Notação Z: Z7–Z14 para cada heurística e para otimizada-v1, Z32 (nunca piorar),
// Z33 (determinismo) e R15 (versão congelada, por resultado dourado no corpus).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  consolidar, estrategiaPorNome, hashCanonico, maxRectsBSSF, otimizadaV1, validarPlano,
  type PecaCorte, type ResultadoCorte,
} from "../src/index";
import { HEURISTICAS, empacotarCom, ordenarPorArea } from "../src/corte/heuristicas";
import { criarOtimizada, type Tentativa } from "../src/corte/otimizada";
import { corpusSintetico } from "./corpus/corpus";
import golden from "./caracterizacao/corte-otimizado.golden.json";

const N = Number(process.env.FC_RUNS ?? 500);

const arbCfg = fc.record({
  SW: fc.integer({ min: 300, max: 2730 }),
  SH: fc.integer({ min: 200, max: 1830 }),
  kerf: fc.integer({ min: 0, max: 10 }),
});
const arbPecas = fc.array(
  fc.record({ L: fc.integer({ min: 1, max: 3000 }), W: fc.integer({ min: 1, max: 2000 }), canRot: fc.boolean() }),
  { maxLength: 40 },
).map((ps) => ps.map((p, i): PecaCorte<{ code: string }> => ({ ...p, part: { code: `P${i + 1}` } })));
const arbPequenas = fc.array(
  fc.record({ L: fc.integer({ min: 20, max: 900 }), W: fc.integer({ min: 20, max: 600 }), canRot: fc.boolean() }),
  { minLength: 10, maxLength: 60 },
).map((ps) => ps.map((p, i): PecaCorte<{ code: string }> => ({ ...p, part: { code: `P${i + 1}` } })));

const ultimaArea = <T>(r: ResultadoCorte<T>) => r.sheets.at(-1)?.area ?? 0;

describe("Z7–Z14 para cada heurística MaxRects (SPEC-002 R10)", () => {
  for (const h of HEURISTICAS) {
    it(h, () => {
      fc.assert(fc.property(arbCfg, arbPecas, ({ SW, SH, kerf }, pecas) => {
        const r = empacotarCom(ordenarPorArea(pecas), SW, SH, kerf, h);
        expect(validarPlano(pecas, r, SW, SH, kerf)).toEqual([]);
      }), { numRuns: Math.max(50, N / 2) });
    });
  }

  it("bssf com ordenação por área é exatamente a estratégia rápida", () => {
    fc.assert(fc.property(arbCfg, arbPequenas, ({ SW, SH, kerf }, pecas) => {
      expect(empacotarCom(ordenarPorArea(pecas), SW, SH, kerf, "bssf")).toEqual(maxRectsBSSF.empacotar(pecas, SW, SH, kerf));
    }), { numRuns: Math.max(50, N / 5) });
  });
});

describe("otimizada-v1", () => {
  it("Z7–Z14: o plano é válido", () => {
    fc.assert(fc.property(arbCfg, arbPecas, ({ SW, SH, kerf }, pecas) => {
      expect(validarPlano(pecas, otimizadaV1.empacotar(pecas, SW, SH, kerf), SW, SH, kerf)).toEqual([]);
    }), { numRuns: Math.max(50, N / 5) });
  });

  it("Z32: nunca usa mais chapas que a rápida e, empatando, nunca deixa a última mais cheia", () => {
    fc.assert(fc.property(arbCfg, arbPequenas, ({ SW, SH, kerf }, pecas) => {
      const o = otimizadaV1.empacotar(pecas, SW, SH, kerf), r = maxRectsBSSF.empacotar(pecas, SW, SH, kerf);
      expect(o.sheets.length).toBeLessThanOrEqual(r.sheets.length);
      if (o.sheets.length === r.sheets.length) expect(ultimaArea(o)).toBeLessThanOrEqual(ultimaArea(r));
    }), { numRuns: Math.max(50, N / 5) });
  });

  it("Z33: a mesma entrada dá sempre o mesmo plano", () => {
    fc.assert(fc.property(arbCfg, arbPequenas, ({ SW, SH, kerf }, pecas) => {
      expect(otimizadaV1.empacotar(pecas, SW, SH, kerf)).toEqual(otimizadaV1.empacotar(pecas, SW, SH, kerf));
    }), { numRuns: Math.max(30, N / 10) });
  });

  it("R16: traz a referência da rápida no mesmo grupo", () => {
    fc.assert(fc.property(arbCfg, arbPequenas, ({ SW, SH, kerf }, pecas) => {
      const r = maxRectsBSSF.empacotar(pecas, SW, SH, kerf);
      expect(otimizadaV1.empacotar(pecas, SW, SH, kerf).referencia).toEqual({ estrategia: "rapida", chapas: r.sheets.length, area: ultimaArea(r) });
    }), { numRuns: Math.max(30, N / 10) });
  });

  it("T-SPEC-002-09: quatro quartos de chapa sem veio cabem em 1 chapa (a rápida usa 2)", () => {
    const pecas = [1, 2, 3, 4].map((i) => ({ L: 1365, W: 915, canRot: true, part: { code: `P${i}` } }));
    const r = otimizadaV1.empacotar(pecas, 2730, 1830, 0);
    expect(r.sheets).toHaveLength(1);
    expect(r.referencia).toEqual({ estrategia: "rapida", chapas: 2, area: 1365 * 915 });
  });

  it("sem peças: nenhuma chapa", () => {
    expect(otimizadaV1.empacotar([], 2730, 1830, 4)).toEqual({ sheets: [], over: [], referencia: { estrategia: "rapida", chapas: 0, area: 0 } });
  });

  it("peça que não cabe vai para a sobra, como na rápida (Z12)", () => {
    const pecas = [{ L: 3000, W: 1000, canRot: true, part: { code: "P1" } }, { L: 500, W: 400, canRot: true, part: { code: "P2" } }];
    const r = otimizadaV1.empacotar(pecas, 2730, 1830, 4);
    expect(r.over.map((p) => p.part.code)).toEqual(["P1"]);
    expect(r.sheets).toHaveLength(1);
  });

  it("R11: se a melhor tentativa violar o invariante, devolve a rápida", () => {
    const quebrada: Tentativa = (pecas) => ({ sheets: [], over: [...pecas] }); // "0 chapas", mas Z12 violado
    const pecas = [{ L: 500, W: 400, canRot: true, part: { code: "P1" } }];
    const r = criarOtimizada("teste", [quebrada]).empacotar(pecas, 2730, 1830, 4);
    expect(r.sheets).toHaveLength(1);
    expect(r.over).toEqual([]);
  });

  it("R10: com empate em chapas, fica com a tentativa que deixa a última mais vazia", () => {
    // 600 × 400 útil: P1 (500 × 400) e P2 (300 × 200) não cabem juntas → 2 chapas em qualquer ordem
    const pecas = [{ L: 500, W: 400, canRot: false, part: { code: "P1" } }, { L: 300, W: 200, canRot: false, part: { code: "P2" } }];
    const invertida: Tentativa = (ps, SW, SH, kerf) => empacotarCom([ps[1]!, ps[0]!], SW, SH, kerf, "bssf");
    const r = criarOtimizada("teste", [invertida]).empacotar(pecas, 600, 400, 0);
    expect(r.sheets.map((s) => s.used[0]!.p.part.code)).toEqual(["P1", "P2"]); // a rápida (1ª) deixa só P2 na última
    const so = criarOtimizada("teste", []).empacotar(pecas, 600, 400, 0);
    expect(so.sheets.map((s) => s.area)).toEqual([200000, 60000]);
  });

  it("R10: uma tentativa que economiza chapa vence a rápida", () => {
    const pecas = [1, 2, 3, 4].map((i) => ({ L: 1365, W: 915, canRot: true, part: { code: `P${i}` } }));
    const semGirar: Tentativa = (ps, SW, SH, kerf) => empacotarCom(ps.map((p) => ({ ...p, canRot: false })), SW, SH, kerf, "bssf");
    // a tentativa troca as peças (cópias sem rotação): o validador recusa (Z7), e a resposta é a rápida
    expect(criarOtimizada("teste", [semGirar]).empacotar(pecas, 2730, 1830, 0).sheets).toHaveLength(2);
    const bl: Tentativa = (ps, SW, SH, kerf) => empacotarCom(ordenarPorArea(ps), SW, SH, kerf, "bl"); // Bottom-Left não gira à toa
    expect(criarOtimizada("teste", [bl]).empacotar(pecas, 2730, 1830, 0).sheets).toHaveLength(1);
  });
});

describe("escolha por projeto (SPEC-002 R14, T-SPEC-002-12)", () => {
  it("estrategiaPorNome: rapida, otimizada-v1 e desconhecido = rápida", () => {
    expect(estrategiaPorNome("otimizada-v1")).toBe(otimizadaV1);
    expect(estrategiaPorNome("rapida")).toBe(maxRectsBSSF);
    expect(estrategiaPorNome(undefined)).toBe(maxRectsBSSF);
    expect(estrategiaPorNome("otimizada-v9")).toBe(maxRectsBSSF);
    expect(estrategiaPorNome("toString")).toBe(maxRectsBSSF);
  });

  it("projeto sem settings.corte calcula como antes (orçamentos emitidos continuam conferindo)", () => {
    for (const p of corpusSintetico(5)) {
      const semCampo = consolidar(p), rapida = consolidar({ ...p, settings: { corte: "rapida" } });
      expect(semCampo.centavos).toEqual(rapida.centavos);
      expect(semCampo.cut.map((g) => g.resultado)).toEqual(rapida.cut.map((g) => g.resultado));
      expect(semCampo.cut.every((g) => g.resultado.referencia === undefined)).toBe(true);
    }
  });

  it("consolidar usa settings.corte; a opção explícita ainda tem precedência", () => {
    const p = corpusSintetico(1)[0]!;
    const otim = consolidar({ ...p, settings: { corte: "otimizada-v1" } });
    expect(otim.cut.every((g) => g.resultado.referencia?.estrategia === "rapida")).toBe(true);
    const forcada = consolidar({ ...p, settings: { corte: "otimizada-v1" } }, { estrategia: maxRectsBSSF });
    expect(forcada.cut.every((g) => g.resultado.referencia === undefined)).toBe(true);
  });
});

describe("R15: otimizada-v1 congelada (resultado dourado no corpus)", () => {
  // Se este teste falhar, o comportamento de otimizada-v1 mudou: crie otimizada-v2 em vez de alterar a v1.
  const resumo = corpusSintetico().map((p) => {
    const r = consolidar({ ...p, settings: { corte: "otimizada-v1" } });
    return r.cut.map((g) => ({
      mat: g.mat, t: g.t,
      chapas: g.resultado.sheets.map((s) => s.used.map((u) => [u.p.part.code, u.x, u.y, u.w, u.h, u.rot ? 1 : 0])),
    }));
  });

  it("hash do resultado no corpus de 20 projetos", () => {
    expect(hashCanonico(resumo)).toBe(golden.hash);
  });

  it("no corpus, nunca usa mais chapas que a rápida", () => {
    for (const p of corpusSintetico()) {
      const o = consolidar({ ...p, settings: { corte: "otimizada-v1" } }), r = consolidar(p);
      const chapas = (x: typeof o) => x.cut.reduce((n, g) => n + g.resultado.sheets.length, 0);
      expect(chapas(o)).toBeLessThanOrEqual(chapas(r));
    }
  });
});
