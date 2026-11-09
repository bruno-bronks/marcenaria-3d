// Robustez da importação (RF-081) — achados do mutation testing: o localStorage do protótipo pode estar
// corrompido ou fora do formato, e nada disso pode derrubar o editor nem importar lixo.
import { describe, expect, it } from "vitest";
import { CHAVES_PROTOTIPO, exportarArquivo, importarArquivo, importarDoPrototipo } from "../src/index";

const ids = () => { let n = 0; return () => `novo${++n}`; };
const CORROMPIDO = "Os projetos salvos no protótipo estão corrompidos ou em formato inválido e não puderam ser lidos.";
const importar = (s: Record<string, string | null | undefined>) => importarDoPrototipo(s, ids());
const balcao = { id: "m1", type: "balcao", nome: "Balcão", x: 0, y: 100, z: 0, w: 800, h: 720, d: 560 };

describe("projetos do protótipo fora do formato", () => {
  it.each([
    ["JSON quebrado", "{quebrado"],
    ["lista em vez de mapa", "[1,2]"],
    ["texto", '"oi"'],
    ["número", "5"],
    ["null", "null"],
  ])("%s → nenhum projeto e aviso de corrompido", (_n, valor) => {
    const r = importar({ [CHAVES_PROTOTIPO.projetos]: valor });
    expect(r.projetos).toEqual([]);
    expect(r.avisos).toEqual([CORROMPIDO]);
  });

  it("sem a chave de projetos (navegador que nunca usou o protótipo): nenhum aviso", () => {
    expect(importar({})).toEqual({ projetos: [], catalogo: [], atual: null, avisos: [] });
    expect(importar({ [CHAVES_PROTOTIPO.projetos]: undefined }).avisos).toEqual([]);
  });

  it("entradas inválidas do mapa são ignoradas; id vem do projeto ou, se não for texto, da chave", () => {
    const mapa = {
      nulo: null, numero: 5, semModulos: { name: "X" }, modulosNaoLista: { modules: "a" },
      porChave: { id: 42, name: "Pela chave", modules: [] },
      proprio: { id: "id-proprio", name: "Id próprio", modules: [balcao] },
    };
    const r = importar({ [CHAVES_PROTOTIPO.projetos]: JSON.stringify(mapa) });
    expect(r.projetos.map((p) => [p.id, p.name])).toEqual([["porChave", "Pela chave"], ["id-proprio", "Id próprio"]]);
    expect(r.projetos[1]!.modules.map((m) => m.id)).toEqual(["m1"]);
    expect(r.avisos).toEqual([]);
  });

  it("módulos de tipo desconhecido: descartados com aviso que diz quantos e quais (sem repetir o tipo)", () => {
    const p = { id: "p1", name: "Cozinha", modules: [balcao, { type: "foguete" }, { type: "foguete" }, { type: 123 }] };
    const r = importar({ [CHAVES_PROTOTIPO.projetos]: JSON.stringify({ p1: p, p2: { id: "p2", modules: [{ type: "x" }] } }) });
    expect(r.projetos[0]!.modules.map((m) => m.type)).toEqual(["balcao"]);
    expect(r.avisos).toEqual([
      'Projeto "Cozinha": 3 módulo(s) de tipo desconhecido descartado(s): foguete, 123.',
      'Projeto "": 1 módulo(s) de tipo desconhecido descartado(s): x.',
    ]);
  });
});

describe("conectores, projeto atual e catálogo", () => {
  it("conectores NUNCA são importados (chaves de API no navegador); só avisa se existirem", () => {
    const com = importar({ [CHAVES_PROTOTIPO.conectores]: "[]" });
    expect(com.avisos).toHaveLength(1);
    expect(com.avisos[0]).toContain("Conectores de fornecedor não foram importados");
    expect(JSON.stringify(com)).not.toContain("conector:");
    expect(importar({ [CHAVES_PROTOTIPO.conectores]: null }).avisos).toEqual([]);
  });

  it.each([
    ['"p7"', "p7"], ["5", null], ["{quebrado", null], [null, null],
  ])("projeto atual %j → %j", (valor, esperado) => {
    expect(importar({ [CHAVES_PROTOTIPO.atual]: valor }).atual).toBe(esperado);
  });

  it("catálogo: só itens com ref e nome em texto; lixo e formato errado são descartados", () => {
    const lista = [{ ref: "A", nome: "Chapa A" }, { ref: 1, nome: "y" }, { ref: "B" }, { nome: "sem ref" }, null, "texto", [1]];
    expect(importar({ [CHAVES_PROTOTIPO.catalogo]: JSON.stringify(lista) }).catalogo).toEqual([{ ref: "A", nome: "Chapa A" }]);
    expect(importar({ [CHAVES_PROTOTIPO.catalogo]: '{"ref":"A","nome":"x"}' }).catalogo).toEqual([]);
    expect(importar({ [CHAVES_PROTOTIPO.catalogo]: "{quebrado" }).catalogo).toEqual([]);
  });
});

describe("arquivo .esquadro.json", () => {
  it("exportar sem catálogo grava lista vazia (formato do protótipo)", () => {
    const r = importarArquivo(JSON.stringify({ id: "x", name: "P", modules: [] }), ids());
    if (!r.ok) throw new Error("importação de teste falhou");
    expect(JSON.parse(exportarArquivo(r.projeto))).toMatchObject({ app: "esquadro", v: 1, catalogo: [] });
  });

  it.each([["[]"], ["5"], ['"texto"'], ["null"], ["{quebrado"], ['{"name":"sem módulos"}'], ['{"project":{"modules":"x"}}']])(
    "%s → erro claro, sem exceção", (texto) => {
      expect(importarArquivo(texto, ids())).toEqual({ ok: false, erro: "Arquivo de projeto inválido." });
    });

  it("envelope com project que não é objeto: usa a raiz; avisos vazios quando tudo é conhecido; catálogo filtrado", () => {
    const r = importarArquivo(JSON.stringify({ project: "lixo", name: "Raiz", modules: [balcao], catalogo: [{ ref: "A", nome: "x" }, { ref: 2 }] }), ids());
    expect(r).toMatchObject({ ok: true, avisos: [], catalogo: [{ ref: "A", nome: "x" }] });
    expect(r.ok && r.projeto.name).toBe("Raiz");
    expect(r.ok && r.projeto.id).toBe("novo1");   // id sempre novo, como no protótipo
  });
});
