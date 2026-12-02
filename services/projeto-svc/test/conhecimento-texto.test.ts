// F5.3 — funções puras da base de conhecimento (SPEC-006 R7, R21; ADR-0024): normalização, termos, trechos e catálogo.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { readdirSync, readFileSync } from "node:fs";
import { CATALOGO_BASE, type ItemCatalogo } from "@esquadro/core";
import {
  LIMITES_CONHECIMENTO, consultaTsquery, dividirEmTrechos, normalizarBusca, paragrafos, prepararDocumento, termosDaPergunta, trechosDoMarkdown,
} from "../src/modulos/conhecimento/texto";
import { descreverItem, melhoresItens, pontuarItem } from "../src/modulos/conhecimento/catalogo-busca";

describe("normalizarBusca", () => {
  it("tira acentos e cedilha, passa para minúsculas e desfaz ligaduras de PDF", () => {
    expect(normalizarBusca("Dobradiça CORREDIÇA Ação Pé-direito")).toBe("dobradica corredica acao pe-direito");
    expect(normalizarBusca("ﬁcha técnica")).toBe("ficha tecnica");
  });
});

describe("termosDaPergunta", () => {
  it("só [a-z0-9], de 2 a 40 caracteres, sem repetição", () => {
    expect(termosDaPergunta("Qual a altura da bancada? A ALTURA!")).toEqual(["qual", "altura", "da", "bancada"]);
    expect(termosDaPergunta("x " + "a".repeat(41) + " ok")).toEqual(["ok"]);
  });
  it("operadores do tsquery viram separadores e nunca chegam à consulta", () => {
    const t = termosDaPergunta("corrediça & (gaveta | !porta) : * 'x' <-> \\ drop;table");
    expect(t).toEqual(["corredica", "gaveta", "porta", "drop", "table"]);
    expect(consultaTsquery(t)).toBe("corredica | gaveta | porta | drop | table");
  });
  it("até 24 termos", () => {
    const pergunta = Array.from({ length: 40 }, (_, i) => `termo${i}`).join(" ");
    expect(termosDaPergunta(pergunta)).toHaveLength(LIMITES_CONHECIMENTO.termos);
  });
  it("sem termo válido → lista vazia", () => {
    expect(termosDaPergunta("? ! & a")).toEqual([]);
  });
  it("propriedade: todo termo casa ^[a-z0-9]{2,40}$ e a consulta só tem termos e ' | '", () => {
    fc.assert(fc.property(fc.string({ maxLength: 1000 }), (s) => {
      const t = termosDaPergunta(s);
      expect(t.length).toBeLessThanOrEqual(24);
      expect(new Set(t).size).toBe(t.length);
      for (const x of t) expect(x).toMatch(/^[a-z0-9]{2,40}$/);
      if (t.length) expect(consultaTsquery(t)).toMatch(/^[a-z0-9]+( \| [a-z0-9]+)*$/);
    }));
  });
});

describe("dividirEmTrechos", () => {
  it("normaliza espaços, junta parágrafos curtos e descarta vazios", () => {
    expect(dividirEmTrechos("  Linha  um\ncontinua\t aqui.\n\n\n  \n Segundo   parágrafo. \u0000 ")).toEqual(["Linha um continua aqui.\n\nSegundo parágrafo."]);
    expect(dividirEmTrechos(" \n\n \t ")).toEqual([]);
  });
  it("quebra em parágrafo antes de frase", () => {
    const a = "A".repeat(700), b = "B".repeat(700);
    expect(dividirEmTrechos(`${a}\n\n${b}`)).toEqual([a, b]);
  });
  it("parágrafo grande quebra em frase; frase grande quebra em espaço; palavra gigante é cortada", () => {
    const frase = (c: string) => `${c.repeat(500)}.`;
    expect(dividirEmTrechos(`${frase("a")} ${frase("b")} ${frase("c")}`)).toEqual([`${frase("a")} ${frase("b")}`, frase("c")]);
    const palavras = Array.from({ length: 400 }, () => "palavra").join(" ");   // 3199 caracteres, sem ponto
    const t = dividirEmTrechos(palavras);
    expect(t.length).toBe(3);
    for (const x of t) { expect(x.length).toBeLessThanOrEqual(1200); expect(x.startsWith(" ") || x.endsWith(" ")).toBe(false); }
    expect(t.join(" ")).toBe(palavras);
    expect(dividirEmTrechos("x".repeat(2500)).map((x) => x.length)).toEqual([1200, 1200, 100]);
  });
  it("propriedade: trechos não vazios, ≤ 1200, sem espaço nas pontas, e nenhuma palavra perdida", () => {
    const texto = fc.array(fc.oneof(fc.constantFrom(" ", "\n", "\n\n", ". ", "\t", "ç", "!"), fc.stringOf(fc.constantFrom("a", "b", "é"), { minLength: 1, maxLength: 300 })), { maxLength: 200 }).map((x) => x.join(""));
    fc.assert(fc.property(texto, (s) => {
      const t = dividirEmTrechos(s);
      for (const x of t) { expect(x.length).toBeGreaterThan(0); expect(x.length).toBeLessThanOrEqual(1200); expect(x).toBe(x.trim()); }
      const semEspaco = (v: string) => v.replace(/\s+/g, "");
      expect(semEspaco(t.join(""))).toBe(semEspaco(paragrafos(s).join("")));
    }), { numRuns: 200 });
  });
});

describe("prepararDocumento (limites da R7)", () => {
  const doc = (paginas: { numero: number; texto: string }[], extra: Partial<{ titulo: string; nomeArquivo: string }> = {}) =>
    prepararDocumento({ titulo: "Ficha X", nomeArquivo: "x.pdf", paginas, ...extra });

  it("divide cada página e guarda a página e o texto de busca", () => {
    const r = doc([{ numero: 1, texto: "Corrediça telescópica 45 kg." }, { numero: 2, texto: "   " }, { numero: 3, texto: "Dobradiça com amortecedor." }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.documento).toMatchObject({ titulo: "Ficha X", paginas: 3 });
    expect(r.documento.trechos).toEqual([
      { ordem: 0, pagina: 1, texto: "Corrediça telescópica 45 kg.", textoBusca: "corredica telescopica 45 kg." },
      { ordem: 1, pagina: 3, texto: "Dobradiça com amortecedor.", textoBusca: "dobradica com amortecedor." },
    ]);
  });
  it("recusa: sem texto, páginas demais, texto demais, título ou nome fora do limite, número de página inválido", () => {
    expect(doc([{ numero: 1, texto: " \n " }])).toEqual({ ok: false, motivo: "Este PDF não tem texto selecionável." });
    expect(doc([])).toMatchObject({ ok: false });
    expect(doc(Array.from({ length: 201 }, (_, i) => ({ numero: i + 1, texto: "a" })))).toMatchObject({ ok: false });
    expect(doc(Array.from({ length: 200 }, (_, i) => ({ numero: i + 1, texto: "a" })))).toMatchObject({ ok: true });
    expect(doc([{ numero: 1, texto: "a".repeat(200_000) }, { numero: 2, texto: "b".repeat(200_001) }])).toMatchObject({ ok: false });
    expect(doc([{ numero: 1, texto: "a".repeat(200_000) }, { numero: 2, texto: "b".repeat(200_000) }])).toMatchObject({ ok: true });
    expect(doc([{ numero: 1, texto: "a" }], { titulo: "  " })).toMatchObject({ ok: false });
    expect(doc([{ numero: 1, texto: "a" }], { titulo: "t".repeat(161) })).toMatchObject({ ok: false });
    expect(doc([{ numero: 1, texto: "a" }], { nomeArquivo: "n".repeat(201) })).toMatchObject({ ok: false });
    expect(doc([{ numero: 0, texto: "a" }])).toMatchObject({ ok: false });
    expect(doc([{ numero: 10_001, texto: "a" }])).toMatchObject({ ok: false });
  });
});

describe("trechosDoMarkdown", () => {
  it("cada ## vira uma fonte com o título 'Boas práticas — Arquivo › Seção'", () => {
    const t = trechosDoMarkdown("# Ergonomia\n\nIntro **curta**.\n\n## Altura da bancada\n\nEntre `850` e 950 mm.\n\n## Aéreo\n\nTexto.\n", "ergonomia.md");
    expect(t).toEqual([
      { ordem: 0, titulo: "Boas práticas — Ergonomia", texto: "Intro curta.", textoBusca: "boas praticas — ergonomia\nintro curta." },
      { ordem: 1, titulo: "Boas práticas — Ergonomia › Altura da bancada", texto: "Entre 850 e 950 mm.", textoBusca: "boas praticas — ergonomia › altura da bancada\nentre 850 e 950 mm." },
      { ordem: 2, titulo: "Boas práticas — Ergonomia › Aéreo", texto: "Texto.", textoBusca: "boas praticas — ergonomia › aereo\ntexto." },
    ]);
  });
  it("os arquivos versionados têm título, seções e trechos dentro dos limites da tabela", () => {
    const pasta = new URL("../conhecimento/", import.meta.url);
    const arquivos = readdirSync(pasta).filter((n) => n.endsWith(".md"));
    expect(arquivos.length).toBeGreaterThanOrEqual(5);
    for (const a of arquivos) {
      expect(a).toMatch(/^[a-z0-9][a-z0-9-]{0,80}[.]md$/);
      const conteudo = readFileSync(new URL(a, pasta), "utf8");
      expect(conteudo.startsWith("# "), a).toBe(true);
      const t = trechosDoMarkdown(conteudo, a);
      expect(t.filter((x) => x.titulo.includes(" › ")).length, a).toBeGreaterThanOrEqual(2);
      for (const x of t) { expect(x.titulo.length).toBeLessThanOrEqual(200); expect(x.texto.length).toBeLessThanOrEqual(1200); }
    }
  });
});

describe("catálogo como fonte", () => {
  const item = (p: Partial<ItemCatalogo>): ItemCatalogo => ({ ref: "X-1", fab: "Fab", nome: "Item", tipo: "acessorio", cor: "#000000", ...p });

  it("pontua por ref, nome, fabricante e tipo; ignora palavras vazias", () => {
    const corredica = item({ ref: "FGV-TEL-45", fab: "FGVTN", nome: "Corrediça telescópica 450 mm", tipo: "corredica" });
    expect(pontuarItem(corredica, termosDaPergunta("Qual a corrediça da gaveta?"))).toBe(2);   // "corredica" no nome (2) > tipo (1)
    expect(pontuarItem(corredica, termosDaPergunta("FGV-TEL-45"))).toBe(9);                      // fgv, tel, 45 na ref
    expect(pontuarItem(corredica, termosDaPergunta("corrediças"))).toBe(2);                      // plural casa por prefixo
    expect(pontuarItem(corredica, ["de", "da", "para"])).toBe(0);
  });
  it("até 5 itens com pontuação > 0, item da empresa antes do base no empate", () => {
    const proprio = item({ ref: "MDF-BR", fab: "Própria", nome: "MDF Branco da casa", tipo: "chapa" });
    const r = melhoresItens([proprio, ...CATALOGO_BASE], termosDaPergunta("MDF branco"));
    expect(r.length).toBeLessThanOrEqual(5);
    expect(r[0]!.ref).toBe("MDF-BR");
    expect(melhoresItens(CATALOGO_BASE, termosDaPergunta("assunto inexistente zzz"))).toEqual([]);
  });
  it("descrição curta com preços em reais", () => {
    const base = CATALOGO_BASE.find((i) => i.ref === "DTX-BRD")!;
    expect(descreverItem(base)).toBe("MDF Branco Diamante (ref. DTX-BRD), Duratex, tipo Chapa. Preço da chapa: 15 mm R$ 255,00; 18 mm R$ 289,00; 25 mm R$ 405,00. Fita de borda: R$ 1,90 por metro.");
    expect(descreverItem(item({ nome: "Puxador", ref: "PX-1", tipo: "puxador", preco: 1234.5 }))).toBe("Puxador (ref. PX-1), Fab, tipo Puxador. Preço: R$ 1.234,50.");
  });
});
