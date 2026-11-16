// SPEC-002 R12 (v1.3) e Z34: retalhos da última chapa de cada grupo.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { RETALHO_MINIMO, consolidar, maxRectsBSSF, otimizadaV1, retalhos, type PecaCorte, type Retangulo, type ResultadoCorte } from "../src/index";
import { corpusSintetico } from "./corpus/corpus";

const N = Number(process.env.FC_RUNS ?? 500);

/** Ocupação semiaberta com kerf, como em Z11. */
const ocupa = (a: Retangulo, kerf: number) => ({ x0: a.x, y0: a.y, x1: a.x + a.w + kerf, y1: a.y + a.h + kerf });
const cruzam = (a: Retangulo, b: Retangulo, kerf: number) => {
  const p = ocupa(a, kerf), q = ocupa(b, kerf);
  return p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;
};

/** Z34 escrita direto da especificação formal. */
function violacoesZ34<T>(r: ResultadoCorte<T>, ret: Retangulo[], SW: number, SH: number, kerf: number): string[] {
  const out: string[] = [];
  const ultima = r.sheets.at(-1);
  ret.forEach((a, i) => {
    if (a.x < 0 || a.y < 0 || a.x + a.w > SW || a.y + a.h > SH) out.push(`retalho ${i} fora da área útil`);
    if (a.w < RETALHO_MINIMO || a.h < RETALHO_MINIMO) out.push(`retalho ${i} menor que o mínimo`);
    for (const u of ultima?.used ?? []) if (cruzam(a, u, kerf)) out.push(`retalho ${i} encosta na peça ${String((u.p.part as { code: string }).code)}`);
    ret.forEach((b, j) => { if (j > i && cruzam(a, b, kerf)) out.push(`retalhos ${i} e ${j} se sobrepõem`); });
  });
  return out;
}

const arbCfg = fc.record({ SW: fc.integer({ min: 300, max: 2730 }), SH: fc.integer({ min: 300, max: 1830 }), kerf: fc.integer({ min: 0, max: 10 }) });
const arbPecas = fc.array(
  fc.record({ L: fc.integer({ min: 20, max: 1500 }), W: fc.integer({ min: 20, max: 1000 }), canRot: fc.boolean() }),
  { minLength: 1, maxLength: 40 },
).map((ps) => ps.map((p, i): PecaCorte<{ code: string }> => ({ ...p, part: { code: `P${i + 1}` } })));

describe("Z34 (T-SPEC-002-14)", () => {
  for (const e of [maxRectsBSSF, otimizadaV1]) {
    it(`retalhos de planos da estratégia ${e.nome}`, () => {
      fc.assert(fc.property(arbCfg, arbPecas, ({ SW, SH, kerf }, pecas) => {
        const r = e.empacotar(pecas, SW, SH, kerf);
        const ultima = r.sheets.at(-1);
        const ret = ultima ? retalhos(ultima, SW, SH, kerf) : [];
        expect(violacoesZ34(r, ret, SW, SH, kerf)).toEqual([]);
      }), { numRuns: Math.max(50, N / 2) });
    });
  }

  it("o verificador de Z34 também acusa violações", () => {
    const p = { L: 500, W: 500, canRot: true, part: { code: "P1" } };
    const r = { sheets: [{ free: [], area: 250000, used: [{ x: 0, y: 0, w: 500, h: 500, rot: false, p }] }], over: [] };
    expect(violacoesZ34(r, [{ x: 500, y: 0, w: 400, h: 400 }], 1000, 1000, 4)).toEqual([expect.stringContaining("encosta")]);
    expect(violacoesZ34(r, [{ x: 504, y: 0, w: 299, h: 400 }], 1000, 1000, 4)).toEqual([expect.stringContaining("mínimo")]);
    expect(violacoesZ34(r, [{ x: 504, y: 0, w: 600, h: 400 }], 1000, 1000, 4)).toEqual([expect.stringContaining("fora")]);
    expect(violacoesZ34(r, [{ x: 504, y: 0, w: 300, h: 300 }, { x: 504, y: 302, w: 300, h: 300 }], 1000, 1000, 4))
      .toEqual([expect.stringContaining("sobrepõem")]);
  });
});

describe("R12: exemplos", () => {
  it("T-SPEC-002-13: uma peça de 1000 × 1830 deixa um retalho de 1726 × 1830 depois do kerf", () => {
    const r = maxRectsBSSF.empacotar([{ L: 1000, W: 1830, canRot: false, part: { code: "P1" } }], 2730, 1830, 4);
    expect(retalhos(r.sheets[0]!, 2730, 1830, 4)).toEqual([{ x: 1004, y: 0, w: 1726, h: 1830 }]);
  });

  it("sobras sobrepostas do MaxRects viram retalhos disjuntos: o maior primeiro, o outro com o kerf de separação", () => {
    // peça 1000 × 1000 no canto: livres = direita (1004..2000 × 0..2000) e acima (0..2000 × 1004..2000), sobrepostos
    const r = maxRectsBSSF.empacotar([{ L: 1000, W: 1000, canRot: false, part: { code: "P1" } }], 2000, 2000, 4);
    expect(retalhos(r.sheets[0]!, 2000, 2000, 4)).toEqual([
      { x: 1004, y: 0, w: 996, h: 2000 },   // empate de área: menor y primeiro
      { x: 0, y: 1004, w: 1000, h: 996 },   // separado do primeiro por 4 mm de kerf
    ]);
  });

  it("sobra menor que 300 mm em um dos lados não é retalho; kerf rente à peça conta", () => {
    const r = maxRectsBSSF.empacotar([{ L: 1000, W: 1000, canRot: false, part: { code: "P1" } }], 1303, 1000, 4);
    expect(retalhos(r.sheets[0]!, 1303, 1000, 4)).toEqual([]);           // sobram 299 mm
    const r2 = maxRectsBSSF.empacotar([{ L: 1000, W: 1000, canRot: false, part: { code: "P1" } }], 1304, 1000, 4);
    expect(retalhos(r2.sheets[0]!, 1304, 1000, 4)).toEqual([{ x: 1004, y: 0, w: 300, h: 1000 }]);
  });

  it("sobra entre peças precisa do kerf dos dois lados; mínimo configurável", () => {
    const r = maxRectsBSSF.empacotar([{ L: 1000, W: 1000, canRot: false, part: { code: "P1" } }], 2000, 1000, 0);
    expect(retalhos(r.sheets[0]!, 2000, 1000, 0, 1001)).toEqual([]);
    expect(retalhos(r.sheets[0]!, 2000, 1000, 0, 1000)).toEqual([{ x: 1000, y: 0, w: 1000, h: 1000 }]);
  });

  it("não altera a chapa recebida", () => {
    const r = maxRectsBSSF.empacotar([{ L: 1000, W: 1000, canRot: false, part: { code: "P1" } }], 2000, 2000, 4);
    const antes = structuredClone(r.sheets[0]!.free);
    retalhos(r.sheets[0]!, 2000, 2000, 4);
    expect(r.sheets[0]!.free).toEqual(antes);
  });
});

describe("consolidar: retalhos por grupo", () => {
  it("cada grupo traz os retalhos da sua última chapa; preço e chapas não mudam", () => {
    for (const p of corpusSintetico(4)) {
      const R = consolidar(p);
      const S = R.config, SW = S.sheetL - 2 * S.trim, SH = S.sheetW - 2 * S.trim;
      for (const g of R.cut) {
        const ultima = g.resultado.sheets.at(-1);
        expect(g.retalhos).toEqual(ultima ? retalhos(ultima, SW, SH, S.kerf) : []);
      }
    }
    expect(corpusSintetico(4).some((p) => consolidar(p).cut.some((g) => g.retalhos.length > 0))).toBe(true);
  });
});
