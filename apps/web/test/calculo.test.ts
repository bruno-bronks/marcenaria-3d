// Tarefa 4: cálculo fora da thread da UI, com debounce e descarte de resultados obsoletos.
import { afterEach, describe, expect, it, vi } from "vitest";
import { consolidar, criarModulo, normalizarProjeto } from "@esquadro/core";
import { calcularResumo, criarAgendador } from "../src/lib/calculo";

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

  it("cada colocação do plano de corte referencia a peça pelo código", () => {
    const r = calcularResumo(proj());
    const codigos = new Set(r.pecas.map((p) => p.code));
    for (const g of r.grupos) for (const ch of g.chapas) for (const c of ch.colocacoes) expect(codigos.has(c.code)).toBe(true);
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
