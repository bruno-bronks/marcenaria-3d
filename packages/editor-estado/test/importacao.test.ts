// Tarefa 2 da F2.1 — importação do protótipo (RF-081) e de arquivos exportados.
import { describe, expect, it } from "vitest";
// Pelo pacote (não por caminho relativo): o Stryker roda numa cópia isolada deste pacote, onde ../../core não existe.
import projetos from "@esquadro/core/fixtures/projetos-golden.json";
import { consolidar, maxRectsBSSFLegado, type Projeto } from "@esquadro/core";
import { exportarArquivo, importarArquivo, importarDoPrototipo } from "../src/index";

const ids = () => { let n = 0; return () => `novo${++n}`; };

/** Simula o localStorage do protótipo com os 21 projetos de referência. */
function storageDoPrototipo(extra: Record<string, string> = {}): Record<string, string | null> {
  const mapa: Record<string, unknown> = {};
  for (const c of projetos) mapa[(c.entrada as { id: string }).id] = c.entrada;
  return {
    "esquadro:v1:projetos": JSON.stringify(mapa),
    "esquadro:v1:atual": JSON.stringify((projetos[3]!.entrada as { id: string }).id),
    ...extra,
  };
}

describe("importarDoPrototipo", () => {
  it("importa os 21 projetos e o resultado de engenharia é idêntico ao protótipo", () => {
    const r = importarDoPrototipo(storageDoPrototipo(), ids());
    expect(r.projetos).toHaveLength(21);
    expect(r.atual).toBe((projetos[3]!.entrada as { id: string }).id);
    for (const caso of projetos) {
      const p = r.projetos.find((x) => x.id === (caso.entrada as { id: string }).id)!;
      const R = consolidar(p, { estrategia: maxRectsBSSFLegado });
      expect(R.total).toBe(caso.saida.total);
      expect(R.parts.length).toBe(caso.saida.parts.length);
    }
  });

  it("traz o catálogo customizado e IGNORA conectores (chaves de API no navegador — RSK-01)", () => {
    const r = importarDoPrototipo(storageDoPrototipo({
      "esquadro:v1:catalogo": JSON.stringify([{ ref: "MEU-1", fab: "X", nome: "Meu MDF", tipo: "chapa", cor: "#ffffff", tex: "liso", precos: { 18: 300 } }]),
      "esquadro:v1:conectores": JSON.stringify([{ name: "Fornecedor", base: "https://api.x", key: "SEGREDO-123" }]),
    }), ids());
    expect(r.catalogo.map((i) => i.ref)).toEqual(["MEU-1"]);
    expect(r.avisos.join(" ")).toMatch(/conector/i);
    expect(JSON.stringify(r)).not.toContain("SEGREDO-123");
  });

  it("localStorage vazio ou corrompido não quebra", () => {
    expect(importarDoPrototipo({}, ids()).projetos).toEqual([]);
    const r = importarDoPrototipo({ "esquadro:v1:projetos": "{não é json" }, ids());
    expect(r.projetos).toEqual([]);
    expect(r.avisos.join(" ")).toMatch(/corrompid|inválid/i);
  });

  it("descarta módulos de tipo desconhecido e avisa", () => {
    const r = importarDoPrototipo({
      "esquadro:v1:projetos": JSON.stringify({ a: { id: "a", name: "A", modules: [{ id: "m1", type: "balcao" }, { id: "m2", type: "geladeira" }] } }),
    }, ids());
    expect(r.projetos[0]!.modules.map((m) => m.id)).toEqual(["m1"]);
    expect(r.avisos.join(" ")).toMatch(/geladeira/);
  });
});

describe("arquivo .esquadro.json (formato do protótipo: { app, v, project, catalogo })", () => {
  it("exportar → importar preserva o projeto (com id novo) e o catálogo", () => {
    const p = importarDoPrototipo(storageDoPrototipo(), ids()).projetos[0]!;
    const texto = exportarArquivo(p, [{ ref: "C1", fab: "F", nome: "N", tipo: "chapa", cor: "#000000" }]);
    expect(JSON.parse(texto)).toMatchObject({ app: "esquadro", v: 1 });
    const r = importarArquivo(texto, ids());
    if (!r.ok) throw new Error(r.erro);
    expect(r.projeto.id).not.toBe(p.id);
    expect({ ...r.projeto, id: p.id }).toEqual(p);
    expect(r.catalogo.map((i) => i.ref)).toEqual(["C1"]);
  });

  it("aceita o projeto puro (sem envelope), como o protótipo", () => {
    const r = importarArquivo(JSON.stringify({ name: "Solto", modules: [{ id: "m", type: "nicho" }] }), ids());
    expect(r.ok && r.projeto.modules.length).toBe(1);
  });

  it("rejeita arquivo inválido com mensagem em pt-BR", () => {
    for (const t of ["", "{", "[]", JSON.stringify({ project: { modules: "x" } })]) {
      const r = importarArquivo(t, ids());
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.erro).toBe("Arquivo de projeto inválido.");
    }
  });
});
