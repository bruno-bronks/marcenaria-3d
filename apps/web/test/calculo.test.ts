// Tarefa 4: cálculo fora da thread da UI, com debounce e descarte de resultados obsoletos.
import { afterEach, describe, expect, it, vi } from "vitest";
import { consolidar, criarModulo, normalizarProjeto } from "@esquadro/core";
import { calcularResumo, criarAgendador, resumoDoCorte, type GrupoResumo } from "../src/lib/calculo";
import { projetoExemplo, projetoVazio } from "../src/lib/exemplo";

const proj = () => { let n = 0; const g = () => `m${++n}`; return normalizarProjeto({ id: "p", name: "P", modules: [criarModulo("balcao", {}, g), criarModulo("aereo", {}, g)] }, g); };

describe("calcularResumo", () => {
  it("é o consolidar do core, serializável (sem referências circulares) para atravessar o worker", () => {
    const p = proj();
    const r = calcularResumo(p);
    const R = consolidar(p);
    expect(r.total).toBe(R.total);
    expect(r.pecas).toHaveLength(R.parts.length);
    expect(r.grupos.map((g) => g.chapas.length)).toEqual(R.cut.map((c) => c.resultado.sheets.length));
    expect(() => structuredClone(r)).not.toThrow();
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  it("retalhos da última chapa de cada material, iguais aos do core (SPEC-002 R12)", () => {
    const p = proj();
    const r = calcularResumo(p), R = consolidar(p);
    expect(r.grupos.map((g) => g.retalhos)).toEqual(R.cut.map((g) => g.retalhos));
    expect(r.grupos.some((g) => g.retalhos.length > 0)).toBe(true);
  });

  it("cada colocação do plano de corte referencia a peça pelo código", () => {
    const r = calcularResumo(proj());
    const codigos = new Set(r.pecas.map((p) => p.code));
    for (const g of r.grupos) for (const ch of g.chapas) for (const c of ch.colocacoes) expect(codigos.has(c.code)).toBe(true);
  });
});

describe("corte otimizado no editor (SPEC-002 R14, R16)", () => {
  const quartos = () => { let n = 0; const g = () => `q${++n}`;
    // painel 1365 × 915 em MDF liso (gira): 4 quartos de chapa — a rápida usa 2 chapas, a otimizada 1
    const m = criarModulo("painel", { w: 1365, h: 915, mat: "DTX-BRD", matF: "DTX-BRD", t: 18 }, g);
    return normalizarProjeto({ id: "p", name: "P", modules: [m, { ...m, id: "q2" }, { ...m, id: "q3" }, { ...m, id: "q4" }] }, g); };

  it("projetos novos (vazio e exemplo) nascem com otimizada-v1", () => {
    let n = 0; const g = () => `n${++n}`;
    expect(projetoVazio(g, "Novo").settings.corte).toBe("otimizada-v1");
    expect(projetoExemplo(g).settings.corte).toBe("otimizada-v1");
  });

  it("o resumo traz a referência da rápida só quando o projeto usa a otimizada", () => {
    const p = quartos();
    expect(calcularResumo(p).grupos.every((x) => x.referencia === null)).toBe(true);
    const o = calcularResumo({ ...p, settings: { ...p.settings, corte: "otimizada-v1" } });
    expect(o.grupos.some((x) => x.referencia !== null)).toBe(true);
  });

  it("resumoDoCorte: chapas, aproveitamento e ganho em pontos percentuais", () => {
    const g = (aprov: number[], ref: { chapas: number; area: number } | null): GrupoResumo => ({
      mat: "M", nome: "M", cor: "#fff", t: 18, madeira: false, SW: 1000, SH: 1000, trim: 10,
      chapas: aprov.map((a) => ({ aproveitamento: a, colocacoes: [] })), sobra: [], referencia: ref, retalhos: [],
    });
    // grupo 1: otimizada 1 chapa a 90 % (a rápida usaria 2); grupo 2: igual nas duas
    const r = resumoDoCorte([g([0.9], { chapas: 2, area: 100_000 }), g([0.5, 0.5], { chapas: 2, area: 500_000 })]);
    expect(r.chapas).toBe(3);
    expect(r.aproveitamento).toBeCloseTo((0.9 + 0.5 + 0.5) / 3);
    expect(r.rapida).toEqual({ chapas: 4, aproveitamento: expect.closeTo((0.9 + 1.0) / 4, 6) });
    expect(resumoDoCorte([g([0.5], null)]).rapida).toBeNull();
    expect(resumoDoCorte([])).toEqual({ chapas: 0, aproveitamento: 0, rapida: null });
  });
});

describe("agendador (debounce + descarte de obsoletos)", () => {
  afterEach(() => vi.useRealTimers());

  it("só calcula a última versão após o intervalo e entrega na ordem", async () => {
    vi.useFakeTimers();
    const calc = vi.fn(async (v: number) => v * 10);
    const entregues: number[] = [];
    const ag = criarAgendador(calc, (r) => entregues.push(r), 200);
    ag.pedir(1); ag.pedir(2); ag.pedir(3);
    await vi.advanceTimersByTimeAsync(199);
    expect(calc).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(calc).toHaveBeenCalledTimes(1);
    expect(entregues).toEqual([30]);
  });

  it("resultado de pedido antigo que chega depois de um novo é descartado", async () => {
    let soltar: (v: number) => void = () => {};
    const lento = new Promise<number>((r) => (soltar = r));
    const calc = vi.fn().mockImplementationOnce(() => lento).mockImplementationOnce(async () => 2);
    const entregues: number[] = [];
    const ag = criarAgendador(calc, (r) => entregues.push(r as number), 0);
    ag.pedir("a"); await new Promise((r) => setTimeout(r, 5));
    ag.pedir("b"); await new Promise((r) => setTimeout(r, 5));
    soltar(1); await new Promise((r) => setTimeout(r, 5));
    expect(entregues).toEqual([2]);
  });
});
