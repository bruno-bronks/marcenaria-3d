// F3.4c: conversor Markdown das páginas legais e geração de /termos e /privacidade a partir de docs/legal (fonte única).
import { describe, expect, it } from "vitest";
import { comSumario, markdownParaHtml, semComentarios, slug, tituloDoDocumento } from "../build/markdown";
import { converterDocumento, dataPorExtenso, preencherModelo, resolverLinkLegal, versaoDoDocumento } from "../build/legal";
import termosMd from "../../../docs/legal/termos-de-uso.md?raw";
import privacidadeMd from "../../../docs/legal/politica-de-privacidade.md?raw";
import modeloTermos from "../termos.html?raw";
import modeloPrivacidade from "../privacidade.html?raw";

describe("conversor Markdown", () => {
  it("escapa HTML cru: <script> e atributos viram texto", () => {
    const html = markdownParaHtml('<script>alert(1)</script>\n\n# Título <img src=x onerror=alert(1)>\n\n- item <b>x</b> & "y"');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&amp; &quot;y&quot;");
  });

  it("títulos com id estável, parágrafos unindo linhas e negrito/itálico/código", () => {
    const html = markdownParaHtml("## 1. Quem somos\nLinha um\nlinha dois com **forte**, *ênfase* e `__Host-x`.\n\n### Sub");
    expect(html).toContain('<h2 id="1-quem-somos">1. Quem somos</h2>');
    expect(html).toContain("<p>Linha um linha dois com <strong>forte</strong>, <em>ênfase</em> e <code>__Host-x</code>.</p>");
    expect(html).toContain('<h3 id="sub">Sub</h3>');
  });

  it("não interpreta Markdown dentro de código inline", () => {
    expect(markdownParaHtml("`**a** <b>`")).toBe("<p><code>**a** &lt;b&gt;</code></p>");
  });

  it("listas com marcador e numeradas, inclusive logo depois de um parágrafo e com continuação", () => {
    const html = markdownParaHtml("Você pode pedir:\n- um\n- dois\n  continua\n\n1. a\n2. b");
    expect(html).toContain("<p>Você pode pedir:</p>");
    expect(html).toContain("<ul><li>um</li><li>dois continua</li></ul>");
    expect(html).toContain("<ol><li>a</li><li>b</li></ol>");
  });

  it("tabela com cabeçalho, células escapadas e região rolável rotulada pelo título anterior", () => {
    const html = markdownParaHtml("## 3. Dados\n| Quem | Dados |\n|---|---|\n| Visitante | IP <b>x</b> |\n| Só uma |\n\nDepois.");
    expect(html).toContain('<div class="tabela" role="region" aria-label="Tabela: 3. Dados" tabindex="0">');
    expect(html).toContain('<th scope="col">Quem</th><th scope="col">Dados</th>');
    expect(html).toContain("<td>Visitante</td><td>IP &lt;b&gt;x&lt;/b&gt;</td>");
    expect(html).toContain("<td>Só uma</td><td></td>");
    expect(html).toContain("<p>Depois.</p>");
  });

  it("links: http(s), mailto e relativos; esquemas perigosos viram texto", () => {
    const html = markdownParaHtml("[ok](https://exemplo.com/a?b=1&c=2) [mail](mailto:a@b.com) [rel](outra.md#x) [ruim](javascript:alert(1)) [dados](data:text/html;base64,AAA) [duplo](//evil.com)");
    expect(html).toContain('<a href="https://exemplo.com/a?b=1&amp;c=2">ok</a>');
    expect(html).toContain('<a href="mailto:a@b.com">mail</a>');
    expect(html).toContain('<a href="outra.md#x">rel</a>');
    expect(html).not.toMatch(/href="javascript/i);
    expect(html).not.toMatch(/href="data:/i);
    expect(html).not.toContain('href="//evil.com"');
    expect(html).toContain("ruim");
  });

  it("aspas no destino não escapam do atributo", () => {
    const html = markdownParaHtml('[x](https://a.com/"onmouseover="alert(1))');
    const a = new DOMParser().parseFromString(html, "text/html").querySelector("a");
    expect(a?.getAttributeNames()).toEqual(["href"]);
  });

  it("resolverLink reescreve o destino; URL e e-mail soltos viram link, mas não dentro de outro link", () => {
    const html = markdownParaHtml("Veja [a política](politica-de-privacidade.md#8) em https://marcenaria.bronks.ia.br. Fale com privacidade@marcenaria.bronks.ia.br.", { resolverLink: resolverLinkLegal });
    expect(html).toContain('<a href="/privacidade#8">a política</a>');
    expect(html).toContain('<a href="https://marcenaria.bronks.ia.br">https://marcenaria.bronks.ia.br</a>.');
    expect(html).toContain('<a href="mailto:privacidade@marcenaria.bronks.ia.br">privacidade@marcenaria.bronks.ia.br</a>.');
    expect(markdownParaHtml("[ver https://x.com](https://y.com)")).toBe('<p><a href="https://y.com">ver https://x.com</a></p>');
  });

  it("remove comentários HTML (inclusive o rascunho do topo, em várias linhas)", () => {
    const md = "<!--\nRASCUNHO\nVersão: 2026-11-11\n-->\n# Título\n\nTexto <!-- oculto --> fim";
    expect(semComentarios(md)).not.toContain("RASCUNHO");
    const html = markdownParaHtml(md);
    expect(html).not.toContain("RASCUNHO");
    expect(html).not.toContain("oculto");
    expect(html).toContain('<h1 id="titulo">Título</h1>');
    expect(tituloDoDocumento(md)).toBe("Título");
  });

  it("slug tira acentos e pontuação", () => {
    expect(slug("6. Transferência internacional")).toBe("6-transferencia-internacional");
  });
});

describe("páginas legais geradas de docs/legal", () => {
  it("a versão vem do comentário do topo e é a mesma nos dois documentos", () => {
    expect(versaoDoDocumento(termosMd)).toBe("2026-12-08");
    expect(versaoDoDocumento(privacidadeMd)).toBe(versaoDoDocumento(termosMd));
    expect(() => versaoDoDocumento("# sem versão")).toThrow(/Versão/);
  });

  it("data de vigência por extenso", () => {
    expect(dataPorExtenso("2026-11-11")).toBe("11 de novembro de 2026");
    expect(dataPorExtenso("2027-03-05")).toBe("5 de março de 2027");
    expect(() => dataPorExtenso("2026-13-01")).toThrow();
  });

  it("os termos ficam sem o comentário de rascunho, com a vigência e o link para /privacidade", () => {
    const pagina = converterDocumento(termosMd);
    const html = preencherModelo(modeloTermos, pagina);
    expect(html).not.toContain("<!--");
    expect(html).not.toContain("RASCUNHO");
    expect(html).not.toMatch(/%LEGAL_|LEGAL_CONTEUDO/);
    expect(html).toContain("<title>Termos de Uso do Esquadro</title>");
    expect(html).toContain("Versão de 8 de dezembro de 2026");
    for (const [n, item] of [[2, "Teste"], [3, "Pagamento"], [4, "Vencimento"], [5, "Desistência e reembolso"]]) expect(html).toContain(`<ol start="${n}"><li><strong>${item}.`);
    expect(html).toContain('<time datetime="2026-12-08">8 de dezembro de 2026</time>');
    expect(html).toContain('<a href="/privacidade">Política de Privacidade</a>');
    expect(html).not.toContain(".md");
    expect(html).not.toContain("<script");
  });

  it("a política tem as tabelas, o e-mail do encarregado como link e nenhum .md sobrando", () => {
    const html = preencherModelo(modeloPrivacidade, converterDocumento(privacidadeMd));
    expect(html).toContain("<title>Política de Privacidade do Esquadro</title>");
    expect(html).toContain('role="region"');
    expect((html.match(/<table>/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('<th scope="col">Base legal (LGPD, art. 7º)</th>');
    expect(html).toContain('href="mailto:privacidade@marcenaria.bronks.ia.br"');
    expect(html).not.toMatch(/href="[^"]*\.md/);
    expect(html).not.toContain("<!--");
  });

  it("os links relativos entre os documentos de docs/legal apontam para rotas publicadas", () => {
    for (const md of [termosMd, privacidadeMd]) {
      for (const m of md.matchAll(/\]\(([^)]+\.md[^)]*)\)/g)) expect(resolverLinkLegal(m[1]!)).toMatch(/^\/(termos|privacidade)(#.*)?$/);
    }
    expect(resolverLinkLegal("termos-de-uso.md")).toBe("/termos");
    expect(resolverLinkLegal("https://x.com/y.md")).toBe("https://x.com/y.md");
  });
});

describe("sumário Nesta página", () => {
  it("vem logo abaixo do título, com um link por seção e sem marcação dentro", () => {
    const html = comSumario(markdownParaHtml("# T\n\n## Um **a**\n\n## Dois\n\n## Três\n"));
    expect(html).toMatch(/<\/h1>\n<details class="sumario"><summary>Nesta página<\/summary><ul><li><a href="#um-a">Um a<\/a><\/li>/);
    expect(html.match(/<li>/g)).toHaveLength(3);
  });
  it("página curta fica como está", () => {
    const curta = markdownParaHtml("# T\n\n## Um\n");
    expect(comSumario(curta)).toBe(curta);
  });
});
