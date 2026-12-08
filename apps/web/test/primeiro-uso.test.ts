// SPEC-009 (F9.3): a orientação do primeiro uso aparece uma vez por navegador.
import { describe, expect, it } from "vitest";
import { criarPrimeiroUso } from "../src/lib/primeiro-uso.svelte";

function armazem(inicial: Record<string, unknown> = {}) {
  const prefs = new Map(Object.entries(inicial));
  return { prefs, lerPreferencia: async <T,>(c: string) => (prefs.get(c) ?? null) as T | null, gravarPreferencia: async (c: string, v: unknown) => { prefs.set(c, v); } };
}

describe("primeiro uso", () => {
  it("navegador novo: mostra até dispensar; nas próximas visitas, não volta", async () => {
    const a = armazem();
    expect((await criarPrimeiroUso(a)).mostrar).toBe(true);
    a.prefs.set("projetoAtual", "p1");                          // o editor abriu o exemplo
    const segunda = await criarPrimeiroUso(a);
    expect(segunda.mostrar).toBe(true);                         // fechou a página sem dispensar
    segunda.dispensar();
    segunda.dispensar();
    expect(segunda.mostrar).toBe(false);
    expect((await criarPrimeiroUso(a)).mostrar).toBe(false);
  });

  it("quem já tinha projeto neste navegador não vê", async () => {
    expect((await criarPrimeiroUso(armazem({ projetoAtual: "p1" }))).mostrar).toBe(false);
  });

  it("falha ao gravar não quebra o editor", async () => {
    const a = armazem();
    const p = await criarPrimeiroUso(a);
    a.gravarPreferencia = async () => { throw new Error("cheio"); };
    p.dispensar();
    expect(p.mostrar).toBe(false);
  });
});
