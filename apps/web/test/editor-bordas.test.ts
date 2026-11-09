// Ramos menos comuns da store do editor.
import { describe, expect, it } from "vitest";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import { projetoExemplo } from "../src/lib/exemplo";

let n = 0;
async function editor(prep?: (a: Awaited<ReturnType<typeof abrirArmazem>>) => Promise<void>) {
  let k = 0;
  const armazem = await abrirArmazem(`bordas-${++n}`);
  if (prep) await prep(armazem);
  const ed = criarEditor({ armazem, calcular: async (p) => calcularResumo(p), gerarId: () => `b${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  return { ed, armazem };
}
const esperar = (ms = 25) => new Promise((r) => setTimeout(r, ms));

describe("iniciar", () => {
  it("sem preferência de projeto atual, abre o mais recente da lista", async () => {
    let k = 100;
    const { ed } = await editor(async (a) => { await a.salvarSnapshot({ ...projetoExemplo(() => `x${++k}`), name: "Existente" }, 5); });
    expect(ed.projeto.name).toBe("Existente");
  });

  it("preferência aponta para projeto apagado: cai no mais recente", async () => {
    let k = 200;
    const { ed } = await editor(async (a) => {
      await a.gravarPreferencia("projetoAtual", "sumiu");
      await a.salvarSnapshot({ ...projetoExemplo(() => `y${++k}`), name: "Sobrevivente" }, 5);
    });
    expect(ed.projeto.name).toBe("Sobrevivente");
  });
});

describe("peças e projetos", () => {
  it("trocar material de uma peça e voltar ao material do módulo", async () => {
    const { ed } = await editor();
    const id = ed.projeto.modules[1]!.id;
    ed.trocarMaterialPeca(id, "lat-e", "BER-VSL");
    expect(ed.projeto.modules[1]!.ov["lat-e"]).toEqual({ mat: "BER-VSL" });
    ed.alternarFita(id, "lat-e", 2);
    ed.trocarMaterialPeca(id, "lat-e", null);
    expect(ed.projeto.modules[1]!.ov["lat-e"]).toEqual({ edges: [1, 0, 1, 0] });
    ed.alternarFita(id, "lat-e", 2);
    ed.trocarMaterialPeca(id, "lat-e", null);
    expect(ed.projeto.modules[1]!.ov["lat-e"]).toEqual({ edges: [1, 0, 0, 0] });
    expect(ed.trocarMaterialPeca("nao-existe", "x", "y").ok).toBe(false);
    expect(ed.alternarFita(id, "peca-que-nao-existe", 0).ok).toBe(false);
  });

  it("novo projeto a partir do exemplo", async () => {
    const { ed } = await editor();
    ed.novoProjeto({ base: "exemplo", nome: "Base demo" });
    expect([ed.projeto.name, ed.projeto.modules.length]).toEqual(["Base demo", 8]);
  });

  it("excluir o projeto aberto abre outro; excluir o último cria um vazio", async () => {
    const { ed } = await editor();
    const primeiro = ed.projeto.id;
    ed.novoProjeto({ nome: "Segundo" }); ed.renomear("Segundo"); await ed.aguardarGravacao();
    await ed.excluir(ed.projeto.id);
    expect(ed.projeto.id).toBe(primeiro);
    await ed.excluir(primeiro);
    expect([ed.projeto.name, ed.projeto.modules.length]).toEqual(["Novo projeto", 0]);
  });

  it("compacta o log a cada 50 comandos sem perder estado", async () => {
    const { ed, armazem } = await editor();
    for (let i = 0; i < 60; i++) { ed.alterarAmbiente({ w: 3000 + i }); await esperar(2); }
    await ed.aguardarGravacao();
    expect((await armazem.lerLog(ed.projeto.id)).length).toBeLessThan(50);
    expect((await armazem.carregar(ed.projeto.id))!.room.w).toBe(3059);
  });

  it("importar arquivo mescla o catálogo próprio (por referência) e o exporta de volta", async () => {
    const { ed } = await editor();
    const arq = (cat: object[]) => JSON.stringify({ app: "esquadro", v: 1, project: { name: "A", modules: [] }, catalogo: cat });
    await ed.importarArquivo(arq([{ ref: "R1", nome: "Um", fab: "F", tipo: "chapa", cor: "#000000" }]));
    await ed.importarArquivo(arq([{ ref: "R1", nome: "Um v2", fab: "F", tipo: "chapa", cor: "#000000" }, { ref: "R2", nome: "Dois", fab: "F", tipo: "chapa", cor: "#000000" }]));
    expect(ed.catalogoProprio.map((i) => `${i.ref}:${i.nome}`)).toEqual(["R1:Um v2", "R2:Dois"]);
    expect(JSON.parse(ed.exportar()).catalogo).toHaveLength(2);
    expect(ed.ultimoErro).toBeNull();
    await ed.importarArquivo("{");
    expect(ed.ultimoErro).toBe("Arquivo de projeto inválido.");
  });

  it("desfazer/refazer sem histórico não fazem nada", async () => {
    const { ed } = await editor();
    const antes = ed.historico;
    ed.desfazer(); ed.refazer();
    expect(ed.historico).toBe(antes);
    expect([ed.podeDesfazer, ed.podeRefazer]).toEqual([false, false]);
  });
});
