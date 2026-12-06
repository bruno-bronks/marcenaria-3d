// F3.4c: configuração que não roda no jsdom — CSP por rota no nginx, service worker e plugin de build das páginas públicas.
import { describe, expect, it, vi } from "vitest";
import nginx from "../nginx.conf?raw";
import swFonte from "../public/sw.js?raw";
import modeloCadastro from "../cadastro.html?raw";
import { paginasPublicas, versaoLegalVigente } from "../build/plugin-paginas";

const CLOUDFLARE = "https://challenges.cloudflare.com";
const semComentarios = (s: string) => s.split(/\r?\n/).filter((l) => !l.trim().startsWith("#")).join("\n");
const conf = semComentarios(nginx);

const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`);
/** Conteúdo de um `location <ref> { ... }` (os blocos do arquivo não têm chaves aninhadas). */
function bloco(ref: string): string {
  const m = new RegExp(`location\\s+${escapar(ref).replace(/ +/g, "\\s+")}\\s*\\{`).exec(conf);
  expect(m, `location ${ref}`).not.toBeNull();
  return conf.slice(m!.index, conf.indexOf("}", m!.index));
}
const cabecalho = (corpo: string, nome: string) => {
  const m = new RegExp(`add_header ${nome} (?:"([^"]*)"|(\\S+?))\\s*(?:always)?;`).exec(corpo);
  return m?.[1] ?? m?.[2];
};
const csp = (corpo: string) => cabecalho(corpo, "Content-Security-Policy");
function diretivas(politica: string | undefined): Map<string, string> {
  expect(politica).toBeTruthy();
  return new Map(politica!.split(";").map((d) => d.trim()).filter(Boolean).map((d) => { const [nome, ...resto] = d.split(/\s+/); return [nome!, resto.join(" ")] as const; }));
}

describe("CSP por rota (nginx.conf)", () => {
  const editor = diretivas(csp(bloco("/")));

  it("o editor e o nível do servidor não têm nenhuma origem externa", () => {
    expect(csp(bloco("/"))).not.toContain("cloudflare");
    expect(csp(conf.slice(conf.indexOf("server {"), conf.indexOf("location = /healthz")))).not.toContain("cloudflare");
    expect(editor.get("script-src")).toBe("'self'");
    expect(editor.has("frame-src")).toBe(false);
  });

  for (const rota of ["= /cadastro", "= /cadastro.html"]) {
    it(`location ${rota}: CSP do editor mais script-src e frame-src do Turnstile, sem 'unsafe-inline' em script`, () => {
      const corpo = bloco(rota);
      const d = diretivas(csp(corpo));
      expect(d.get("script-src")).toBe(`'self' ${CLOUDFLARE}`);
      expect(d.get("frame-src")).toBe(CLOUDFLARE);
      expect(d.get("script-src")).not.toContain("unsafe");
      // todas as demais diretivas são exatamente as do editor
      for (const [nome, valor] of editor) if (nome !== "script-src") expect(d.get(nome), nome).toBe(valor);
      expect([...d.keys()].filter((k) => !editor.has(k))).toEqual(["frame-src"]);
      expect(d.get("frame-ancestors")).toBe("'none'");
      expect(d.get("connect-src")).toBe("'self' blob:");
      expect(corpo).toContain("try_files /cadastro.html =404");
      expect(cabecalho(corpo, "X-Content-Type-Options")).toBe("nosniff");
      expect(cabecalho(corpo, "Cache-Control")).toBe("no-cache");
    });
  }

  it("F7.2: todo location que define CSP libera blob: em connect-src (o <model-viewer> lê o GLB por fetch) e nada mais além de 'self'", () => {
    const todas = [...conf.matchAll(/location\s+([^{]+?)\s*\{/g)].map((m) => m[1]!.trim());
    const comCsp = todas.filter((ref) => csp(bloco(ref)) !== undefined);
    expect(comCsp).toHaveLength(6);   // cadastro, cadastro.html, termos/privacidade, ajuda (índice e temas) e o fallback; o nível do servidor tem a sua, conferida abaixo
    for (const ref of comCsp) expect(diretivas(csp(bloco(ref))).get("connect-src"), `location ${ref}`).toBe("'self' blob:");
    expect(diretivas(csp(conf.slice(conf.indexOf("server {"), conf.indexOf("location = /healthz")))).get("connect-src")).toBe("'self' blob:");
    // sem origem externa de dados e sem worker blob: (Draco/KTX2/Meshopt não são usados pelo modelo do Esquadro)
    expect(editor.get("worker-src")).toBe("'self'");
    expect(editor.get("default-src")).toBe("'self'");
    expect(csp(bloco("/"))).not.toMatch(/gstatic|https?:/);
  });

  it("a exceção da Cloudflare existe só nas locations do cadastro", () => {
    const todas = [...conf.matchAll(/location\s+([^{]+?)\s*\{/g)].map((m) => m[1]!.trim());
    const comCloudflare = todas.filter((ref) => bloco(ref).includes("cloudflare"));
    expect(comCloudflare.sort()).toEqual(["= /cadastro", "= /cadastro.html"]);
    expect((conf.match(/challenges\.cloudflare\.com/g) ?? []).length).toBe(4);   // 2 diretivas × 2 locations
  });

  it("/termos e /privacidade: servidas pelos próprios .html (não pelo fallback do editor), com a CSP atual", () => {
    const ref = Array.from(conf.matchAll(/location\s+(~\s+[^{]*termos[^{]*?)\s*\{/g))[0]?.[1]?.trim();
    expect(ref).toBeDefined();
    const corpo = bloco(ref!);
    expect(corpo).toContain("try_files /$1.html =404");
    expect(csp(corpo)).toBe(csp(bloco("/")));
    expect(cabecalho(corpo, "X-Content-Type-Options")).toBe("nosniff");
    const re = new RegExp(ref!.replace(/^~ /, ""));
    for (const ok of ["/termos", "/privacidade", "/termos.html", "/privacidade.html"]) expect(re.test(ok), ok).toBe(true);
    for (const nao of ["/termos/", "/termos-x", "/x/termos", "/privacidade.htm"]) expect(re.test(nao), nao).toBe(false);
  });

  describe("/ajuda e /ajuda/<tema> (F6.2)", () => {
    const refIndice = () => [...conf.matchAll(/location\s+(~\s+\^\/ajuda\([^{]*?)\s*\{/g)][0]?.[1]?.trim();
    const refTema = () => [...conf.matchAll(/location\s+(~\s+\^\/ajuda\/\([^{]*?)\s*\{/g)][0]?.[1]?.trim();
    const regex = (ref: string) => new RegExp(ref.replace(/^~ /, ""));

    it("o índice é servido por ajuda.html, com ou sem .html e barra final, e não pelo fallback do editor", () => {
      const ref = refIndice();
      expect(ref).toBeDefined();
      const corpo = bloco(ref!);
      expect(corpo).toContain("try_files /ajuda.html =404");
      const re = regex(ref!);
      for (const ok of ["/ajuda", "/ajuda.html", "/ajuda/"]) expect(re.test(ok), ok).toBe(true);
      for (const nao of ["/ajuda/catalogo", "/ajudar", "/x/ajuda", "/ajuda.htm", "/ajuda//"]) expect(re.test(nao), nao).toBe(false);
    });

    it("cada tema é servido por ajuda/<tema>.html, com ou sem .html, e tema inexistente dá 404", () => {
      const ref = refTema();
      expect(ref).toBeDefined();
      const corpo = bloco(ref!);
      expect(corpo).toContain("try_files /ajuda/$1.html =404");
      const re = regex(ref!);
      for (const ok of ["/ajuda/catalogo", "/ajuda/catalogo.html", "/ajuda/plano-de-corte", "/ajuda/ver-no-meu-espaco"]) expect(re.exec(ok)?.[1], ok).toBe(ok.split("/")[2]!.replace(".html", ""));
      for (const nao of ["/ajuda/", "/ajuda/catalogo/", "/ajuda/Catalogo", "/ajuda/a/b", "/ajuda/..%2f", "/ajuda/c_d"]) expect(re.test(nao), nao).toBe(false);
      expect(corpo).not.toContain("index.html");
    });

    it("as duas locations têm a mesma CSP do editor (sem origem externa) e todos os cabeçalhos das páginas legais", () => {
      const legal = bloco(Array.from(conf.matchAll(/location\s+(~\s+[^{]*termos[^{]*?)\s*\{/g))[0]![1]!.trim());
      for (const ref of [refIndice()!, refTema()!]) {
        const corpo = bloco(ref);
        expect(csp(corpo), ref).toBe(csp(bloco("/")));
        expect(csp(corpo), ref).not.toMatch(/https?:|cloudflare|unsafe-eval/);
        expect(diretivas(csp(corpo)).get("script-src"), ref).toBe("'self'");
        expect(cabecalho(corpo, "Cache-Control"), ref).toBe("no-cache");
        for (const nome of ["X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy", "Cross-Origin-Opener-Policy"]) {
          expect(cabecalho(corpo, nome), `${ref} ${nome}`).toBe(cabecalho(legal, nome));
        }
        expect(cabecalho(corpo, "X-Content-Type-Options")).toBe("nosniff");
        expect(cabecalho(corpo, "Referrer-Policy")).toBe("no-referrer");
      }
    });

    it("as locations da ajuda vêm antes do fallback do SPA", () => {
      expect(conf.indexOf(refIndice()!)).toBeLessThan(conf.search(/location \/ \{/));
      expect(conf.indexOf(refTema()!)).toBeLessThan(conf.search(/location \/ \{/));
    });
  });

  it("o fallback do SPA continua só em location /, depois das rotas públicas", () => {
    expect(bloco("/")).toContain("try_files $uri /index.html");
    expect(conf.search(/location = \/cadastro \{/)).toBeLessThan(conf.search(/location \/ \{/));
    expect(conf.match(/try_files [^;]*\/index\.html/g)).toHaveLength(1);
  });

  it("toda location com cabeçalhos repete a CSP (add_header não herda do servidor)", () => {
    for (const m of conf.matchAll(/location\s+([^{]+?)\s*\{/g)) {
      const ref = m[1]!.trim();
      const corpo = bloco(ref);
      if (corpo.includes("add_header") && /try_files .*(html|index)/.test(corpo)) expect(csp(corpo), ref).toBeTruthy();
    }
  });
});

describe("service worker (public/sw.js)", () => {
  function carregar() {
    const ouvintes: Record<string, (e: unknown) => void> = {};
    const self = { location: { origin: "https://esquadro.test" }, addEventListener: (t: string, f: (e: unknown) => void) => { ouvintes[t] = f; }, skipWaiting() {}, clients: { claim: async () => {} } };
    const cache = { put: vi.fn(async () => {}), match: vi.fn(async () => undefined) };
    const caches = { open: async () => cache, keys: async () => [], delete: async () => true };
    const rede = vi.fn(async () => ({ ok: true, type: "basic", clone: () => ({}) }));
    new Function("self", "caches", "fetch", swFonte)(self, caches, rede);
    return {
      interceptou(url: string, opcoes: { method?: string; mode?: string } = {}): boolean {
        const respondWith = vi.fn();
        ouvintes.fetch!({ request: { method: "GET", mode: "navigate", ...opcoes, url }, respondWith });
        return respondWith.mock.calls.length > 0;
      },
    };
  }

  it("não intercepta /cadastro, /termos, /privacidade e /ajuda (com ou sem .html e barra final)", () => {
    const sw = carregar();
    for (const p of ["/cadastro", "/cadastro.html", "/cadastro/", "/termos", "/termos.html", "/privacidade", "/privacidade.html", "/ajuda", "/ajuda.html", "/ajuda/", "/ajuda/catalogo", "/ajuda/catalogo.html", "/ajuda/plano-de-corte"]) {
      expect(sw.interceptou(`https://esquadro.test${p}`), p).toBe(false);
    }
    expect(sw.interceptou("https://esquadro.test/cadastro?origem=x")).toBe(false);
  });

  it("continua sem interceptar API, login, link público, outras origens e escritas — e intercepta o editor", () => {
    const sw = carregar();
    for (const p of ["/v1/cadastro", "/auth/login", "/p/o/abc"]) expect(sw.interceptou(`https://esquadro.test${p}`), p).toBe(false);
    expect(sw.interceptou("https://challenges.cloudflare.com/turnstile/v0/api.js")).toBe(false);
    expect(sw.interceptou("https://esquadro.test/", { method: "POST" })).toBe(false);
    expect(sw.interceptou("https://esquadro.test/")).toBe(true);
    expect(sw.interceptou("https://esquadro.test/assets/index-abc.js", { mode: "no-cors" })).toBe(true);
    expect(sw.interceptou("https://esquadro.test/cadastro-x")).toBe(true);   // só as rotas exatas são públicas
    expect(sw.interceptou("https://esquadro.test/ajudar")).toBe(true);
    expect(sw.interceptou("https://esquadro.test/ajuda/a/b")).toBe(true);
  });
});

describe("plugin das páginas públicas", () => {
  it("a versão vigente vem de docs/legal e é a que o cadastro envia", () => {
    expect(versaoLegalVigente()).toBe("2026-11-14");
  });

  it("dev e preview reescrevem /cadastro, /termos e /privacidade para o .html, preservando a consulta", () => {
    const plugin = paginasPublicas() as unknown as {
      configurePreviewServer: (s: { middlewares: { use: (f: (r: { url?: string }, res: unknown, n: () => void) => void) => void } }) => void;
    };
    let mw!: (r: { url?: string }, res: unknown, n: () => void) => void;
    plugin.configurePreviewServer({ middlewares: { use: (f) => { mw = f; } } });
    const url = (u: string) => { const r = { url: u }; const n = vi.fn(); mw(r, {}, n); expect(n).toHaveBeenCalledOnce(); return r.url; };
    expect(url("/cadastro")).toBe("/cadastro.html");
    expect(url("/termos")).toBe("/termos.html");
    expect(url("/privacidade?x=1")).toBe("/privacidade.html?x=1");
    expect(url("/")).toBe("/");
    expect(url("/cadastro/extra")).toBe("/cadastro/extra");
    expect(url("/assets/cadastro.js")).toBe("/assets/cadastro.js");
  });

  it("transformIndexHtml preenche só termos.html e privacidade.html", () => {
    const plugin = paginasPublicas() as unknown as { transformIndexHtml: { handler: (html: string, ctx: { path: string }) => string } };
    const { handler } = plugin.transformIndexHtml;
    expect(handler(modeloCadastro, { path: "/cadastro.html" })).toBe(modeloCadastro);
    expect(handler("<main><!--LEGAL_CONTEUDO--></main>", { path: "/termos.html" })).toContain("<h1");
    expect(handler("<main><!--LEGAL_CONTEUDO--></main>", { path: "/privacidade.html" })).toContain("Política de Privacidade do Esquadro");
  });

  it("a página de cadastro não tem script inline (a CSP só permite 'self' e a Cloudflare)", () => {
    expect(modeloCadastro).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(modeloCadastro).toContain('src="/src/cadastro.ts"');
    expect(modeloCadastro).toContain('lang="pt-BR"');
  });
});
