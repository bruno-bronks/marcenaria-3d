// SPEC-004 v1.1 — normalização (R2), importação de planilha (R3) e catálogo efetivo da empresa.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CATALOGO_BASE, buscarItem, catalogoEfetivo, corHex, itemDeCentavos, itemParaCentavos, itensParaBrutos, lerTabela, normalizarItem, paraNumero, prepararImportacao, refDerivada, tipoDoTexto,
  type ItemCatalogo,
} from "../src";

describe("exemplos da SPEC-004", () => {
  it("T-SPEC-004-01: corrediça telescópica → corredica, preço unitário, sem tabela por espessura", () => {
    const r = normalizarItem({ tipo: "Corrediça telescópica", nome: "Corrediça 450", preco: "39,90" });
    expect(r).toMatchObject({ ok: true, item: { tipo: "corredica", preco: 39.9 } });
    expect(r.ok && r.item.precos).toBeUndefined();
  });

  it("T-SPEC-004-02: MDF carvalho amadeirado 15 mm → chapa, madeira, preço por espessura e fita padrão", () => {
    const r = normalizarItem({ tipo: "MDF", nome: "Carvalho amadeirado", esp: 15, preco: 300 });
    expect(r).toMatchObject({ ok: true, item: { tipo: "chapa", tex: "madeira", precos: { 15: 300 }, fita: 2.2 } });
  });

  it("T-SPEC-004-03: campo entre aspas com o separador dentro preserva o nome", () => {
    const r = lerTabela('ref,nome,preco\nMDF-BR,"MDF, branco",250\n');
    expect(r.ok && r.linhas[0]!.bruto).toMatchObject({ ref: "MDF-BR", nome: "MDF, branco", preco: "250" });
  });
});

describe("números como vêm das planilhas brasileiras", () => {
  it.each([
    ["1.234,56", 1234.56], ["1234,56", 1234.56], ["1234.56", 1234.56], ["R$ 89,90", 89.9], ["1.234", 1234],
    ["1,234.50", 1234.5], [" 7 ", 7], [12, 12], ["abc", -1], ["", -1], [undefined, -1],
  ] as [unknown, number][])("%j → %s", (v, esperado) => expect(paraNumero(v, -1)).toBe(esperado));
});

describe("normalização (R2)", () => {
  it.each([
    ["Dobradiça curva", "dobradica"], ["Corrediça", "corredica"], ["gaveta oculta", "corredica"], ["Puxador perfil", "puxador"],
    ["HDF 3mm", "fundo"], ["MDP", "chapa"], ["painel ripado", "chapa"], ["parafuso", "acessorio"], ["", "acessorio"],
  ])("tipo de %j → %s", (texto, tipo) => expect(tipoDoTexto(texto)).toBe(tipo));

  it("ref em maiúsculas; sem ref, uma ref ESTÁVEL derivada de fabricante + nome + espessura", () => {
    const a = normalizarItem({ nome: "Branco TX", fab: "Duratex", tipo: "mdf", esp: 18, preco: 200 });
    const b = normalizarItem({ nome: "branco tx ", fab: "DURATEX", tipo: "mdf", esp: 18, preco: 210 });
    expect(a.ok && a.item.ref).toBe(b.ok && b.item.ref);
    expect(a.ok && a.item.ref).toMatch(/^TAB-[0-9A-Z]{7}$/);
    expect(refDerivada("x", "y", 18)).not.toBe(refDerivada("x", "y", 15));
    expect(normalizarItem({ ref: " mdf-01 ", nome: "x", preco: 1 })).toMatchObject({ item: { ref: "MDF-01" } });
  });

  it.each([
    [{ preco: 10 }, "sem referência nem nome"],
    [{ nome: "x", preco: 0 }, "preço"],
    [{ nome: "x", preco: "abc" }, "preço"],
    [{ nome: "x", preco: -5 }, "preço"],
    [{ nome: "x", preco: 2_000_000 }, "acima"],
    [{ nome: "MDF", tipo: "mdf", esp: 100, preco: 10 }, "espessura"],
    [{ ref: "<script>", nome: "x", preco: 10 }, "caracteres inválidos"],
  ])("rejeita %j (%s)", (bruto, motivo) => {
    const r = normalizarItem(bruto);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.motivo).toContain(motivo);
  });

  it("cor #RGB é expandida para #RRGGBB (o base tem \"#333\")", () => {
    expect(corHex("#333")).toBe("#333333");
    expect(corHex("#a1b2c3")).toBe("#A1B2C3");
    expect(corHex("vermelho")).toBe("#B9BDB8");
  });

  it("cor só hexadecimal válida; texto longo cortado", () => {
    const r = normalizarItem({ nome: "x".repeat(300), preco: 1, cor: "red" });
    expect(r.ok && r.item.cor).toBe("#B9BDB8");
    expect(r.ok && r.item.nome.length).toBe(120);
  });

  it("propriedade: nenhuma entrada derruba a normalização nem a leitura de planilha", () => {
    const campos = fc.constantFrom("ref", "nome", "fab", "tipo", "esp", "preco", "cor", "tex", "fita");
    fc.assert(fc.property(fc.dictionary(campos, fc.oneof(fc.string(), fc.double(), fc.constant(null))), (o) => {
      const r = normalizarItem(o);
      if (r.ok) {
        expect(r.item.ref).toMatch(/^[A-Z0-9]/);
        expect(r.item.preco ?? Object.values(r.item.precos!)[0]).toBeGreaterThan(0);
      }
    }));
    fc.assert(fc.property(fc.string({ maxLength: 400 }), (t) => { lerTabela(t); }));
  });
});

describe("importação (R3)", () => {
  const PLANILHA = [
    "Código;Descrição;Marca;Tipo;Espessura;Preço",
    "MDF-NOG;MDF Nogueira amadeirado;Arauco;MDF;18;1.289,90",
    "MDF-NOG;MDF Nogueira amadeirado;Arauco;MDF;15;1.099,00",
    "DOB-35;Dobradiça 35 mm curva;Blum;dobradiça;;24,50",
    ";;;;;",
    "SEM-PRECO;Corrediça;FGV;corrediça;;",
  ].join("\r\n");

  it("cabeçalhos sem acento/por prefixo; mesma ref em várias espessuras vira UM item; rejeitadas com linha e motivo", () => {
    const r = prepararImportacao(PLANILHA, []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.relatorio.itens.map((i) => i.ref)).toEqual(["MDF-NOG", "DOB-35"]);
    expect(buscarItem(r.relatorio.itens, "MDF-NOG")!.precos).toEqual({ 18: 1289.9, 15: 1099 });
    expect(r.relatorio.novos).toEqual(["MDF-NOG", "DOB-35"]);
    expect(r.relatorio.rejeitadas).toEqual([{ linha: 6, motivo: expect.stringContaining("preço") }]);
  });

  it("item já existente: atualizado, mantendo espessuras que a planilha não trouxe", () => {
    const atual = normalizarItem({ ref: "MDF-NOG", nome: "MDF Nogueira", tipo: "mdf", esp: 25, preco: 1500 });
    if (!atual.ok) throw new Error("item de teste inválido");
    const r = prepararImportacao(PLANILHA, [atual.item]);
    expect(r.ok && r.relatorio.atualizados).toEqual(["MDF-NOG"]);
    expect(r.ok && buscarItem(r.relatorio.itens, "MDF-NOG")!.precos).toEqual({ 25: 1500, 18: 1289.9, 15: 1099 });
  });

  it("reimportar a mesma planilha não duplica (refs estáveis)", () => {
    const sem = "nome;preco;tipo;esp\nBranco TX;200;mdf;18\n";
    const a = prepararImportacao(sem, []);
    const b = prepararImportacao(sem, a.ok ? a.relatorio.itens : []);
    expect(b.ok && b.relatorio.novos).toEqual([]);
    expect(b.ok && b.relatorio.atualizados.length).toBe(1);
  });

  it("JSON: lista ou { itens }; erros claros para arquivo inválido", () => {
    expect(prepararImportacao('[{"ref":"A1","nome":"x","preco":3}]', [])).toMatchObject({ ok: true, relatorio: { novos: ["A1"] } });
    expect(prepararImportacao('{"itens":[{"ref":"A1","nome":"x","preco":3}]}', [])).toMatchObject({ ok: true });
    expect(prepararImportacao("{quebrado", [])).toEqual({ ok: false, erro: "JSON inválido" });
    expect(prepararImportacao("só uma linha", [])).toMatchObject({ ok: false });
    expect(prepararImportacao("nome;cor\nx;#fff", [])).toMatchObject({ ok: false, erro: expect.stringContaining("preço") });
  });

  it("preço que arredonda para zero é recusado (achado do teste de propriedade)", () => {
    expect(normalizarItem({ nome: "x", preco: 0.001 })).toMatchObject({ ok: false, motivo: expect.stringContaining("preço") });
    expect(normalizarItem({ nome: "x", preco: 0.005 })).toMatchObject({ ok: true, item: { preco: 0.01 } });
  });

  it("número da linha = linha do Excel, mesmo com linha vazia e quebra dentro de aspas antes", () => {
    const r = lerTabela('ref;nome;preco\n\nA1;"duas\nlinhas";10\nA2;x;;\n');
    expect(r.ok && r.linhas.map((l) => l.linha)).toEqual([3, 5]);
    const p = prepararImportacao("ref;nome;preco\r\nA1;x;1\r\n;;\r\nA2;y;\r\n", []);
    expect(p.ok && p.relatorio.rejeitadas).toEqual([{ linha: 4, motivo: expect.stringContaining("preço") }]);
  });

  it("aspas escapadas e quebra de linha dentro de aspas", () => {
    const r = lerTabela('ref;nome;preco\nA1;"Puxador ""gola""\nlongo";10\n');
    expect(r.ok && r.linhas[0]!.bruto.nome).toBe('Puxador "gola"\nlongo');
  });
});

describe("catálogo efetivo", () => {
  it("item da empresa corrige o preço do item base com a mesma ref; os demais do base continuam", () => {
    const base = CATALOGO_BASE[0]!;
    const proprio: ItemCatalogo = { ...base, preco: 999, source: "tabela" };
    const ef = catalogoEfetivo([proprio]);
    expect(buscarItem(ef, base.ref)).toBe(proprio);
    expect(ef).toHaveLength(CATALOGO_BASE.length);
  });
});

describe("itens deste navegador → nuvem", () => {
  it("ida e volta: itens canônicos viram linhas e voltam iguais (preços por espessura, fita, cor, textura)", () => {
    const itens = CATALOGO_BASE.filter((i) => (i.precos ? Object.values(i.precos).every((v) => v > 0) : (i.preco ?? 0) > 0));
    const r = prepararImportacao(JSON.stringify(itensParaBrutos(itens)), []);
    expect(r.ok && r.relatorio.rejeitadas).toEqual([]);
    for (const original of itens) {
      const volta = r.ok ? buscarItem(r.relatorio.itens, original.ref) : null;
      expect(volta).toMatchObject({ ref: original.ref, nome: original.nome, tipo: original.tipo, tex: original.tex ?? "liso", cor: corHex(original.cor) });
      expect(volta!.precos ?? volta!.preco).toEqual(original.precos ?? original.preco);
      if (original.precos) expect(volta!.fita).toBe(original.fita);
    }
  });
});

describe("fronteira com a API (centavos inteiros)", () => {
  it("reais ↔ centavos sem perda; campos ausentes continuam ausentes", () => {
    const chapa = buscarItem(CATALOGO_BASE, CATALOGO_BASE.find((i) => i.precos)!.ref)!;
    const ferragem = CATALOGO_BASE.find((i) => i.preco != null)!;
    for (const i of [chapa, ferragem]) {
      const c = itemParaCentavos(i);
      for (const v of [...Object.values(c.precos ?? {}), c.preco, c.fita].filter((x) => x != null)) expect(Number.isInteger(v)).toBe(true);
      expect(itemDeCentavos(c)).toEqual(i);
    }
    expect("preco" in itemParaCentavos(chapa)).toBe(false);
    expect(itemParaCentavos({ ...ferragem, preco: 19.99 }).preco).toBe(1999);
  });
});
