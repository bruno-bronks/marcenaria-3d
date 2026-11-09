// Tarefa 1 da F2.1 — comandos do editor (padrão Command), cada um com seu inverso.
import { describe, expect, it } from "vitest";
import { criarModulo, normalizarProjeto, type Modulo } from "@esquadro/core";
import { aplicar, type Comando, type ProjetoEditor } from "../src/index";

const ids = () => { let n = 0; return () => `id${++n}`; };
function projetoBase(): ProjetoEditor {
  const g = ids();
  return normalizarProjeto({
    id: "p1", name: "Cozinha",
    modules: [criarModulo("balcao", { x: 0, nome: "Balcão pia" }, g), criarModulo("aereo", { x: 0, nome: "Aéreo" }, g)],
  }, g);
}
const congelar = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Aplica, confere o efeito, e confere que o inverso restaura o original sem mutar a entrada. */
function aplicarEDesfazer(p: ProjetoEditor, c: Comando) {
  const original = congelar(p);
  const r = aplicar(p, c);
  if (!r.ok) throw new Error("comando rejeitado: " + JSON.stringify(r.violacoes));
  expect(p).toEqual(original);                       // pureza: entrada intacta
  const volta = aplicar(r.projeto, r.inverso);
  if (!volta.ok) throw new Error("inverso rejeitado");
  expect(congelar(volta.projeto)).toEqual(original); // inverso exato
  return r.projeto;
}

describe("comandos e inversos", () => {
  it("projeto.renomear", () => {
    expect(aplicarEDesfazer(projetoBase(), { t: "projeto.renomear", nome: "Cozinha Silva" }).name).toBe("Cozinha Silva");
  });

  it("ambiente.alterar", () => {
    const p = aplicarEDesfazer(projetoBase(), { t: "ambiente.alterar", campos: { w: 4200, wallR: true } });
    expect([p.room.w, p.room.wallR, p.room.d]).toEqual([4200, true, 2600]);
  });

  it("cliente.alterar", () => {
    expect(aplicarEDesfazer(projetoBase(), { t: "cliente.alterar", campos: { name: "Marina" } }).client.name).toBe("Marina");
  });

  it("config.alterar", () => {
    const p = aplicarEDesfazer(projetoBase(), { t: "config.alterar", campos: { margem: 40, kerf: 3 } });
    expect([p.settings.margem, p.settings.kerf, p.settings.impostos]).toEqual([40, 3, 6]);
  });

  it("modulo.adicionar no fim e numa posição", () => {
    const m = criarModulo("gaveteiro", { x: 1600 }, () => "novo");
    expect(aplicarEDesfazer(projetoBase(), { t: "modulo.adicionar", modulo: m }).modules.map((x) => x.id)).toEqual(["id1", "id2", "novo"]);
    expect(aplicarEDesfazer(projetoBase(), { t: "modulo.adicionar", modulo: m, indice: 0 }).modules.map((x) => x.id)).toEqual(["novo", "id1", "id2"]);
  });

  it("modulo.remover guarda posição e conteúdo para desfazer", () => {
    const p = aplicarEDesfazer(projetoBase(), { t: "modulo.remover", id: "id1" });
    expect(p.modules.map((x) => x.id)).toEqual(["id2"]);
  });

  it("modulo.alterar parâmetros e posição", () => {
    const p = aplicarEDesfazer(projetoBase(), { t: "modulo.alterar", id: "id1", campos: { w: 900, doors: 1, x: 50 } });
    expect(p.modules[0]).toMatchObject({ w: 900, doors: 1, x: 50, h: 720 });
  });

  it("peca.override cria, substitui e remove (null)", () => {
    const base = projetoBase();
    const p1 = aplicarEDesfazer(base, { t: "peca.override", moduloId: "id1", chave: "lat-e", override: { edges: [1, 1, 0, 0] } });
    expect(p1.modules[0]!.ov["lat-e"]).toEqual({ edges: [1, 1, 0, 0] });
    const p2 = aplicarEDesfazer(p1, { t: "peca.override", moduloId: "id1", chave: "lat-e", override: { mat: "BER-VSL" } });
    expect(p2.modules[0]!.ov["lat-e"]).toEqual({ mat: "BER-VSL" });
    const p3 = aplicarEDesfazer(p2, { t: "peca.override", moduloId: "id1", chave: "lat-e", override: null });
    expect(p3.modules[0]!.ov).toEqual({});
  });
});

describe("validação (SPEC-001 §3)", () => {
  it("rejeita alteração que torna o módulo inválido, citando o campo", () => {
    const r = aplicar(projetoBase(), { t: "modulo.alterar", id: "id1", campos: { w: 50 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.violacoes.map((v) => v.campo)).toContain("w");
  });

  it("rejeita adicionar módulo inválido e id duplicado", () => {
    const invalido = criarModulo("gaveteiro", { d: 200 }, () => "x");
    expect(aplicar(projetoBase(), { t: "modulo.adicionar", modulo: invalido }).ok).toBe(false);
    const duplicado = criarModulo("nicho", {}, () => "id1");
    const r = aplicar(projetoBase(), { t: "modulo.adicionar", modulo: duplicado });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.violacoes[0]!.codigo).toBe("MODULO_ID_DUPLICADO");
  });

  it("módulo importado já inválido continua editável em outros campos (não bloqueia o usuário)", () => {
    const p = projetoBase();
    p.modules[0] = { ...p.modules[0]!, d: 200 } as Modulo; // inválido herdado do protótipo (gaveta em caixa rasa)
    expect(aplicar(p, { t: "modulo.alterar", id: "id1", campos: { nome: "Renomeado" } }).ok).toBe(true);
    expect(aplicar(p, { t: "modulo.alterar", id: "id1", campos: { d: 560 } }).ok).toBe(true);   // corrige
    expect(aplicar(p, { t: "modulo.alterar", id: "id1", campos: { w: 50 } }).ok).toBe(false);   // novo erro
  });

  it("módulo inexistente", () => {
    for (const c of [
      { t: "modulo.remover", id: "nao" },
      { t: "modulo.alterar", id: "nao", campos: { w: 900 } },
      { t: "peca.override", moduloId: "nao", chave: "x", override: null },
    ] as Comando[]) {
      const r = aplicar(projetoBase(), c);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.violacoes[0]!.codigo).toBe("MODULO_NAO_ENCONTRADO");
    }
  });

  it("configuração e ambiente rejeitam números negativos ou não finitos", () => {
    expect(aplicar(projetoBase(), { t: "config.alterar", campos: { margem: -1 } }).ok).toBe(false);
    expect(aplicar(projetoBase(), { t: "config.alterar", campos: { kerf: Number.NaN } }).ok).toBe(false);
    expect(aplicar(projetoBase(), { t: "ambiente.alterar", campos: { w: 0 } }).ok).toBe(false);
    expect(aplicar(projetoBase(), { t: "projeto.renomear", nome: "   " }).ok).toBe(false);
  });
});
