// SPEC-001 v1.3: R15 (Sistema 32), R26 (minifix), R27 (faces), R28 (campos ausentes = desligados); Z35–Z36.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { calcularFerragens, criarModulo, gerarPecas, geometria, type Modulo, type Operacao, type Peca } from "../src/index";
import { arbModuloValido } from "./arbitrarios";

const N = Number(process.env.FC_RUNS ?? 500);
const ids = () => { let n = 0; return () => `m${++n}`; };
const furos = (p: Peca | undefined, f: (o: Extract<Operacao, { k: "furo" }>) => boolean = () => true) =>
  (p?.ops ?? []).filter((o): o is Extract<Operacao, { k: "furo" }> => o.k === "furo" && f(o));
const de = (ps: Peca[], key: string) => ps.find((p) => p.key === key);
const face = (o: Operacao) => o.face ?? "A";

/** Z35 escrita a partir da especificação formal. */
function violacoesZ35(ps: readonly Peca[]): string[] {
  const out: string[] = [];
  for (const p of ps) for (const o of p.ops) {
    if (o.k !== "furo") continue;
    const r = o.d / 2, f = face(o), n = `${p.key} ${f} (${o.x}; ${o.y}) Ø${o.d}`;
    if (f === "A" || f === "B") {
      if (o.x < r || o.x > p.L - r || o.y < r || o.y > p.W - r) out.push(`${n}: fora da face`);
      if (o.prof !== undefined && o.prof >= p.t) out.push(`${n}: atravessa a peça`);
    } else if (f === "L1" || f === "L2") {
      if (o.x !== (f === "L1" ? 0 : p.L) || o.y < r || o.y > p.W - r || o.d >= p.t || (o.prof ?? 0) >= p.L) out.push(`${n}: fora do topo`);
    } else if (o.y !== (f === "C1" ? 0 : p.W) || o.x < r || o.x > p.L - r || o.d >= p.t || (o.prof ?? 0) >= p.W) out.push(`${n}: fora do topo`);
  }
  return out;
}

describe("R28: campos ausentes = desligados (T-SPEC-001-27)", () => {
  it("sem s32 e minifix, só os canecos das portas (como na v1.2)", () => {
    fc.assert(fc.property(arbModuloValido, (m) => {
      const { s32: _a, minifix: _b, ...semCampos } = m as Modulo;
      const ps = gerarPecas(semCampos as Modulo);
      for (const p of ps) for (const o of p.ops) expect(o.k === "furo" && o.d === 35 && p.role === "frente").toBe(true);
    }), { numRuns: Math.max(50, N / 5) });
  });

  it("s32: false e minifix: false são o mesmo que ausentes", () => {
    const m = criarModulo("estante", {}, ids());
    expect(gerarPecas({ ...m, s32: false, minifix: false })).toEqual(gerarPecas(m));
  });
});

describe("R15: Sistema 32 (T-SPEC-001-24)", () => {
  const m = criarModulo("estante", { s32: true }, ids());
  const ps = gerarPecas(m);

  it("laterais: 2 fileiras × 53 furos Ø 5 de x = 64 a 1728; esquerda na face A, direita na B", () => {
    const xs = Array.from({ length: 53 }, (_, k) => 64 + 32 * k);
    for (const [key, f] of [["lat-e", "A"], ["lat-d", "B"]] as const) {
      const s = furos(de(ps, key), (o) => o.d === 5 && o.prof === 12);
      expect(s).toHaveLength(106);
      expect(s.every((o) => face(o) === f)).toBe(true);
      expect([...new Set(s.map((o) => o.y))].sort((a, b) => a - b)).toEqual([37, 277]);
      expect([...new Set(s.map((o) => o.x))]).toEqual(xs);
    }
  });

  it("divisória (L 1764, W 294): as duas faces, y = 37 e 257, x = 46 a 1710", () => {
    const s = furos(de(ps, "div-0"), (o) => o.d === 5 && o.prof === 12);
    expect(s).toHaveLength(212);
    expect(new Set(s.map(face))).toEqual(new Set(["A", "B"]));
    expect([...new Set(s.map((o) => o.y))].sort((a, b) => a - b)).toEqual([37, 257]);
    const xs = [...new Set(s.map((o) => o.x))];
    expect([xs[0], xs.at(-1), xs.length]).toEqual([46, 1710, 53]);
  });

  it("só com prateleira na zona interna; nunca na zona das gavetas", () => {
    expect(gerarPecas(criarModulo("estante", { s32: true, shelves: 0 }, ids())).every((p) => p.ops.length === 0)).toBe(true);
    const b = criarModulo("balcao", { s32: true }, ids()), g = geometria(b);
    const s = furos(gerarPecas(b).find((p) => p.key === "lat-e"), (o) => o.d === 5);
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((o) => o.x >= Math.max(64, g.yb + 32) && o.x <= Math.min(b.h - 64, g.yt - 32))).toBe(true);
    expect(gerarPecas(criarModulo("gaveteiro", { s32: true }, ids())).some((p) => p.ops.some((o) => o.k === "furo" && o.d === 5))).toBe(false);
  });
});

describe("R26: minifix (T-SPEC-001-25)", () => {
  const m = criarModulo("estante", { minifix: true }, ids());
  const ps = gerarPecas(m);

  it("12 tambores Ø 15 = HAF-MINIFIX da ferragem", () => {
    const tambores = ps.flatMap((p) => furos(p, (o) => o.d === 15));
    expect(tambores).toHaveLength(12);
    expect(calcularFerragens(m, ps)["HAF-MINIFIX"]).toBe(12);
  });

  it("base: tambores na face A a 24 mm das pontas, Ø 8 nos topos L1 e L2; recebe a divisória com Ø 5", () => {
    const base = de(ps, "base")!;
    const t = furos(base, (o) => o.d === 15);
    expect(t.map((o) => [o.x, o.y, face(o), o.prof]).sort()).toEqual([[24, 277, "A", 13.5], [24, 37, "A", 13.5], [940, 277, "A", 13.5], [940, 37, "A", 13.5]].sort());
    const topo8 = furos(base, (o) => o.d === 8);
    expect(topo8.map((o) => [o.x, o.y, face(o), o.prof]).sort()).toEqual([[0, 277, "L1", 34], [0, 37, "L1", 34], [964, 277, "L2", 34], [964, 37, "L2", 34]].sort());
    expect(furos(base, (o) => o.d === 5).map((o) => [o.x, o.y, face(o), o.prof]).sort()).toEqual([[482, 277, "A", 11], [482, 57, "A", 11]].sort());
  });

  it("topo: tambores na face B (de baixo); laterais: Ø 5 no meio da espessura da base e do topo, na face interna", () => {
    expect(furos(de(ps, "topo"), (o) => o.d === 15).every((o) => face(o) === "B")).toBe(true);
    expect(furos(de(ps, "lat-e"), (o) => o.d === 5).map((o) => [o.x, o.y, face(o)]).sort()).toEqual([[1791, 277, "A"], [1791, 37, "A"], [9, 277, "A"], [9, 37, "A"]].sort());
    expect(furos(de(ps, "lat-d"), (o) => o.d === 5).every((o) => face(o) === "B")).toBe(true);
  });

  it("t = 15: tambor com 12,5 mm de profundidade", () => {
    const p = gerarPecas(criarModulo("estante", { minifix: true, t: 15 }, ids()));
    expect(furos(de(p, "base"), (o) => o.d === 15).every((o) => o.prof === 12.5)).toBe(true);
  });

  it("travessa: tambores na face voltada para a zona interna", () => {
    const cima = gerarPecas(criarModulo("balcao", { minifix: true, drawerPos: "topo" }, ids()));
    expect(furos(de(cima, "trav"), (o) => o.d === 15).every((o) => face(o) === "B")).toBe(true);
    const baixo = gerarPecas(criarModulo("balcao", { minifix: true, drawerPos: "base" }, ids()));
    expect(furos(de(baixo, "trav"), (o) => o.d === 15).every((o) => face(o) === "A")).toBe(true);
  });

  it("divisória com menos de 100 mm de altura não recebe minifix", () => {
    const m2 = criarModulo("balcao", { minifix: true, div: 1, doors: 2, drawers: 1, h: 400, shelves: 0 }, ids());
    const g = geometria(m2);
    if (g.yt - g.yb < 100) expect(furos(gerarPecas(m2).find((p) => p.key === "div-0"), (o) => o.d === 15)).toEqual([]);
  });

  it("painel e tampo nunca recebem furação de montagem", () => {
    for (const tipo of ["painel", "tampo"] as const)
      expect(gerarPecas(criarModulo(tipo, { s32: true, minifix: true }, ids())).every((p) => p.ops.length === 0)).toBe(true);
  });
});

describe("Z35–Z36 (T-SPEC-001-26)", () => {
  const ligado = arbModuloValido.map((m) => ({ ...m, s32: true, minifix: true }));

  it("Z35: toda operação cabe na peça", () => {
    fc.assert(fc.property(ligado, (m) => { expect(violacoesZ35(gerarPecas(m))).toEqual([]); }), { numRuns: N });
  });

  it("Z36: tambores = Ø 8 de topo = Ø 5 de minifix, e = HAF-MINIFIX quando as divisórias existem com ≥ 100 mm", () => {
    fc.assert(fc.property(ligado, (m) => {
      const ps = gerarPecas(m), g = geometria(m);
      const todos = ps.flatMap((p) => furos(p));
      const tambores = todos.filter((o) => o.d === 15).length;
      expect(todos.filter((o) => o.d === 8 && (face(o) === "L1" || face(o) === "L2")).length).toBe(tambores);
      expect(todos.filter((o) => o.d === 5 && o.prof === 11).length).toBe(tambores);
      if (!m.panel && !m.top && (m.div === 0 || (g.temInterior && g.yt - g.yb >= 100)))
        expect(tambores).toBe(calcularFerragens(m, ps)["HAF-MINIFIX"]);
    }), { numRuns: N });
  });

  it("o verificador de Z35 acusa furos fora", () => {
    const p = { ...gerarPecas(criarModulo("estante", {}, ids()))[1]!, ops: [
      { k: "furo" as const, x: 2, y: 50, d: 5 },
      { k: "furo" as const, x: 50, y: 50, d: 8, face: "L1" as const, prof: 30 },
      { k: "furo" as const, x: 50, y: 0, d: 30, face: "C1" as const, prof: 30 },
      { k: "furo" as const, x: 50, y: 50, d: 5, prof: 18 },
    ] };
    expect(violacoesZ35([p])).toHaveLength(4);
  });
});
