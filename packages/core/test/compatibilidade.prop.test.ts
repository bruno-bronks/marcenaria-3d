// SPEC-006 v1.4 R8, R22, R23 (F5.4; ADR-0025): propriedades Z41a–c do mapa de compatibilidade.
// Z41a: validarAresta aceita só as arestas bem formadas e normaliza. Z41b: todo substituto cumpre o módulo.
// Z41c: aplicar a troca sugerida não recria o achado do mesmo código no mesmo módulo e campo.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CAMPOS_TROCA, CATALOGO_BASE, arestasValidas, comprimentoCorredica, gerarPecas, normalizarProjeto, refsDoModulo, revisarProjeto,
  substitutos, validarAresta,
  type CampoTroca, type ItemCatalogo, type Modulo, type NovaAresta, type Projeto,
} from "../src/index";
import { arbModuloValido } from "./arbitrarios";

const N = Number(process.env.FC_RUNS ?? 200);

// ---------------- catálogos ----------------

const arbExtra = (i: number): fc.Arbitrary<ItemCatalogo> => fc.oneof(
  fc.record({
    precos: fc.subarray([15, 18, 25]).map((ks) => Object.fromEntries(ks.map((k) => [k, 100 + k * 3 + i]))),
    fita: fc.option(fc.constantFrom(0, 1.5, 2.5), { nil: undefined }),
  }).map(({ precos, fita }): ItemCatalogo => ({ ref: `X-CH${i}`, fab: "F", nome: `Chapa ${i}`, tipo: "chapa", cor: "#777777", precos, ...(fita === undefined ? {} : { fita }) })),
  fc.integer({ min: 0, max: 400 }).map((p): ItemCatalogo => ({ ref: `X-DB${i}`, fab: "F", nome: `Dobradiça ${i}`, tipo: "dobradica", cor: "#777777", preco: p })),
  fc.integer({ min: 0, max: 400 }).map((p): ItemCatalogo => ({ ref: `X-CR${i}`, fab: "F", nome: `Corrediça ${i}`, tipo: "corredica", cor: "#777777", preco: p })),
  fc.integer({ min: 0, max: 400 }).map((p): ItemCatalogo => ({ ref: `X-PX${i}`, fab: "F", nome: `Puxador ${i}`, tipo: "puxador", cor: "#777777", preco: p })),
);
const arbCatalogo: fc.Arbitrary<ItemCatalogo[]> = fc.integer({ min: 0, max: 6 })
  .chain((n) => (n ? fc.tuple(...Array.from({ length: n }, (_, i) => arbExtra(i))) : fc.constant([] as ItemCatalogo[])))
  .map((extras) => [...extras, ...CATALOGO_BASE]);

const doTipo = (cat: readonly ItemCatalogo[], tipo: string) => cat.filter((i) => i.tipo === tipo).map((i) => i.ref);

// ---------------- arestas ----------------

const arbRequisito = fc.oneof(
  fc.record({ tipo: fc.constant("espessura_porta"), min: fc.integer({ min: 0, max: 70 }), max: fc.integer({ min: 0, max: 70 }) }),
  fc.record({ tipo: fc.constant("espessura_porta"), min: fc.constantFrom(15, 16, 18), max: fc.constantFrom(18, 19, 25) }),
  fc.record({ tipo: fc.constant("comprimentos_corredica"), valores: fc.array(fc.integer({ min: 50, max: 1300 }), { maxLength: 22 }) }),
  fc.record({ tipo: fc.constant("comprimentos_corredica"), valores: fc.subarray([250, 300, 350, 400, 450, 500, 550], { minLength: 1 }) }),
  fc.record({ tipo: fc.constant("outro") }),
);
const arbAresta = (refs: readonly string[]) => fc.record({
  tipo: fc.constantFrom("substitui", "incompativel_com", "exige", "exige", "outro"),
  de: fc.constantFrom(...refs, "FORA-DO-CATALOGO"),
  para: fc.constantFrom(...refs, "FORA-DO-CATALOGO"),
  requisito: arbRequisito,
  nota: fc.oneof(fc.string({ maxLength: 20 }), fc.constant("  aparar  "), fc.constant(" ".repeat(3)), fc.string({ minLength: 295, maxLength: 310 })),
}, { requiredKeys: ["tipo", "de"] });

/** Arestas quase sempre bem formadas (para os cenários de uso): cada tipo só com os campos dele. */
const arbArestaUsavel = (refs: readonly string[]) => {
  const ref = fc.constantFrom(...refs);
  return fc.oneof(
    fc.record({ tipo: fc.constant("substitui" as const), de: ref, para: ref }),
    fc.record({ tipo: fc.constant("incompativel_com" as const), de: ref, para: ref }),
    fc.record({ tipo: fc.constant("incompativel_com" as const), de: ref, para: ref }),
    fc.record({ tipo: fc.constant("exige" as const), de: ref, requisito: arbRequisito }),
  );
};

/** Exigências coerentes com o tipo da ferragem (dobradiça → espessura; corrediça → comprimentos). */
const arbExigencia = (refs: readonly string[]) => fc.record({ de: fc.constantFrom(...refs), req: arbRequisito })
  .map(({ de, req }) => ({ tipo: "exige" as const, de, requisito: req }));

/** Oráculo independente da Z41a (não chama o core). */
function bemFormada(a: Record<string, unknown>, cat: readonly ItemCatalogo[]): boolean {
  const tipo = (r: unknown) => cat.find((i) => i.ref === r)?.tipo;
  const int = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
  if (!["substitui", "incompativel_com", "exige"].includes(a.tipo as string)) return false;
  if (!tipo(a.de)) return false;
  if (a.nota !== undefined && (typeof a.nota !== "string" || a.nota.trim().length > 300)) return false;
  if (a.tipo === "exige") {
    const r = a.requisito as Record<string, unknown> | undefined;
    if (a.para !== undefined || !r) return false;
    if (r.tipo === "espessura_porta") return tipo(a.de) === "dobradica" && int(r.min, 3, 60) && int(r.max, 3, 60) && (r.min as number) <= (r.max as number);
    if (r.tipo === "comprimentos_corredica") {
      const v = r.valores as unknown[];
      return tipo(a.de) === "corredica" && v.length >= 1 && v.length <= 20 && v.every((x) => int(x, 100, 1200)) && new Set(v).size === v.length;
    }
    return false;
  }
  if (a.requisito !== undefined || !tipo(a.para) || a.para === a.de) return false;
  return a.tipo !== "substitui" || tipo(a.de) === tipo(a.para);
}

// ---------------- módulos ----------------

const arbCenario = arbCatalogo.chain((catalogo) => {
  const chapas = doTipo(catalogo, "chapa"), fundos = doTipo(catalogo, "fundo");
  const mod = fc.record({
    m: arbModuloValido,
    mat: fc.constantFrom(...chapas), matF: fc.constantFrom(...chapas), matB: fc.constantFrom(...fundos),
    hinge: fc.constantFrom(...doTipo(catalogo, "dobradica")), slide: fc.constantFrom(...doTipo(catalogo, "corredica")),
    handle: fc.constantFrom(...doTipo(catalogo, "puxador")),
    ajuste: fc.option(fc.constantFrom(...chapas), { nil: undefined }),
    d: fc.option(fc.integer({ min: 300, max: 700 }), { nil: undefined }),
  }).map(({ m, ajuste, d, ...campos }): Modulo => {
    const base = { ...m, ...campos, ...(ajuste ? { ov: { "lat-e": { mat: ajuste } } } : {}) };
    // Profundidade sorteada só onde ela é segura para a validação (caixas de gaveta e porta).
    return d !== undefined && (m.type === "balcao" || m.type === "gaveteiro") ? { ...base, d } : base;
  });
  return fc.array(mod, { minLength: 1, maxLength: 3 }).chain((mods) => {
    const usadas = [...new Set(mods.flatMap((m) => refsDoModulo(m)))];
    const pool = [...usadas, ...usadas, ...catalogo.map((i) => i.ref)];   // as do módulo pesam mais: mais achados
    const ferragens = [...mods.flatMap((m) => [m.hinge, m.slide]), ...doTipo(catalogo, "dobradica"), ...doTipo(catalogo, "corredica")];
    return fc.record({
      catalogo: fc.constant(catalogo),
      modules: fc.constant(mods.map((m, i) => ({ ...m, id: `m${i}`, x: i * 1500, y: m.type === "aereo" ? 1500 : m.y, z: 0, rot: 0 }))),
      arestas: fc.array(fc.oneof(arbArestaUsavel(pool), arbArestaUsavel(pool), arbAresta(pool), arbExigencia(ferragens)), { maxLength: 16 }),
    });
  });
});

const projetoDe = (modules: Modulo[]): Projeto => {
  let n = 0;
  return normalizarProjeto({ id: "p", name: "Mapa", room: { w: 6000, d: 3000, h: 2650 }, modules }, () => `a${++n}`);
};

/** A exigência do item vale no módulo? (oráculo da Z41b, com as peças do gerador). */
function cumpre(ref: string, m: Modulo, validas: readonly NovaAresta[]): boolean {
  const req = validas.find((a) => a.tipo === "exige" && a.de === ref)?.requisito;
  if (!req) return true;
  const pecas = gerarPecas(m);
  if (req.tipo === "espessura_porta") return !pecas.some((p) => p.door) || (m.t >= req.min && m.t <= req.max);
  const gavetas = !m.panel && !m.top && (m.drawers | 0) > 0;
  return !gavetas || req.valores.includes(comprimentoCorredica(m));
}

describe("Z41a — arestas bem formadas", () => {
  it("validarAresta aceita só as bem formadas; normaliza e é idempotente", () => {
    fc.assert(fc.property(arbCatalogo.chain((cat) => fc.tuple(fc.constant(cat), arbAresta(cat.map((i) => i.ref)))), ([cat, a]) => {
      const r = validarAresta(a, cat);
      expect(r.ok).toBe(bemFormada(a, cat));
      if (!r.ok) { expect(r.motivo.length).toBeGreaterThan(0); return; }
      const x = r.aresta;
      if (x.tipo !== "exige") expect(x.de).not.toBe(x.para);
      if (x.tipo === "incompativel_com") expect(x.de < x.para!).toBe(true);
      if (x.tipo === "exige") {
        expect(x.para).toBeUndefined();
        expect(["dobradica", "corredica"]).toContain(cat.find((i) => i.ref === x.de)!.tipo);
        if (x.requisito!.tipo === "comprimentos_corredica") expect([...x.requisito!.valores].sort((p, q) => p - q)).toEqual(x.requisito!.valores);
      } else expect(x.requisito).toBeUndefined();
      if (x.nota !== undefined) { expect(x.nota).toBe(x.nota.trim()); expect(x.nota.length).toBeGreaterThan(0); }
      expect(validarAresta(x, cat)).toEqual({ ok: true, aresta: x });   // idempotente
      if (x.tipo === "incompativel_com") {
        expect(validarAresta({ ...x, de: x.para, para: x.de }, cat)).toEqual({ ok: true, aresta: x });   // simétrica
      }
    }), { numRuns: N * 2 });
  });
});

describe("Z41b — substitutos nunca pioram o módulo", () => {
  it("cada substituto: outro item do catálogo, mesmo tipo, compatível com o resto do módulo, cumpre a exigência; ≤ 5; cadastrados antes", () => {
    fc.assert(fc.property(arbCenario, fc.constantFrom(...CAMPOS_TROCA), ({ catalogo, modules, arestas }, campo: CampoTroca) => {
      const validas = arestasValidas(arestas, catalogo);
      const m = modules[0]!;
      const r = m[campo];
      const subs = substitutos(r, m, campo, { catalogo, arestas });
      expect(subs.length).toBeLessThanOrEqual(5);
      const tipoR = catalogo.find((i) => i.ref === r)?.tipo;
      const outras = refsDoModulo(m).filter((o) => o !== r);
      const incompativel = (x: string, y: string) => validas.some((a) => a.tipo === "incompativel_com" && ((a.de === x && a.para === y) || (a.de === y && a.para === x)));
      const espessura = campo === "matB" ? 6 : m.t;
      let viuMesmoTipo = false;
      for (const s of subs) {
        const it = catalogo.find((i) => i.ref === s.ref);
        expect(s.ref).not.toBe(r);
        expect(it).toBeDefined();
        expect(it!.tipo).toBe(tipoR);
        expect(s.nome).toBe(it!.nome);
        for (const o of outras) expect(incompativel(s.ref, o)).toBe(false);
        expect(cumpre(s.ref, m, validas)).toBe(true);
        if (it!.tipo === "chapa") expect(it!.precos?.[espessura]).toBeDefined();
        if (s.motivo === "cadastrado") {
          expect(viuMesmoTipo).toBe(false);
          expect(validas.some((a) => a.tipo === "substitui" && a.de === r && a.para === s.ref)).toBe(true);
        } else viuMesmoTipo = true;
      }
      expect(new Set(subs.map((s) => s.ref)).size).toBe(subs.length);
    }), { numRuns: N });
  });
});

describe("Z41c — a troca não recria o achado no mesmo campo", () => {
  it("para todo achado com troca e todo substituto, o projeto trocado não tem achado do mesmo código e módulo naquele campo", () => {
    let trocas = 0;
    fc.assert(fc.property(arbCenario, ({ catalogo, modules, arestas }) => {
      const p = projetoDe(modules);
      const opts = { catalogo, compatibilidade: arestas as NovaAresta[] };
      for (const a of revisarProjeto(p, undefined, opts)) {
        if (!a.troca) continue;
        expect(["REV_INCOMPATIVEL", "REV_REQUISITO_FERRAGEM"]).toContain(a.codigo);
        const m = p.modules[a.modulo!]!;
        expect(m[a.troca.campo]).toBe(a.troca.atual);
        expect(a.troca.substitutos.length).toBeGreaterThanOrEqual(1);
        expect(a.troca.substitutos.length).toBeLessThanOrEqual(5);
        for (const s of a.troca.substitutos) {
          trocas++;
          const m2 = { ...m, [a.troca.campo]: s.ref };
          const p2 = { ...p, modules: p.modules.map((x, k) => (k === a.modulo ? m2 : x)) };
          for (const b of revisarProjeto(p2, undefined, opts)) {
            if (b.codigo !== a.codigo || b.modulo !== a.modulo) continue;
            const refs = b.id.split(":").slice(2);   // código:módulo:referências
            const campos = CAMPOS_TROCA.filter((c) => refs.includes(m2[c]));
            expect(campos, `${b.id} depois de trocar ${a.troca.campo} por ${s.ref}`).not.toContain(a.troca.campo);
          }
        }
      }
    }), { numRuns: Math.max(30, N / 2) });
    expect(trocas).toBeGreaterThan(0);   // o gerador produz trocas de fato
  });

  it("os achados da R22 seguem o formato: id estável com as referências, troca só quando há substituto", () => {
    fc.assert(fc.property(arbCenario, ({ catalogo, modules, arestas }) => {
      const p = projetoDe(modules);
      const opts = { catalogo, compatibilidade: arestas as NovaAresta[] };
      const a1 = revisarProjeto(p, undefined, opts);
      expect(revisarProjeto(structuredClone(p), undefined, opts)).toEqual(a1);
      expect(new Set(a1.map((a) => a.id)).size).toBe(a1.length);
      for (const a of a1.filter((x) => ["REV_INCOMPATIVEL", "REV_REQUISITO_FERRAGEM", "REV_SEM_FITA"].includes(x.codigo))) {
        expect(a.id.startsWith(`${a.codigo}:${a.moduloId}:`)).toBe(true);
        expect(a.id.length).toBeLessThanOrEqual(120);
        expect(a.severidade).toBe(a.codigo === "REV_SEM_FITA" ? "media" : "alta");
        expect(a.categoria).toBe(a.codigo === "REV_SEM_FITA" ? "custo" : "ferragens");
        if (a.codigo === "REV_SEM_FITA") expect(a.troca).toBeUndefined();
      }
    }), { numRuns: Math.max(30, N / 2) });
  });
});
