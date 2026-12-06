// F6.2: páginas de ajuda geradas de docs/ajuda/*.md (/ajuda e /ajuda/<tema>) — geração, links entre temas, HTML seguro e plugin.
import { describe, expect, it, vi } from "vitest";
import {
  ARQUIVOS_AJUDA, arquivoDaRota, converterTema, menuDeTemas, montarPaginasAjuda, passosEntreTemas, preencherModeloAjuda, problemasDeLinks,
  resolverLinkAjuda, rotaDoArquivo, saidaDoArquivo, slugDoArquivo, tituloDaPagina,
} from "../build/ajuda";
import { lerTemasAjuda, paginasPublicas, reescritor } from "../build/plugin-paginas";
import modelo from "../ajuda.html?raw";

/** Todos os .md de docs/ajuda, pelo nome do arquivo. */
const brutos = import.meta.glob("../../../docs/ajuda/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const fontes: Record<string, string> = Object.fromEntries(Object.entries(brutos).map(([caminho, md]) => [caminho.split("/").pop()!, md]));

/** Cópia das fontes com um tema acrescido de texto. */
const comTexto = (arquivo: string, extra: string): Record<string, string> => ({ ...fontes, [arquivo]: `${fontes[arquivo]}${extra}` });
const converterTodos = (f: Record<string, string>) => ARQUIVOS_AJUDA.map((a) => converterTema(a, f[a]!));

const temasReais = () => ARQUIVOS_AJUDA.map((a) => converterTema(a, fontes[a]!));

describe("docs/ajuda e a lista de temas", () => {
  it("cada .md da pasta está em ARQUIVOS_AJUDA e cada tema da lista tem o seu .md", () => {
    expect(Object.keys(fontes).sort()).toEqual([...ARQUIVOS_AJUDA].sort());
  });

  it("a lista começa pelo índice e os nomes viram rotas curtas, sem acento nem maiúscula", () => {
    expect(ARQUIVOS_AJUDA[0]).toBe("index.md");
    for (const a of ARQUIVOS_AJUDA) expect(a, a).toMatch(/^[a-z0-9-]+\.md$/);
    expect(new Set(ARQUIVOS_AJUDA).size).toBe(ARQUIVOS_AJUDA.length);
  });

  it("os temas pedidos na F6.2 existem", () => {
    const rotas = ARQUIVOS_AJUDA.map(rotaDoArquivo);
    expect(rotas).toEqual(expect.arrayContaining([
      "/ajuda", "/ajuda/primeiros-passos", "/ajuda/ambiente-e-modulos", "/ajuda/catalogo", "/ajuda/plano-de-corte", "/ajuda/orcamento-e-proposta",
      "/ajuda/producao-e-arquivos", "/ajuda/equipe-e-plano", "/ajuda/assistente-de-ia", "/ajuda/ver-no-meu-espaco", "/ajuda/movel-na-foto",
      "/ajuda/offline-e-sincronizacao", "/ajuda/perguntas-frequentes",
    ]));
  });
});

describe("rotas e links", () => {
  it("índice em /ajuda e ajuda.html; temas em /ajuda/<tema> e ajuda/<tema>.html", () => {
    expect(rotaDoArquivo("index.md")).toBe("/ajuda");
    expect(saidaDoArquivo("index.md")).toBe("ajuda.html");
    expect(slugDoArquivo("index.md")).toBe("");
    expect(rotaDoArquivo("catalogo.md")).toBe("/ajuda/catalogo");
    expect(saidaDoArquivo("catalogo.md")).toBe("ajuda/catalogo.html");
  });

  it("arquivoDaRota aceita as formas servidas pelo nginx e recusa o resto", () => {
    for (const ok of ["/ajuda", "/ajuda/", "/ajuda.html"]) expect(arquivoDaRota(ok), ok).toBe("index.md");
    for (const ok of ["/ajuda/catalogo", "/ajuda/catalogo.html"]) expect(arquivoDaRota(ok), ok).toBe("catalogo.md");
    for (const nao of ["/ajuda/nao-existe", "/ajuda/index", "/ajuda/catalogo/", "/ajuda/Catalogo", "/ajudar", "/x/ajuda", "/ajuda/a/b", "/termos"]) {
      expect(arquivoDaRota(nao), nao).toBeNull();
    }
  });

  it("resolverLinkAjuda reescreve nomes de arquivo (com âncora) e deixa o resto como está", () => {
    expect(resolverLinkAjuda("catalogo.md")).toBe("/ajuda/catalogo");
    expect(resolverLinkAjuda("./catalogo.md#buscar")).toBe("/ajuda/catalogo#buscar");
    expect(resolverLinkAjuda("index.md")).toBe("/ajuda");
    expect(resolverLinkAjuda("nao-existe.md")).toBe("nao-existe.md");
    expect(resolverLinkAjuda("/termos")).toBe("/termos");
    expect(resolverLinkAjuda("https://exemplo.com")).toBe("https://exemplo.com");
  });
});

describe("geração das páginas", () => {
  const paginas = montarPaginasAjuda(fontes, modelo);

  it("cada .md vira uma página, na ordem da lista, com o arquivo de saída certo", () => {
    expect(paginas.map((p) => p.tema.arquivo)).toEqual([...ARQUIVOS_AJUDA]);
    expect(paginas.map((p) => p.saida)).toEqual(ARQUIVOS_AJUDA.map(saidaDoArquivo));
    expect(new Set(paginas.map((p) => p.saida)).size).toBe(ARQUIVOS_AJUDA.length);
  });

  it("todo tema tem título (h1), conteúdo e uma página HTML completa, sem marcas do modelo sobrando", () => {
    for (const p of paginas) {
      expect(p.tema.titulo.length, p.saida).toBeGreaterThan(3);
      expect(p.tema.conteudo, p.saida).toContain("<h1");
      expect(p.html, p.saida).toContain(p.tema.conteudo);
      expect(p.html, p.saida).not.toMatch(/\[\[AJUDA_/);
      expect(p.html, p.saida).toContain(`<title>${p.tema.arquivo === "index.md" ? "Ajuda do Esquadro 3D" : `${p.tema.titulo} — Ajuda do Esquadro 3D`}</title>`);
      expect(p.html, p.saida).toContain('lang="pt-BR"');
    }
  });

  it("títulos dos temas são diferentes entre si", () => {
    const titulos = paginas.map((p) => p.tema.titulo);
    expect(new Set(titulos).size).toBe(titulos.length);
  });

  it("o menu lista todos os temas e marca só o tema aberto com aria-current", () => {
    for (const p of paginas) {
      const menu = menuDeTemas(temasReais(), p.tema.arquivo);
      for (const a of ARQUIVOS_AJUDA) expect(menu).toContain(`href="${rotaDoArquivo(a)}"`);
      expect(menu.match(/aria-current="page"/g)).toHaveLength(1);
      expect(menu).toContain(`<a href="${p.tema.rota}" aria-current="page">`);
      expect(p.html).toContain(menu);
    }
  });

  it("anterior e próximo: o índice só tem próximo, o último só anterior, os do meio têm os dois", () => {
    const temas = temasReais();
    const primeiro = passosEntreTemas(temas, "index.md");
    expect(primeiro).toContain('rel="next"');
    expect(primeiro).not.toContain('rel="prev"');
    expect(primeiro).toContain(`href="${temas[1]!.rota}"`);
    const ultimo = passosEntreTemas(temas, ARQUIVOS_AJUDA.at(-1)!);
    expect(ultimo).toContain('rel="prev"');
    expect(ultimo).not.toContain('rel="next"');
    const meio = passosEntreTemas(temas, "catalogo.md");
    expect(meio).toContain(`href="${rotaDoArquivo("ambiente-e-modulos.md")}"`);
    expect(meio).toContain(`href="${rotaDoArquivo("plano-de-corte.md")}"`);
    expect(passosEntreTemas([temas[0]!], "index.md")).toBe("");
  });

  it("o link Ajuda do topo só é a página atual no índice", () => {
    for (const p of paginas) expect(p.html, p.saida).toContain(`<a href="/ajuda" aria-current="${p.tema.arquivo === "index.md" ? "page" : "false"}">Ajuda</a>`);
  });

  it("o índice linka todos os outros temas", () => {
    const indice = paginas[0]!.tema.conteudo;
    for (const a of ARQUIVOS_AJUDA.slice(1)) expect(indice, a).toContain(`href="${rotaDoArquivo(a)}"`);
  });

  it("o modelo tem todas as marcas e nenhum script (a CSP só permite 'self' e a página não precisa de JavaScript)", () => {
    for (const marca of ["[[AJUDA_CONTEUDO]]", "[[AJUDA_MENU]]", "[[AJUDA_PASSOS]]", "[[AJUDA_TITULO]]", "[[AJUDA_INDICE_ATUAL]]"]) expect(modelo, marca).toContain(marca);
    expect(modelo).not.toMatch(/<script/i);
    expect(modelo).toContain('href="/src/ajuda.css"');
    expect(modelo).toContain('lang="pt-BR"');
    expect(modelo).toContain('<main id="conteudo"');
  });
});

describe("links e ids", () => {
  it("os links entre temas da ajuda real são válidos: temas e âncoras existem, nada ficou como .md", () => {
    expect(problemasDeLinks(temasReais())).toEqual([]);
  });

  it("nenhuma página tem link para .md, javascript: ou caminho relativo solto", () => {
    for (const t of temasReais()) {
      for (const m of t.conteudo.matchAll(/href="([^"]*)"/g)) {
        const h = m[1]!;
        expect(h, `${t.arquivo}: ${h}`).not.toMatch(/\.md(#|$)/);
        expect(h, `${t.arquivo}: ${h}`).toMatch(/^(\/|#|https?:\/\/|mailto:)/);
      }
    }
  });

  it("falha quando um link /ajuda/... aponta para um tema inexistente", () => {
    const ruins = comTexto("catalogo.md", `\n\nVeja [isto](/ajuda/tema-que-nao-existe).`);
    const problemas = problemasDeLinks(converterTodos(ruins));
    expect(problemas).toEqual(['catalogo.md: link "/ajuda/tema-que-nao-existe" aponta para um tema que não existe']);
    expect(() => montarPaginasAjuda(ruins, modelo)).toThrow(/tema-que-nao-existe/);
  });

  it("falha quando o link usa o nome de um arquivo .md que não está na lista", () => {
    const ruins = comTexto("index.md", `\n\nVeja [outro](outro-tema.md).`);
    expect(problemasDeLinks(converterTodos(ruins))).toEqual(['index.md: link "outro-tema.md" não é um tema da ajuda (use o nome do arquivo, como "catalogo.md")']);
  });

  it("falha quando a âncora não existe, na própria página ou no tema de destino", () => {
    const ruins = comTexto("plano-de-corte.md", `\n\n[a](#nada-aqui) e [b](catalogo.md#nada-la).`);
    const problemas = problemasDeLinks(converterTodos(ruins));
    expect(problemas).toEqual([
      'plano-de-corte.md: link "#nada-aqui" aponta para uma âncora que não existe nesta página',
      'plano-de-corte.md: link "/ajuda/catalogo#nada-la" aponta para uma âncora que não existe em catalogo.md',
    ]);
  });

  it("aceita âncora que existe e links para as páginas legais, para o editor e para fora", () => {
    const bons = comTexto("catalogo.md", `\n\n[a](plano-de-corte.md#retalhos), [b](/termos), [c](/privacidade), [d](/), [e](https://exemplo.com.br) e [f](#buscar-um-item).`);
    expect(problemasDeLinks(converterTodos(bons))).toEqual([]);
  });

  it("falha quando dois títulos da mesma página geram o mesmo id", () => {
    const ruins = comTexto("catalogo.md", `\n\n## Repetido\n\n## Repetido\n`);
    expect(problemasDeLinks(converterTodos(ruins))).toEqual(['catalogo.md: título repetido com o mesmo id "repetido"']);
  });

  it("montarPaginasAjuda recusa pasta com tema faltando ou com arquivo fora da lista", () => {
    const { "catalogo.md": _tirado, ...semCatalogo } = fontes;
    expect(() => montarPaginasAjuda(semCatalogo, modelo)).toThrow(/sem arquivo.*catalogo\.md/);
    expect(() => montarPaginasAjuda({ ...fontes, "rascunho.md": "# Rascunho" }, modelo)).toThrow(/fora da lista.*rascunho\.md/);
  });
});

describe("HTML seguro", () => {
  it("o HTML cru do Markdown vira texto: nada de <script>, <img> ou atributos de evento na página", () => {
    const hostil = '# Título <img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\nVeja [x](javascript:alert(1)) e [y](data:text/html,oi).\n\n- item <b>x</b> & "y"';
    const t = converterTema("index.md", hostil);
    expect(t.conteudo).not.toMatch(/<(script|img|b)[ >]/i);
    expect(t.conteudo).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(t.conteudo).not.toMatch(/href="(javascript|data):/i);
    const pagina = preencherModeloAjuda(modelo, t, [t]);
    expect(pagina).not.toMatch(/<script/i);
    expect(pagina).not.toContain("<img");
    expect(pagina).toContain("<title>Ajuda do Esquadro 3D</title>");
  });

  it("o título do tema é escapado no <title> e no menu", () => {
    const t = converterTema("catalogo.md", "# Catálogo <b>&</b>\n\ntexto");
    const pagina = preencherModeloAjuda(modelo, t, [t]);
    expect(pagina).toContain("<title>Catálogo &lt;b&gt;&amp;&lt;/b&gt; — Ajuda do Esquadro 3D</title>");
    expect(menuDeTemas([t], "catalogo.md")).toContain("Catálogo &lt;b&gt;&amp;&lt;/b&gt;");
    expect(tituloDaPagina(t)).toBe("Catálogo <b>&</b> — Ajuda do Esquadro 3D");
  });

  it("tema sem título usa o nome da ajuda", () => {
    expect(converterTema("catalogo.md", "só um parágrafo").titulo).toBe("Ajuda do Esquadro 3D");
  });
});

describe("texto da ajuda", () => {
  it("nenhum tema cita segredo, endereço interno, certificação ou dado pessoal", () => {
    const todo = Object.values(fontes).join("\n");
    expect(todo).not.toMatch(/\b(token|senha do banco|api[_ -]?key|secret|kubectl|k3s|argo|vps)\b/i);
    expect(todo).not.toMatch(/\b(192\.168\.|10\.\d+\.\d+\.\d+|127\.0\.0\.1|localhost)\b/);
    expect(todo).not.toMatch(/\b(ISO ?27001|SOC ?2|pentest|teste de invas[ãa]o|certifica[çc][ãa]o|certificad[oa])\b/i);
    expect(todo).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);   // CPF e CNPJ
  });

  it("usa os nomes de botão exatamente como aparecem na tela", () => {
    const todo = Object.values(fontes).join("\n");
    for (const nome of [
      "**Conferi as medidas na obra**", "**Ver no meu espaço**", "**Móvel na foto**", "**Importar planilha de preços**", "**Emitir orçamento**",
      "**Enviar ao cliente**", "**Aprovar proposta**", "**Pedir ajuste**", "**Sugerir com IA**", "**Cadastrar à mão**", "**sugerido pela IA**",
      "**Baixar ZIP**", "**Abrir para imprimir**", "**Iniciar produção**", "**Enviar convite**", "**Aplicar rascunho**", "**Gerar proposta**",
    ]) expect(todo, nome).toContain(nome);
    expect(todo).toContain("Medidas estimadas por fotos");
  });
});

describe("plugin: leitura da pasta, rotas, dev e build", () => {
  it("lerTemasAjuda lê todos os .md de docs/ajuda", () => {
    expect(Object.keys(lerTemasAjuda()).sort()).toEqual([...ARQUIVOS_AJUDA].sort());
  });

  it("dev e preview reescrevem /ajuda e /ajuda/<tema>, preservando a consulta e deixando o resto em paz", () => {
    const passa = (mw: ReturnType<typeof reescritor>, u: string) => { const r = { url: u }; const n = vi.fn(); mw(r, {}, n); expect(n).toHaveBeenCalledOnce(); return r.url; };
    const preview = reescritor(false);
    expect(passa(preview, "/ajuda")).toBe("/ajuda.html");
    expect(passa(preview, "/ajuda/?x=1")).toBe("/ajuda.html?x=1");
    expect(passa(preview, "/ajuda/catalogo")).toBe("/ajuda/catalogo.html");
    expect(passa(preview, "/ajuda/catalogo.html")).toBe("/ajuda/catalogo.html");
    expect(passa(preview, "/ajuda/nao-existe")).toBe("/ajuda/nao-existe");
    expect(passa(preview, "/termos")).toBe("/termos.html");
    expect(passa(preview, "/")).toBe("/");
    const dev = reescritor(true);
    expect(passa(dev, "/ajuda/catalogo")).toBe("/ajuda.html");
    expect(passa(dev, "/ajuda")).toBe("/ajuda.html");
    expect(passa(dev, "/cadastro")).toBe("/cadastro.html");
  });

  type Plugin = {
    transformIndexHtml: { handler: (html: string, ctx: { path: string; server?: unknown; originalUrl?: string }) => string };
    generateBundle: { order: string; handler: (this: { emitFile: (a: unknown) => void }, o: unknown, bundle: Record<string, unknown>) => void };
    configurePreviewServer: (s: { middlewares: { use: (f: unknown) => void } }) => void;
    configureServer: (s: { middlewares: { use: (f: unknown) => void } }) => void;
  };
  const plugin = paginasPublicas() as unknown as Plugin;

  it("no build o modelo segue com as marcas (a geração das páginas é feita no fim, com o CSS já processado)", () => {
    expect(plugin.transformIndexHtml.handler(modelo, { path: "/ajuda.html" })).toBe(modelo);
  });

  it("no dev o modelo é preenchido com o tema da URL original", () => {
    const { handler } = plugin.transformIndexHtml;
    const servidor = {};
    const catalogo = handler(modelo, { path: "/ajuda.html", server: servidor, originalUrl: "/ajuda/catalogo" });
    expect(catalogo).toContain("<title>Catálogo — Ajuda do Esquadro 3D</title>");
    expect(catalogo).not.toMatch(/\[\[AJUDA_/);
    expect(handler(modelo, { path: "/ajuda.html", server: servidor, originalUrl: "/ajuda" })).toContain("<title>Ajuda do Esquadro 3D</title>");
    expect(handler(modelo, { path: "/ajuda.html", server: servidor })).toContain("<title>Ajuda do Esquadro 3D</title>");
    expect(handler(modelo, { path: "/ajuda.html", server: servidor, originalUrl: "/ajuda/nao-existe" })).toContain("<title>Ajuda do Esquadro 3D</title>");
  });

  it("os middlewares do dev e do preview são registrados", () => {
    const usa = vi.fn();
    plugin.configureServer({ middlewares: { use: usa } });
    plugin.configurePreviewServer({ middlewares: { use: usa } });
    expect(usa).toHaveBeenCalledTimes(2);
  });

  it("generateBundle troca o ajuda.html do build pelo índice e emite um arquivo por tema, com o CSS do modelo", () => {
    const processado = modelo.replace("/src/ajuda.css", "/assets/ajuda-abc123.css");
    const bundle: Record<string, { type: string; source: string | Uint8Array }> = { "ajuda.html": { type: "asset", source: processado }, "index.html": { type: "asset", source: "<html></html>" } };
    const emitidos: { fileName: string; source: string }[] = [];
    plugin.generateBundle.handler.call({ emitFile: (a) => emitidos.push(a as { fileName: string; source: string }) }, {}, bundle);
    expect(plugin.generateBundle.order).toBe("post");
    expect(String(bundle["ajuda.html"]!.source)).toContain("<title>Ajuda do Esquadro 3D</title>");
    expect(String(bundle["ajuda.html"]!.source)).toContain("/assets/ajuda-abc123.css");
    expect(emitidos.map((e) => e.fileName)).toEqual(ARQUIVOS_AJUDA.slice(1).map(saidaDoArquivo));
    for (const e of emitidos) {
      expect(e.source).toContain("/assets/ajuda-abc123.css");
      expect(e.source).not.toMatch(/\[\[AJUDA_/);
    }
    expect(emitidos.find((e) => e.fileName === "ajuda/catalogo.html")!.source).toContain("<title>Catálogo — Ajuda do Esquadro 3D</title>");
  });

  it("generateBundle aceita o modelo como bytes e não faz nada quando o build não tem o ajuda.html", () => {
    const emitidos: unknown[] = [];
    const ctx = { emitFile: (a: unknown) => emitidos.push(a) };
    const bundle: Record<string, { type: string; source: string | Uint8Array }> = { "ajuda.html": { type: "asset", source: new TextEncoder().encode(modelo) } };
    plugin.generateBundle.handler.call(ctx, {}, bundle);
    expect(emitidos).toHaveLength(ARQUIVOS_AJUDA.length - 1);
    expect(typeof bundle["ajuda.html"]!.source).toBe("string");
    const vazio: Record<string, { type: string; source: string }> = {};
    plugin.generateBundle.handler.call(ctx, {}, vazio);
    expect(emitidos).toHaveLength(ARQUIVOS_AJUDA.length - 1);
  });
});
