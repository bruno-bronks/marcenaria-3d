// SPEC-006 R18: propriedades da revisão determinística (base da Z39: os achados de regra são a referência que a IA
// nunca remove nem rebaixa). Módulos válidos → função total, ids únicos, ordem correta, módulo citado existe.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { criarModulo, normalizarProjeto, revisarProjeto, type AchadoRevisao, type Modulo, type TipoModulo } from "../src/index";
import { arbModuloValido } from "./arbitrarios";

const N = Number(process.env.FC_RUNS ?? 200);
const SEV = { alta: 0, media: 1, baixa: 2 } as const;
const CATEGORIAS = ["geometria", "ergonomia", "estrutura", "ferragens", "aproveitamento", "custo", "outros"];

const arbPosicionado = fc.record({
  m: arbModuloValido,
  x: fc.integer({ min: 0, max: 4000 }), y: fc.integer({ min: 0, max: 2000 }), z: fc.integer({ min: 0, max: 3000 }),
  rot: fc.constantFrom(0, 90, 180, 270),
});
const arbProjeto = fc.array(arbPosicionado, { minLength: 0, maxLength: 8 }).map((itens) => {
  let n = 0;
  const modules: Modulo[] = itens.map(({ m, x, y, z, rot }, i) => ({ ...m, id: `m${i}`, x, y, z, rot }));
  return normalizarProjeto({ id: "p", name: "Propriedade", room: { w: 4000, d: 3000, h: 2650 }, modules }, () => `a${++n}`);
});

function conferir(achados: AchadoRevisao[], qtdModulos: number, ids: string[]) {
  expect(new Set(achados.map((a) => a.id)).size).toBe(achados.length);
  for (const a of achados) {
    expect(a.origem).toBe("regra");
    expect(CATEGORIAS).toContain(a.categoria);
    expect(a.id.length).toBeLessThanOrEqual(120);
    expect(a.mensagem.length).toBeGreaterThan(0);
    expect(a.mensagem.length).toBeLessThanOrEqual(500);
    expect((a.sugestao ?? "").length).toBeLessThanOrEqual(500);
    if (a.modulo === null) expect(a.id).toBe(`${a.codigo}:projeto`);
    else {
      expect(a.modulo).toBeGreaterThanOrEqual(0);
      expect(a.modulo).toBeLessThan(qtdModulos);
      expect(a.moduloId).toBe(ids[a.modulo]);
      expect(a.id).toBe(`${a.codigo}:${a.moduloId}`);
    }
  }
  for (let i = 1; i < achados.length; i++) {
    const p = achados[i - 1]!, q = achados[i]!;
    expect(SEV[p.severidade]).toBeLessThanOrEqual(SEV[q.severidade]);
    if (p.severidade === q.severidade) expect(p.modulo ?? Infinity).toBeLessThanOrEqual(q.modulo ?? Infinity);
  }
}

describe("revisarProjeto: propriedades", () => {
  it("total para módulos válidos: sem exceção, ids únicos, ordem e referências corretas", () => {
    fc.assert(fc.property(arbProjeto, (p) => {
      const achados = revisarProjeto(p);
      conferir(achados, p.modules.length, p.modules.map((m) => m.id));
    }), { numRuns: N });
  });

  it("determinística: a mesma entrada dá a mesma saída e não muta o projeto", () => {
    fc.assert(fc.property(arbProjeto, (p) => {
      const copia = structuredClone(p);
      expect(revisarProjeto(p)).toEqual(revisarProjeto(copia));
      expect(p).toEqual(copia);
    }), { numRuns: Math.max(20, N / 4) });
  });
});

describe("projeto de exemplo do editor", () => {
  // Cópia de apps/web/src/lib/exemplo.ts (o core não depende do app); mantenha as duas iguais.
  it("não tem achado de severidade alta", () => {
    let n = 0;
    const gerarId = () => `x${++n}`;
    const m = (tipo: TipoModulo, over: Partial<Modulo>) => criarModulo(tipo, { s32: true, minifix: true, ...over }, gerarId);
    const p = normalizarProjeto({
      id: "exemplo", name: "Cozinha — exemplo", settings: { corte: "otimizada-v1" },
      room: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" },
      modules: [
        m("gaveteiro", { x: 0, nome: "Gaveteiro" }),
        m("balcao", { x: 450, nome: "Balcão pia" }),
        m("balcao", { x: 1250, nome: "Balcão cooktop", w: 800 }),
        m("tampo", { x: 0, w: 2050, nome: "Bancada" }),
        m("torre", { x: 2050, nome: "Torre quente", doors: 2, drawers: 2, d: 600 }),
        m("aereo", { x: 0, w: 450, doors: 1, nome: "Aéreo 1 porta" }),
        m("aereo", { x: 450, nome: "Aéreo pia" }),
        m("aereo", { x: 1250, nome: "Aéreo cooktop" }),
      ],
    }, gerarId);
    const achados = revisarProjeto(p);
    expect(achados.filter((a) => a.severidade === "alta")).toEqual([]);
    // bancada a 856 mm (balcão + tampo) e aéreos a 644 mm acima dela: sem achado de ergonomia
    expect(achados.filter((a) => a.categoria === "ergonomia" || a.categoria === "geometria")).toEqual([]);
  });
});
