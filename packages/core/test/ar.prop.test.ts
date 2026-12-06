// SPEC-008 / Z45 (T-SPEC-008-01 e T-SPEC-008-02): modelo de realidade aumentada por propriedade.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CATALOGO_BASE, INDICES_CAIXA, LIMITE_MODULOS_AR, buscarItem, caixaDoModuloAr, cenaAr, criarModulo, escreverGlb, escreverUsdz,
  type CenaAr, type EntradaAr, type Modulo,
} from "../src/index";
import { arbModuloValido } from "./arbitrarios";

const cor: EntradaAr["cor"] = (ref) => {
  const it = buscarItem(CATALOGO_BASE, ref);
  return it ? { cor: it.cor, tex: it.tex } : undefined;
};
const ids = () => { let n = 0; return () => `m${++n}`; };

/** Cena de um conjunto de módulos; falha o teste se o modelo devolver erro. */
function cenaDe(modulos: Modulo[], opcoes?: { moduloId?: string }, corDe: EntradaAr["cor"] = cor): CenaAr {
  const r = cenaAr({ modulos, cor: corDe }, opcoes);
  if (!r.ok) throw new Error(`${r.erro}: ${r.mensagem}`);
  return r.cena;
}

/** Igualdade byte a byte (o toEqual do Vitest é lento em arquivos grandes). */
const iguais = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

const mm = (v: number) => Math.round(v * 1000 * 10) / 10;

/**
 * Medidas esperadas do módulo no arquivo, sem puxadores, antes do giro (X = largura, Z = profundidade).
 * SPEC-008 R7 diz "w × d". A geometria real do editor (gerarPecas) tem três exceções, que o modelo reproduz porque
 * R1 manda sair da mesma conta do 3D: as frentes (portas e gavetas) ficam à frente da profundidade `d`, avançando a
 * espessura; o painel tem a profundidade da própria espessura; o tampo ocupa só a faixa de cima (altura de 2 espessuras).
 */
function esperado(m: Modulo) {
  const frentes = !m.panel && !m.top && (Math.max(0, m.doors | 0) > 0 || Math.max(0, m.drawers | 0) > 0);
  const largura = m.w;
  const profundidade = m.panel ? m.t : m.d + (frentes ? m.t : 0);
  const baseCorpo = m.top ? Math.max(0, m.h - 2 * m.t) : 0;
  const yMin = m.feet && m.y > 0 ? 0 : m.y + baseCorpo;
  return { largura, profundidade, yMin, yMax: m.y + m.h };
}

/** Pés só existem em módulos de caixa: num painel de 18 mm de profundidade os pés (a 60 mm da borda) sairiam do painel. */
const comVariacao = (base: Modulo, v: { rot: number; feet: boolean; y: number; x: number; z: number }): Modulo =>
  ({ ...base, ...v, feet: v.feet && !base.panel });

const arbVariacao = fc.record({
  rot: fc.constantFrom(0, 90, 180, 270),
  feet: fc.boolean(),
  y: fc.oneof(fc.constant(0), fc.constant(100), fc.integer({ min: 0, max: 2200 })),
  x: fc.integer({ min: 0, max: 3000 }),
  z: fc.integer({ min: 0, max: 3000 }),
});

describe("Z45 — medida fiel e centragem", () => {
  it("a caixa de cada módulo tem as medidas do módulo (±1 mm), em qualquer giro, com e sem pés", () => {
    fc.assert(fc.property(arbModuloValido, arbVariacao, (base, v) => {
      const m: Modulo = comVariacao(base, v);
      const cena = cenaDe([m]);
      const b = caixaDoModuloAr(cena, m.id)!;
      const e = esperado(m);
      const girado = v.rot === 90 || v.rot === 270;
      expect(Math.abs(mm(b.max[0] - b.min[0]) - (girado ? e.profundidade : e.largura))).toBeLessThanOrEqual(1);
      expect(Math.abs(mm(b.max[2] - b.min[2]) - (girado ? e.largura : e.profundidade))).toBeLessThanOrEqual(1);
      expect(Math.abs(mm(b.max[1]) - e.yMax)).toBeLessThanOrEqual(1);
      expect(Math.abs(mm(b.min[1]) - e.yMin)).toBeLessThanOrEqual(1);
    }), { numRuns: 200 });
  });

  it("o conjunto fica centrado em X e Z e o piso continua em Y = 0", () => {
    fc.assert(fc.property(fc.array(fc.tuple(arbModuloValido, arbVariacao), { minLength: 1, maxLength: 6 }), (lista) => {
      const modulos = lista.map(([base, v], i) => ({ ...comVariacao(base, v), id: `m${i + 1}` }));
      const conjunto = cenaDe(modulos);
      const { caixa, malhas } = conjunto;
      expect(Math.abs(caixa.min[0] + caixa.max[0])).toBeLessThanOrEqual(0.001);
      expect(Math.abs(caixa.min[2] + caixa.max[2])).toBeLessThanOrEqual(0.001);
      // Y não muda: o mínimo é o do módulo mais baixo (ou do puxador, que pode descer até 20 mm abaixo de um aéreo).
      const yMin = Math.min(...malhas.flatMap((m) => m.posicoes.filter((_, i) => i % 3 === 1)));
      const yMax = Math.max(...malhas.flatMap((m) => m.posicoes.filter((_, i) => i % 3 === 1)));
      expect(caixa.min[1]).toBe(yMin);
      expect(caixa.max[1]).toBe(yMax);
      for (const m of modulos) {
        const e = esperado(m);
        const b = caixaDoModuloAr(conjunto, m.id)!;
        expect(Math.abs(mm(b.max[1]) - e.yMax)).toBeLessThanOrEqual(1);
      }
    }), { numRuns: 60 });
  });

  it("a posição relativa dos módulos se mantém (só o conjunto anda)", () => {
    const a = criarModulo("balcao", { x: 0, z: 0 }, () => "a");
    const b = criarModulo("balcao", { x: 1000, z: 300 }, () => "b");
    const { cena } = ok(cenaAr({ modulos: [a, b], cor }));
    const ba = caixaDoModuloAr(cena, "a")!, bb = caixaDoModuloAr(cena, "b")!;
    expect(mm(bb.min[0] - ba.min[0])).toBeCloseTo(1000, 0);
    expect(mm(bb.min[2] - ba.min[2])).toBeCloseTo(300, 0);
    expect(bb.min[1]).toBeCloseTo(ba.min[1], 9);
  });

  it("todas as coordenadas estão em múltiplos de 0,1 mm e sem -0", () => {
    fc.assert(fc.property(arbModuloValido, arbVariacao, (base, v) => {
      const cena = cenaDe([comVariacao(base, v)]);
      // laços simples (e uma asserção só): com milhares de números, um expect por número deixa o teste lento
      let menosZero = 0, foraDaGrade = 0;
      for (const m of cena.malhas) {
        for (const n of [...m.posicoes, ...m.normais]) if (Object.is(n, -0)) menosZero++;
        for (const n of m.posicoes) if (Math.abs(n * 1e4 - Math.round(n * 1e4)) > 1e-6) foraDaGrade++;
      }
      expect({ menosZero, foraDaGrade }).toEqual({ menosZero: 0, foraDaGrade: 0 });
    }), { numRuns: 100 });
  });

  it("cada face tem normal unitária, vértices em sentido anti-horário visto de fora e 36 índices", () => {
    expect(INDICES_CAIXA).toHaveLength(36);
    fc.assert(fc.property(arbModuloValido, arbVariacao, (base, v) => {
      const cena = cenaDe([comVariacao(base, v)]);
      for (const malha of cena.malhas) {
        expect(malha.posicoes).toHaveLength(72);
        expect(malha.normais).toHaveLength(72);
        for (let f = 0; f < 6; f++) {
          const P = (k: number) => malha.posicoes.slice(3 * (4 * f + k), 3 * (4 * f + k) + 3);
          const n = malha.normais.slice(3 * 4 * f, 3 * 4 * f + 3);
          expect(Math.hypot(n[0]!, n[1]!, n[2]!)).toBeCloseTo(1, 6);
          const u = [0, 1, 2].map((i) => P(1)[i]! - P(0)[i]!), w = [0, 1, 2].map((i) => P(2)[i]! - P(0)[i]!);
          const c = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
          expect(c[0]! * n[0]! + c[1]! * n[1]! + c[2]! * n[2]!).toBeGreaterThan(0);
        }
      }
    }), { numRuns: 60 });
  });
});

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
}

describe("R4 e R10 — recorte e limites", () => {
  const a = criarModulo("balcao", { x: 0 }, () => "a");
  const b = criarModulo("aereo", { x: 900 }, () => "b");

  it("projeto sem módulos: AR_PROJETO_VAZIO", () => {
    const r = cenaAr({ modulos: [], cor });
    expect(r).toMatchObject({ ok: false, erro: "AR_PROJETO_VAZIO" });
    expect(cenaAr({ modulos: [], cor }, { moduloId: "a" })).toMatchObject({ ok: false, erro: "AR_PROJETO_VAZIO" });
    expect(!r.ok && r.mensagem).toMatch(/não tem módulos/);
  });

  it("moduloId inexistente: AR_MODULO_INEXISTENTE", () => {
    const r = cenaAr({ modulos: [a, b], cor }, { moduloId: "zz" });
    expect(r).toMatchObject({ ok: false, erro: "AR_MODULO_INEXISTENTE" });
    expect(!r.ok && r.mensagem).toMatch(/não existe/);
  });

  it("mais de 40 módulos: AR_PROJETO_GRANDE; exatamente 40 passa", () => {
    const gerar = ids();
    const muitos = Array.from({ length: LIMITE_MODULOS_AR + 1 }, () => criarModulo("nicho", {}, gerar));
    const r = cenaAr({ modulos: muitos, cor });
    expect(r).toMatchObject({ ok: false, erro: "AR_PROJETO_GRANDE" });
    expect(!r.ok && r.mensagem).toMatch(/até 40/);
    expect(cenaAr({ modulos: muitos.slice(0, LIMITE_MODULOS_AR), cor }).ok).toBe(true);
    // o limite vale para o projeto, também quando se pede um módulo só
    expect(cenaAr({ modulos: muitos, cor }, { moduloId: "m1" })).toMatchObject({ ok: false, erro: "AR_PROJETO_GRANDE" });
  });

  it("com moduloId só aquele módulo entra, centralizado, na mesma altura", () => {
    const { cena: inteira } = ok(cenaAr({ modulos: [a, b], cor }));
    const { cena: so } = ok(cenaAr({ modulos: [a, b], cor }, { moduloId: "b" }));
    expect(new Set(so.malhas.map((m) => m.moduloId))).toEqual(new Set(["b"]));
    expect(Math.abs(so.caixa.min[0] + so.caixa.max[0])).toBeLessThanOrEqual(0.001);
    expect(Math.abs(so.caixa.min[2] + so.caixa.max[2])).toBeLessThanOrEqual(0.001);
    const yInteira = caixaDoModuloAr(inteira, "b")!, ySo = caixaDoModuloAr(so, "b")!;
    expect(ySo.min[1]).toBe(yInteira.min[1]);
    expect(ySo.max[1]).toBe(yInteira.max[1]);
    expect(caixaDoModuloAr(so, "a")).toBeUndefined();
  });
});

describe("SPEC-008 §4 — exemplos", () => {
  const estante = (over: Partial<Modulo>) =>
    criarModulo("estante", { w: 800, h: 2000, d: 550, y: 0, feet: false, rot: 0, shelves: 0, div: 0, ...over }, () => "m1");

  it("800 × 2000 × 550, y = 0, sem pés: caixa 0,800 × 2,000 × 0,550 m e min.y = 0", () => {
    const m = estante({});
    const b = caixaDoModuloAr(cenaDe([m]), "m1")!;
    expect(b.max[0] - b.min[0]).toBeCloseTo(0.8, 3);
    expect(b.max[1] - b.min[1]).toBeCloseTo(2.0, 3);
    expect(b.max[2] - b.min[2]).toBeCloseTo(0.55, 3);
    expect(b.min[1]).toBe(0);
  });

  it("o mesmo com rot = 90: 0,550 × 2,000 × 0,800 m", () => {
    const b = caixaDoModuloAr(cenaDe([estante({ rot: 90 })]), "m1")!;
    expect(b.max[0] - b.min[0]).toBeCloseTo(0.55, 3);
    expect(b.max[1] - b.min[1]).toBeCloseTo(2.0, 3);
    expect(b.max[2] - b.min[2]).toBeCloseTo(0.8, 3);
  });

  it("com pés, y = 100, h = 700: de 0 a 0,800 m em Y; pés de cor #2b2b2b", () => {
    const m = criarModulo("balcao", { y: 100, h: 700, feet: true }, () => "m1");
    const cena = cenaDe([m]);
    const b = caixaDoModuloAr(cena, "m1")!;
    expect(b.min[1]).toBe(0);
    expect(b.max[1]).toBeCloseTo(0.8, 9);
    const pes = cena.malhas.filter((x) => x.tipo === "pe");
    expect(pes).toHaveLength(4);
    for (const pe of pes) {
      expect(cena.materiais[pe.material]!.cor).toBe("#2b2b2b");
      const ys = pe.posicoes.filter((_, i) => i % 3 === 1), xs = pe.posicoes.filter((_, i) => i % 3 === 0);
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(0.1, 9);        // altura do pé = y do módulo
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.04, 9);       // 40 mm
    }
  });

  it("aéreo sem pés, y = 1500, h = 700: de 1,500 a 2,200 m em Y", () => {
    const m = criarModulo("aereo", { y: 1500, h: 700 }, () => "m1");
    const b = caixaDoModuloAr(cenaDe([m]), "m1")!;
    expect(b.min[1]).toBe(1.5);
    expect(b.max[1]).toBe(2.2);
    expect(cenaDe([m]).malhas.some((x) => x.tipo === "pe")).toBe(false);
  });

  it("pés com y = 0: sem altura, não há caixa de pé", () => {
    const m = criarModulo("balcao", { y: 0, feet: true }, () => "m1");
    expect(cenaDe([m]).malhas.some((x) => x.tipo === "pe")).toBe(false);
  });
});

describe("R5 — materiais e puxadores", () => {
  it("um material por referência, em ordem de primeira aparição; referência sem item vira #cccccc", () => {
    const m = criarModulo("balcao", { mat: "REF-SEM-ITEM", handle: "GEN-CAVA" }, () => "m1");
    const cena = cenaDe([m]);
    const chaves = cena.materiais.map((x) => x.chave);
    expect(new Set(chaves).size).toBe(chaves.length);
    // a primeira peça de balcão é o fundo (matB), depois as de corpo (mat)
    expect(chaves[0]).toBe(`ref:${m.matB}`);
    expect(chaves[1]).toBe("ref:REF-SEM-ITEM");
    expect(cena.materiais[1]!.cor).toBe("#cccccc");
    expect(cena.materiais.find((x) => x.chave === "pe")!.cor).toBe("#2b2b2b");
    // cada malha aponta para um material que existe
    for (const x of cena.malhas) expect(cena.materiais[x.material]).toBeDefined();
  });

  it("a cor do catálogo entra em minúsculas, #rgb vira #rrggbb, cor inválida vira #cccccc; madeira é mais rugosa", () => {
    const m = criarModulo("estante", { mat: "A", matB: "B", handle: "C", shelves: 0, div: 0 }, () => "m1");
    const mapa: Record<string, { cor: string; tex?: string }> = {
      A: { cor: "#A78462", tex: "madeira" }, B: { cor: "#abc" },
    };
    const cena = cenaDe([m], undefined, (r) => mapa[r]);
    const A = cena.materiais.find((x) => x.chave === "ref:A")!, B = cena.materiais.find((x) => x.chave === "ref:B")!;
    expect(A.cor).toBe("#a78462");
    expect(A.rugosidade).toBe(0.72);
    expect(B.cor).toBe("#aabbcc");
    expect(B.rugosidade).toBe(0.55);
    const invalida = cenaDe([m], undefined, () => ({ cor: "vermelho" }));
    expect(invalida.materiais.every((x) => x.cor === "#cccccc" || x.cor === "#2b2b2b")).toBe(true);
  });

  it("puxador: caixa 160 × 12 × 22 mm na frente da gaveta, cor do item, metalicidade 0,7; cava não tem puxador", () => {
    const g = criarModulo("gaveteiro", { handle: "HAF-PERF-160" }, () => "m1");
    const cena = cenaDe([g]);
    const pux = cena.malhas.filter((x) => x.tipo === "puxador");
    expect(pux).toHaveLength(4);
    const dim = (m: CenaAr["malhas"][number], e: number) => {
      const v = m.posicoes.filter((_, i) => i % 3 === e);
      return Math.max(...v) - Math.min(...v);
    };
    const p0 = pux[0]!;
    expect([dim(p0, 0), dim(p0, 1), dim(p0, 2)].map((v) => Math.round(v * 1e4) / 1e4)).toEqual([0.16, 0.012, 0.022]);
    const mat = cena.materiais[p0.material]!;
    expect(mat.metalico).toBe(0.7);
    expect(mat.cor).toBe(buscarItem(CATALOGO_BASE, "HAF-PERF-160")!.cor.toLowerCase());
    // a base do puxador encosta na face da frente da gaveta (z máximo da peça)
    const frente = cena.malhas.find((x) => x.chave === "fg-0")!;
    expect(Math.min(...p0.posicoes.filter((_, i) => i % 3 === 2))).toBeCloseTo(Math.max(...frente.posicoes.filter((_, i) => i % 3 === 2)), 9);

    const cava = cenaDe([{ ...g, handle: "GEN-CAVA" }]);
    expect(cava.malhas.some((x) => x.tipo === "puxador")).toBe(false);
  });

  it("puxador sem item no catálogo: #c9cccf; porta: barra vertical 12 × 160 × 22 mm junto à borda oposta à dobradiça", () => {
    const b = criarModulo("balcao", { drawers: 0, doors: 2, handle: "SEM-ITEM" }, () => "m1");
    const cena = cenaDe([b]);
    const pux = cena.malhas.filter((x) => x.tipo === "puxador");
    expect(pux).toHaveLength(2);
    expect(cena.materiais[pux[0]!.material]!.cor).toBe("#c9cccf");
    const ext = (m: CenaAr["malhas"][number], e: number) => {
      const v = m.posicoes.filter((_, i) => i % 3 === e);
      return [Math.min(...v), Math.max(...v)] as const;
    };
    const [a, b2] = pux;
    expect(Math.round((ext(a!, 0)[1] - ext(a!, 0)[0]) * 1e4) / 1e4).toBe(0.012);
    expect(Math.round((ext(a!, 1)[1] - ext(a!, 1)[0]) * 1e4) / 1e4).toBe(0.16);
    // porta 1 abre à esquerda (dobradiça à esquerda): o puxador fica à direita da peça; a porta 2, o contrário
    const p1 = cena.malhas.find((x) => x.chave === "pt-0")!, p2 = cena.malhas.find((x) => x.chave === "pt-1")!;
    expect(ext(a!, 0)[0]).toBeGreaterThan((ext(p1, 0)[0] + ext(p1, 0)[1]) / 2);
    expect(ext(b2!, 0)[1]).toBeLessThan((ext(p2, 0)[0] + ext(p2, 0)[1]) / 2);
  });

  it("aéreo alto (y > 1000): o puxador da porta fica na parte de baixo", () => {
    const baixo = criarModulo("balcao", { drawers: 0, doors: 1, y: 100 }, () => "m1");
    const alto = criarModulo("aereo", { doors: 1 }, () => "m1");
    const meioY = (cena: CenaAr, chave: string) => {
      const v = cena.malhas.find((x) => x.chave === chave)!.posicoes.filter((_, i) => i % 3 === 1);
      return (Math.min(...v) + Math.max(...v)) / 2;
    };
    const cb = cenaDe([baixo]), ca = cenaDe([alto]);
    expect(meioY(cb, "pt-0:puxador")).toBeGreaterThan(meioY(cb, "pt-0"));
    expect(meioY(ca, "pt-0:puxador")).toBeLessThan(meioY(ca, "pt-0"));
  });

  it("giro 90°: as peças giram com o módulo, no mesmo sentido do editor (a frente aponta para -X no mundo)", () => {
    const g = criarModulo("gaveteiro", { rot: 90 }, () => "m1");
    const cena = cenaDe([g]);
    const frente = cena.malhas.find((x) => x.chave === "fg-0")!, corpo = cena.malhas.find((x) => x.chave === "lat-e")!;
    const min = (m: CenaAr["malhas"][number], e: number) => Math.min(...m.posicoes.filter((_, i) => i % 3 === e));
    expect(min(frente, 0)).toBeLessThan(min(corpo, 0));
  });
});

describe("R6 — determinismo", () => {
  it("duas execuções (e cópias profundas) geram os mesmos bytes de GLB e USDZ", () => {
    fc.assert(fc.property(fc.array(fc.tuple(arbModuloValido, arbVariacao), { minLength: 1, maxLength: 4 }), (lista) => {
      const modulos = lista.map(([base, v], i) => ({ ...comVariacao(base, v), id: `m${i + 1}` }));
      const c1 = cenaDe(modulos), c2 = cenaDe(structuredClone(modulos));
      expect(JSON.stringify(c2)).toBe(JSON.stringify(c1));
      expect(iguais(escreverGlb(c1), escreverGlb(c2))).toBe(true);
      expect(iguais(escreverUsdz(c1), escreverUsdz(c2))).toBe(true);
      expect(iguais(escreverGlb(c1), escreverGlb(c1))).toBe(true);
    }), { numRuns: 40 });
  });

  it("a ordem segue os módulos; em cada um, peças, depois pés, depois puxadores", () => {
    const a = criarModulo("balcao", { x: 0 }, () => "a"), b = criarModulo("gaveteiro", { x: 900 }, () => "b");
    const { malhas } = cenaDe([a, b]);
    const ordem = malhas.map((m) => `${m.moduloId}:${m.tipo}`);
    const colapsada = ordem.filter((x, i) => x !== ordem[i - 1]);
    expect(colapsada).toEqual(["a:peca", "a:pe", "a:puxador", "b:peca", "b:pe", "b:puxador"]);
  });
});

describe("R10 — tamanho", () => {
  it("40 módulos carregados ficam abaixo de 8 MB em GLB e em USDZ", () => {
    const gerar = ids();
    const modulos = Array.from({ length: LIMITE_MODULOS_AR }, (_, i) =>
      criarModulo("balcao", { x: i * 900, w: 3000, doors: 6, drawers: 4, shelves: 12, div: 6, h: 1200 }, gerar));
    const cena = cenaDe(modulos);
    expect(cena.malhas.length).toBeGreaterThan(1000);
    expect(escreverGlb(cena).length).toBeLessThan(8 * 1024 * 1024);
    expect(escreverUsdz(cena).length).toBeLessThan(8 * 1024 * 1024);
  });
});
