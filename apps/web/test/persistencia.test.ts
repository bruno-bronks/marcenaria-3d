// Tarefa 3: IndexedDB local-first — snapshot + op-log, recuperável após recarregar.
import { beforeEach, describe, expect, it } from "vitest";
import { criarModulo, normalizarProjeto } from "@esquadro/core";
import { abrirArmazem, type Armazem } from "../src/lib/persistencia";

const proj = (id: string, nome = "P") => { let n = 0; return normalizarProjeto({ id, name: nome, modules: [criarModulo("nicho", {}, () => `${id}-m${++n}`)] }, () => `${id}-x${++n}`); };
let db: Armazem;
let nomeDb = 0;
beforeEach(async () => { db = await abrirArmazem(`teste-${++nomeDb}`); });

describe("armazém de projetos", () => {
  it("salva snapshot e lista resumos ordenados por atualização (mais recente primeiro)", async () => {
    await db.salvarSnapshot(proj("a", "Antigo"), 1000);
    await db.salvarSnapshot(proj("b", "Novo"), 2000);
    expect((await db.listar()).map((r) => [r.id, r.nome, r.qtdModulos])).toEqual([["b", "Novo", 1], ["a", "Antigo", 1]]);
  });

  it("carregar aplica o op-log pendente sobre o snapshot", async () => {
    await db.salvarSnapshot(proj("a"), 1);
    await db.anexarLog("a", [{ seq: 1, comando: { t: "projeto.renomear", nome: "Renomeado" } }, { seq: 2, comando: { t: "ambiente.alterar", campos: { w: 5000 } } }]);
    const p = await db.carregar("a");
    expect([p?.name, p?.room.w]).toEqual(["Renomeado", 5000]);
  });

  it("compactar grava o estado atual como snapshot e esvazia o log", async () => {
    await db.salvarSnapshot(proj("a"), 1);
    await db.anexarLog("a", [{ seq: 1, comando: { t: "projeto.renomear", nome: "X" } }]);
    await db.compactar("a", 5);
    expect(await db.lerLog("a")).toEqual([]);
    expect((await db.carregar("a"))?.name).toBe("X");
  });

  it("excluir remove snapshot e log; projeto inexistente → null", async () => {
    await db.salvarSnapshot(proj("a"), 1);
    await db.anexarLog("a", [{ seq: 1, comando: { t: "projeto.renomear", nome: "X" } }]);
    await db.excluir("a");
    expect(await db.carregar("a")).toBeNull();
    expect(await db.lerLog("a")).toEqual([]);
  });

  it("logs de projetos diferentes não se misturam", async () => {
    await db.salvarSnapshot(proj("a"), 1);
    await db.salvarSnapshot(proj("b"), 1);
    await db.anexarLog("a", [{ seq: 1, comando: { t: "projeto.renomear", nome: "A2" } }]);
    expect((await db.carregar("b"))?.name).toBe("P");
  });

  it("preferências (tema, projeto atual) persistem entre aberturas", async () => {
    await db.gravarPreferencia("tema", "dark");
    const outra = await abrirArmazem(`teste-${nomeDb}`);
    expect(await outra.lerPreferencia("tema")).toBe("dark");
    expect(await outra.lerPreferencia("inexistente")).toBeNull();
  });
});
