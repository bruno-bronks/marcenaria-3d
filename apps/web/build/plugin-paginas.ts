// Plugin do Vite: páginas públicas fora do editor (/cadastro, /termos, /privacidade, /ajuda e /ajuda/<tema>).
//  - dev e preview: reescreve as rotas sem extensão para o .html (em produção quem faz isso é o nginx);
//  - transformIndexHtml: preenche termos.html e privacidade.html com docs/legal/*.md (fonte única);
//  - ajuda: o modelo ajuda.html vira uma página por tema de docs/ajuda/*.md (dev: preenchido na hora; build: gerado no fim, em generateBundle);
//  - expõe a versão dos documentos (a mesma que o cadastro envia no aceite) como constante de build.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { arquivoDaRota, montarPaginasAjuda, saidaDoArquivo } from "./ajuda.ts";
import { converterDocumento, DOCUMENTOS, preencherModelo, versaoDoDocumento, type ArquivoLegal } from "./legal.ts";

const PASTA_LEGAL = resolve(import.meta.dirname, "../../../docs/legal");
const PASTA_AJUDA = resolve(import.meta.dirname, "../../../docs/ajuda");
const ROTAS: Record<string, string> = { "/cadastro": "/cadastro.html", "/termos": "/termos.html", "/privacidade": "/privacidade.html" };

export function lerDocumentoLegal(arquivo: ArquivoLegal): string {
  const caminho = resolve(PASTA_LEGAL, arquivo);
  if (!existsSync(caminho)) {
    throw new Error(`Documento legal não encontrado: ${caminho}. O build das páginas /termos e /privacidade precisa de docs/legal/ (no Docker, copie essa pasta para o contexto).`);
  }
  return readFileSync(caminho, "utf8");
}

/** Versão dos Termos e da Política (precisam ser iguais; é o que o servidor confere no aceite). */
export function versaoLegalVigente(): string {
  const versoes = (Object.keys(DOCUMENTOS) as ArquivoLegal[]).map((a) => versaoDoDocumento(lerDocumentoLegal(a)));
  if (new Set(versoes).size !== 1) throw new Error(`Termos e Política com versões diferentes: ${versoes.join(" ≠ ")}`);
  return versoes[0]!;
}

/** Markdown de cada tema da ajuda, por nome de arquivo ("catalogo.md"). */
export function lerTemasAjuda(): Record<string, string> {
  if (!existsSync(PASTA_AJUDA)) {
    throw new Error(`Pasta da ajuda não encontrada: ${PASTA_AJUDA}. O build das páginas /ajuda precisa de docs/ajuda/ (no Docker, copie essa pasta para o contexto).`);
  }
  const fontes: Record<string, string> = {};
  for (const nome of readdirSync(PASTA_AJUDA)) if (nome.endsWith(".md")) fontes[nome] = readFileSync(resolve(PASTA_AJUDA, nome), "utf8");
  return fontes;
}

type Middleware = (req: { url?: string }, res: unknown, next: () => void) => void;

/** Reescreve as rotas sem extensão para o .html. `ajudaDev`: no dev todos os temas usam o modelo ajuda.html (preenchido na hora). */
export function reescritor(ajudaDev: boolean): Middleware {
  return (req, _res, next) => {
    const [caminho = "", consulta] = (req.url ?? "").split("?");
    const ajuda = arquivoDaRota(caminho);
    const alvo = ajuda ? `/${ajudaDev ? "ajuda.html" : saidaDoArquivo(ajuda)}` : ROTAS[caminho];
    if (alvo) req.url = alvo + (consulta ? `?${consulta}` : "");
    next();
  };
}

export function paginasPublicas(): Plugin {
  return {
    name: "esquadro-paginas-publicas",
    config: () => ({ define: { __VERSAO_LEGAL__: JSON.stringify(versaoLegalVigente()) } }),
    configureServer: (server) => { server.middlewares.use(reescritor(true)); },
    configurePreviewServer: (server) => { server.middlewares.use(reescritor(false)); },
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        const pagina = ctx.path.replace(/^\//, "").split("?")[0];
        if (pagina === "ajuda.html") {
          // Build: o modelo segue com as marcas [[AJUDA_…]] e generateBundle gera uma página por tema.
          // Dev: o tema vem da URL original ("/ajuda/catalogo"), porque o middleware a reescreveu para /ajuda.html.
          if (!ctx.server) return html;
          const arquivo = arquivoDaRota((ctx.originalUrl ?? "/ajuda").split("?")[0]!) ?? "index.md";
          const fontes = lerTemasAjuda();
          const paginas = montarPaginasAjuda(fontes, html);
          return paginas.find((p) => p.tema.arquivo === arquivo)!.html;
        }
        const arquivo = (Object.keys(DOCUMENTOS) as ArquivoLegal[]).find((a) => DOCUMENTOS[a].pagina === pagina);
        if (!arquivo) return html;
        return preencherModelo(html, converterDocumento(lerDocumentoLegal(arquivo)));
      },
    },
    generateBundle: {
      order: "post",
      handler(_opcoes, bundle) {
        const modelo = bundle["ajuda.html"];
        if (!modelo || modelo.type !== "asset") return;
        const fonte = typeof modelo.source === "string" ? modelo.source : new TextDecoder().decode(modelo.source);
        for (const p of montarPaginasAjuda(lerTemasAjuda(), fonte)) {
          if (p.saida === "ajuda.html") modelo.source = p.html;
          else this.emitFile({ type: "asset", fileName: p.saida, source: p.html });
        }
      },
    },
  };
}
