// Desfazer/refazer e op-log (base da persistência e, na F2.2, da sincronização — SPEC-001 R18).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { criarModulo, normalizarProjeto } from "@esquadro/core";
import { criarHistorico, desfazer, executar, refazer, reproduzir, type Comando, type ProjetoEditor } from "../src/index";

const N = Number(process.env.FC_RUNS ?? 300);
function base(): ProjetoEditor {
  let n = 0; const g = () => `id${++n}`;
  return normalizarProjeto({ id: "p", name: "Base", modules: [criarModulo("balcao", {}, g), criarModulo("estante", { x: 800 }, g)] }, g);
}

describe("histórico", () => {
  it("executar → desfazer → refazer", () => {
    let h = criarHistorico(base());
    h = executar(h, { t: "modulo.alterar", id: "id1", campos: { w: 900 } }).historico;
    h = executar(h, { t: "projeto.renomear", nome: "Nova" }).historico;
    expect([h.projeto.name, h.projeto.modules[0]!.w, h.podeDesfazer, h.podeRefazer]).toEqual(["Nova", 900, true, false]);
    h = desfazer(h);
    expect([h.projeto.name, h.podeRefazer]).toEqual(["Base", true]);
    h = desfazer(h);
    expect([h.projeto.modules[0]!.w, h.podeDesfazer]).toEqual([800, false]);
    h = refazer(refazer(h));
    expect([h.projeto.name, h.projeto.modules[0]!.w]).toEqual(["Nova", 900]);
  });

  it("novo comando descarta o futuro", () => {
    let h = executar(criarHistorico(base()), { t: "projeto.renomear", nome: "A" }).historico;
    h = desfazer(h);
    h = executar(h, { t: "projeto.renomear", nome: "B" }).historico;
    expect(h.podeRefazer).toBe(false);
    expect(refazer(h).projeto.name).toBe("B");
  });

  it("desfazer/refazer sem nada a fazer não muda o estado", () => {
    const h = criarHistorico(base());
    expect(desfazer(h)).toBe(h);
    expect(refazer(h)).toBe(h);
  });

  it("comando rejeitado não entra no histórico nem no log", () => {
    const h = criarHistorico(base());
    const r = executar(h, { t: "modulo.alterar", id: "id1", campos: { w: 10 } });
    expect(r.ok).toBe(false);
    expect(r.historico).toBe(h);
    expect(h.log).toHaveLength(0);
  });

  it("limita a pilha de desfazer (padrão 200), sem perder o log", () => {
    let h = criarHistorico(base(), { limite: 3 });
    for (let i = 0; i < 5; i++) h = executar(h, { t: "projeto.renomear", nome: `N${i}` }).historico;
    let passos = 0;
    while (h.podeDesfazer) { h = desfazer(h); passos++; }
    expect(passos).toBe(3);
    expect(h.projeto.name).toBe("N1");
    expect(h.log.length).toBe(8); // 5 execuções + 3 desfazer, todos registrados
  });

  it("log tem sequência crescente e reproduz o estado atual", () => {
    let h = criarHistorico(base());
    h = executar(h, { t: "modulo.remover", id: "id2" }).historico;
    h = desfazer(h);
    h = executar(h, { t: "ambiente.alterar", campos: { h: 2800 } }).historico;
    expect(h.log.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(reproduzir(base(), h.log)).toEqual(h.projeto);
  });
});

// Gerador de comandos válidos ou não sobre os ids conhecidos (os inválidos devem ser rejeitados sem efeito).
const arbComando: fc.Arbitrary<Comando> = fc.oneof(
  fc.record({ t: fc.constant("projeto.renomear" as const), nome: fc.string({ minLength: 1, maxLength: 20 }) }),
  fc.record({ t: fc.constant("ambiente.alterar" as const), campos: fc.record({ w: fc.integer({ min: 800, max: 8000 }) }) }),
  fc.record({ t: fc.constant("config.alterar" as const), campos: fc.record({ margem: fc.integer({ min: -5, max: 80 }) }) }),
  fc.record({ t: fc.constant("modulo.alterar" as const), id: fc.constantFrom("id1", "id2", "id9"),
    campos: fc.record({ w: fc.integer({ min: 100, max: 3200 }), shelves: fc.integer({ min: 0, max: 6 }) }, { requiredKeys: [] }) }),
  fc.record({ t: fc.constant("modulo.remover" as const), id: fc.constantFrom("id1", "id2") }),
  fc.integer({ min: 0, max: 99 }).map((k): Comando => ({ t: "modulo.adicionar", modulo: criarModulo("nicho", { x: 3000 }, () => `n${k}`) })),
  fc.record({ t: fc.constant("peca.override" as const), moduloId: fc.constantFrom("id1", "id2"), chave: fc.constantFrom("lat-e", "topo"),
    override: fc.option(fc.record({ edges: fc.constant([1, 1, 1, 1] as [1, 1, 1, 1]) }), { nil: null }) }),
);

describe("propriedades do histórico", () => {
  it("desfazer tudo volta ao original; refazer tudo volta ao final; log reproduz cada estado", () => {
    fc.assert(fc.property(fc.array(arbComando, { maxLength: 25 }), (cmds) => {
      const p0 = base();
      let h = criarHistorico(p0, { limite: 1000 });
      for (const c of cmds) {
        h = executar(h, c).historico;
        expect(reproduzir(p0, h.log)).toEqual(h.projeto);
      }
      const final = h.projeto;
      while (h.podeDesfazer) h = desfazer(h);
      expect(h.projeto).toEqual(p0);
      while (h.podeRefazer) h = refazer(h);
      expect(h.projeto).toEqual(final);
      expect(reproduzir(p0, h.log)).toEqual(final);
    }), { numRuns: N });
  });
});
