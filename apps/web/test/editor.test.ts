// Store do editor: comandos + histórico + persistência + cálculo, com as regras de UX do protótipo.
import { describe, expect, it, vi } from "vitest";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";

let n = 0;
async function novo() {
  let k = 0;
  const armazem = await abrirArmazem(`editor-${++n}`);
  const ed = criarEditor({ armazem, calcular: async (p) => calcularResumo(p), gerarId: () => `id${++k}`, agora: () => 1000 + k, atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  return { ed, armazem };
}
const esperar = () => new Promise((r) => setTimeout(r, 20));

describe("editor", () => {
  it("primeira abertura cria o projeto de exemplo (como o demoProject do protótipo)", async () => {
    const { ed } = await novo();
    expect(ed.projeto.name).toBe("Cozinha — exemplo");
    expect(ed.projeto.modules.length).toBe(8);
  });

  it("adicionar módulo: nome numerado e posicionado ao lado do último da mesma faixa (nextX), dentro do ambiente", async () => {
    const { ed } = await novo();
    ed.novoProjeto();
    ed.adicionarModulo("balcao");
    ed.adicionarModulo("balcao");
    ed.adicionarModulo("aereo");
    const [b1, b2, a1] = ed.projeto.modules;
    expect([b1!.nome, b2!.nome, a1!.nome]).toEqual(["Balcão 1", "Balcão 2", "Aéreo 1"]);
    expect([b1!.x, b2!.x, a1!.x]).toEqual([0, 800, 0]);
    expect(ed.selecao.moduloId).toBe(a1!.id);
    for (let i = 0; i < 6; i++) ed.adicionarModulo("balcao");
    expect(ed.projeto.modules.at(-1)!.x).toBe(ed.projeto.room.w - 800);   // limitado pela parede
  });

  it("módulo novo e projeto de exemplo nascem com Sistema 32 e minifix (SPEC-001 R28); dá para desligar", async () => {
    const { ed } = await novo();
    expect(ed.projeto.modules.every((m) => m.s32 === true && m.minifix === true)).toBe(true);   // exemplo
    ed.novoProjeto();
    ed.adicionarModulo("estante");
    const m = ed.projeto.modules[0]!;
    expect([m.s32, m.minifix]).toEqual([true, true]);
    expect(ed.alterarModulo(m.id, { s32: false }).ok).toBe(true);
    expect(ed.projeto.modules[0]!.s32).toBe(false);
  });

  it("alterar inválido não muda o projeto e expõe a violação", async () => {
    const { ed } = await novo();
    const id = ed.projeto.modules[0]!.id;
    const r = ed.alterarModulo(id, { w: 40 });
    expect(r.ok).toBe(false);
    expect(ed.ultimoErro).toMatch(/largura/i);
    expect(ed.projeto.modules[0]!.w).not.toBe(40);
  });

  it("desfazer/refazer e remoção limpam a seleção", async () => {
    const { ed } = await novo();
    const id = ed.projeto.modules[0]!.id;
    ed.selecionar(id);
    ed.removerModulo(id);
    expect([ed.projeto.modules.length, ed.selecao.moduloId]).toEqual([7, null]);
    ed.desfazer();
    expect(ed.projeto.modules.length).toBe(8);
    ed.refazer();
    expect(ed.projeto.modules.length).toBe(7);
  });

  it("calcula o resultado de forma assíncrona após cada mudança", async () => {
    const { ed } = await novo();
    await esperar();
    const t0 = ed.resultado?.total;
    ed.alterarConfig({ margem: 50 });
    await esperar();
    expect(ed.resultado!.total).toBeGreaterThan(t0!);
  });

  it("persiste: reabrir o editor recupera o projeto e as alterações", async () => {
    const { ed, armazem } = await novo();
    ed.renomear("Cozinha Silva");
    ed.adicionarModulo("nicho");
    await ed.aguardarGravacao();
    const ed2 = criarEditor({ armazem, calcular: async (p) => calcularResumo(p), gerarId: () => "z", agora: () => 9, atrasoCalculo: 0, atrasoSalvar: 0 });
    await ed2.iniciar();
    expect(ed2.projeto.name).toBe("Cozinha Silva");
    expect(ed2.projeto.modules.length).toBe(9);
  });

  it("lista, abre, duplica e exclui projetos", async () => {
    const { ed } = await novo();
    const primeiro = ed.projeto.id;
    ed.novoProjeto(); ed.renomear("Segundo"); await ed.aguardarGravacao();
    expect((await ed.listarProjetos()).map((p) => p.nome)).toEqual(["Segundo", "Cozinha — exemplo"]);
    await ed.abrir(primeiro);
    expect(ed.projeto.name).toBe("Cozinha — exemplo");
    await ed.duplicar(); await ed.aguardarGravacao();
    expect(ed.projeto.name).toBe("Cozinha — exemplo (cópia)");
    expect(ed.projeto.id).not.toBe(primeiro);
    await ed.excluir(primeiro);
    expect((await ed.listarProjetos()).some((p) => p.id === primeiro)).toBe(false);
  });

  it("importa do protótipo uma única vez, preservando ids e avisando sobre conectores", async () => {
    const { ed } = await novo();
    const storage = {
      "esquadro:v1:projetos": JSON.stringify({ velho: { id: "velho", name: "Do protótipo", modules: [{ id: "mv", type: "torre" }] } }),
      "esquadro:v1:conectores": JSON.stringify([{ key: "x" }]),
    };
    const r = await ed.importarDoPrototipo(storage);
    expect(r.importados).toBe(1);
    expect(r.avisos.join(" ")).toMatch(/conector/i);
    expect((await ed.listarProjetos()).some((p) => p.id === "velho")).toBe(true);
    expect((await ed.importarDoPrototipo(storage)).importados).toBe(0);   // idempotente
  });

  it("exportar e importar arquivo .esquadro.json", async () => {
    const { ed } = await novo();
    const texto = ed.exportar();
    const r = await ed.importarArquivo(texto);
    expect(r.ok).toBe(true);
    expect(ed.projeto.modules.length).toBe(8);
    expect((await ed.importarArquivo("lixo")).ok).toBe(false);
  });

  it("override de fita numa peça", async () => {
    const { ed } = await novo();
    const id = ed.projeto.modules[1]!.id;
    ed.alternarFita(id, "lat-e", 1);   // liga C2
    expect(ed.projeto.modules[1]!.ov["lat-e"]!.edges).toEqual([1, 1, 0, 0]);
    ed.alternarFita(id, "lat-e", 1);
    expect(ed.projeto.modules[1]!.ov["lat-e"]!.edges).toEqual([1, 0, 0, 0]);
  });

  it("salvamento agrupado não perde comandos em sequência rápida", async () => {
    const { ed, armazem } = await novo();
    const spy = vi.spyOn(armazem, "anexarLog");
    for (let i = 0; i < 10; i++) ed.alterarAmbiente({ w: 3000 + i });
    await ed.aguardarGravacao();
    const entradas = spy.mock.calls.flatMap((c) => c[1]);
    expect(entradas).toHaveLength(10);
    expect((await armazem.carregar(ed.projeto.id))!.room.w).toBe(3009);
  });
});
