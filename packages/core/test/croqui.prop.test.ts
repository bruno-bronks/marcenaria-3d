// SPEC-005 v1.5 R6–R8 (croqui do módulo); Z37 escrita a partir da especificação formal.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { criarModulo, croquiDoModulo, croquiSvg, gerarPecas, medidaCota, type Modulo } from "../src/index";
import { arbModuloValido } from "./arbitrarios";

const N = Number(process.env.FC_RUNS ?? 500);
const ids = () => { let n = 0; return () => `m${++n}`; };
const soma = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);
const perto = (a: number, b: number) => Math.abs(a - b) < 1e-6;

function violacoesZ37(m: Modulo): string[] {
  const out: string[] = [];
  const P = gerarPecas(m), c = croquiDoModulo(m, P);
  const temFrente = P.some((p) => p.role === "frente");
  if (!perto(c.frontal.largura, m.w)) out.push(`largura ${c.frontal.largura} ≠ ${m.w}`);
  if (!perto(c.frontal.altura, m.h)) out.push(`altura ${c.frontal.altura} ≠ ${m.h}`);
  if (!perto(c.profundidadeCorpo, m.d)) out.push(`profundidade do corpo ${c.profundidadeCorpo} ≠ ${m.d}`);
  if (!perto(c.profundidadeTotal, m.d + (temFrente ? m.t : 0))) out.push(`profundidade total ${c.profundidadeTotal}`);
  if (!perto(soma(c.cadeiaH), m.w)) out.push(`cadeia H soma ${soma(c.cadeiaH)}`);
  if (!perto(soma(c.cadeiaV), m.h)) out.push(`cadeia V soma ${soma(c.cadeiaV)}`);
  if (c.cadeiaFrentes.length && !perto(soma(c.cadeiaFrentes), m.h)) out.push(`cadeia das frentes soma ${soma(c.cadeiaFrentes)}`);
  for (const v of [...c.cadeiaH, ...c.cadeiaV, ...c.cadeiaFrentes]) if (!(v > 0)) out.push(`trecho de cadeia ${v}`);
  const latE = P.find((p) => p.key === "lat-e");
  const esperados = (latE?.ops ?? []).filter((o) => o.k === "furo" && ["A", "B"].includes(o.face ?? "A")).length;
  if (c.lateral.furos.length !== esperados) out.push(`furos na lateral ${c.lateral.furos.length} ≠ ${esperados}`);
  return out;
}

describe("Z37: o croqui é só projeção das peças", () => {
  it("módulos de caixa válidos, com e sem Sistema 32 e minifix", () => {
    const arb = fc.tuple(arbModuloValido.filter((m) => !m.panel && !m.top), fc.boolean(), fc.boolean())
      .map(([m, s32, minifix]) => ({ ...m, s32, minifix }));
    fc.assert(fc.property(arb, (m) => { expect(violacoesZ37(m)).toEqual([]); }), { numRuns: N });
  });

  it("furos da lateral ficam dentro do desenho da lateral", () => {
    fc.assert(fc.property(arbModuloValido.filter((m) => !m.panel && !m.top), (m0) => {
      const m = { ...m0, s32: true, minifix: true };
      const c = croquiDoModulo(m);
      for (const f of c.lateral.furos) {
        expect(f.x).toBeGreaterThan(0); expect(f.x).toBeLessThan(c.lateral.largura);
        expect(f.y).toBeGreaterThan(0); expect(f.y).toBeLessThan(c.lateral.altura);
      }
    }), { numRuns: Math.max(50, N / 5) });
  });

  it("qualquer módulo válido (inclusive painel e tampo) gera SVG determinístico, sem script nem referência externa", () => {
    fc.assert(fc.property(arbModuloValido, (m) => {
      const a = croquiSvg(croquiDoModulo(m)), b = croquiSvg(croquiDoModulo(structuredClone(m)));
      expect(a).toBe(b);
      expect(a.startsWith("<svg")).toBe(true);
      expect(a).not.toMatch(/<script|href=|NaN|Infinity|undefined/);
    }), { numRuns: Math.max(50, N / 5) });
  });
});

describe("exemplos da SPEC-005 v1.5", () => {
  it("T-SPEC-005-10: balcão 800 × 720 × 560, 18 mm, 1 divisória e 2 prateleiras", () => {
    const m = criarModulo("balcao", { div: 1, shelves: 2 }, ids());
    expect([m.w, m.h, m.d, m.t]).toEqual([800, 720, 560, 18]);
    const c = croquiDoModulo(m);
    expect(c.cadeiaH).toEqual([18, 373, 18, 373, 18]);
    expect(soma(c.cadeiaV)).toBeCloseTo(720, 6);
    expect(c.profundidadeCorpo).toBe(560);
    expect(c.profundidadeTotal).toBe(578);
    expect(c.frontal.nota).toBe("Folgas das frentes: 1,5 e 3 mm");   // pequenas demais para cotar no desenho
    const svg = croquiSvg(c);
    for (const t of ["Vista frontal", "Vista lateral esquerda", "Vista superior", ">373<", ">800<", ">720<", ">560<", ">578<"]) expect(svg).toContain(t);
  });

  it("T-SPEC-005-11: lateral com Sistema 32 mostra todos os furos de face da lateral esquerda", () => {
    const m = criarModulo("estante", { s32: true, minifix: true }, ids());
    const latE = gerarPecas(m).find((p) => p.key === "lat-e")!;
    const deFace = latE.ops.filter((o) => o.k === "furo" && ["A", "B"].includes(o.face ?? "A"));
    expect(deFace.length).toBeGreaterThan(100);
    expect(croquiDoModulo(m).lateral.furos).toHaveLength(deFace.length);
    // Fileira da frente a 37 mm da borda frontal: na vista lateral, a frente fica à direita.
    const c = croquiDoModulo(m);
    expect(c.lateral.furos.some((f) => perto(f.x, m.d - 37))).toBe(true);
  });

  it("frentes rotuladas pelo código quando recebe peças consolidadas", () => {
    const m = criarModulo("balcao", {}, ids());
    const P = gerarPecas(m).map((p, i) => ({ ...p, code: `P${i + 1}`, modName: m.nome }));
    const rotulos = croquiDoModulo(m, P).frontal.retangulos.flatMap((r) => (r.rotulo ? [r.rotulo] : []));
    expect(rotulos).toEqual(P.filter((p) => p.role === "frente").map((p) => p.code));
  });

  it("medida da cota com vírgula e até 1 casa", () => {
    expect(medidaCota(373)).toBe("373");
    expect(medidaCota(168.75)).toBe("168,8");
    expect(medidaCota(0.04)).toBe("0");
  });

  it("nome do módulo escapado no SVG", () => {
    const m = { ...criarModulo("nicho", {}, ids()), nome: `<b>"x"</b>` };
    expect(croquiSvg(croquiDoModulo(m))).toContain("Croqui de &lt;b&gt;&quot;x&quot;&lt;/b&gt;");
  });
});
