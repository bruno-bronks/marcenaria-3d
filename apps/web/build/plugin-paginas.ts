// Plugin do Vite: páginas públicas fora do editor (/cadastro, /termos, /privacidade).
//  - dev e preview: reescreve as rotas sem extensão para o .html (em produção quem faz isso é o nginx);
//  - transformIndexHtml: preenche termos.html e privacidade.html com docs/legal/*.md (fonte única);
//  - expõe a versão dos documentos (a mesma que o cadastro envia no aceite) como constante de build.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { converterDocumento, DOCUMENTOS, preencherModelo, versaoDoDocumento, type ArquivoLegal } from "./legal.ts";

const PASTA_LEGAL = resolve(import.meta.dirname, "../../../docs/legal");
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

export function paginasPublicas(): Plugin {
  const reescrever = (req: { url?: string }, _res: unknown, next: () => void) => {
    const [caminho = "", consulta] = (req.url ?? "").split("?");
    const alvo = ROTAS[caminho];
    if (alvo) req.url = alvo + (consulta ? `?${consulta}` : "");
    next();
  };
  return {
    name: "esquadro-paginas-publicas",
    config: () => ({ define: { __VERSAO_LEGAL__: JSON.stringify(versaoLegalVigente()) } }),
    configureServer: (server) => { server.middlewares.use(reescrever); },
    configurePreviewServer: (server) => { server.middlewares.use(reescrever); },
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        const pagina = ctx.path.replace(/^\//, "").split("?")[0];
        const arquivo = (Object.keys(DOCUMENTOS) as ArquivoLegal[]).find((a) => DOCUMENTOS[a].pagina === pagina);
        if (!arquivo) return html;
        return preencherModelo(html, converterDocumento(lerDocumentoLegal(arquivo)));
      },
    },
  };
}
