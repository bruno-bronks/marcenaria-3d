// Páginas legais geradas no build a partir de docs/legal/*.md (fonte única; ADR-0020 item 9).
// Funções puras (sem Node): o plugin do Vite lê os arquivos e chama estas; os testes chamam direto.
import { comSumario, escaparHtml, markdownParaHtml, tituloDoDocumento } from "./markdown.ts";

/** Documento → rota publicada. Os links entre os .md viram links entre as páginas. */
export const DOCUMENTOS = {
  "termos-de-uso.md": { rota: "/termos", pagina: "termos.html" },
  "politica-de-privacidade.md": { rota: "/privacidade", pagina: "privacidade.html" },
} as const;

export type ArquivoLegal = keyof typeof DOCUMENTOS;

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** Versão (AAAA-MM-DD) escrita no comentário de rascunho do topo: "Versão: 2026-11-11 (...)". */
export function versaoDoDocumento(md: string): string {
  const m = /Vers[ãa]o:\s*(\d{4}-\d{2}-\d{2})/.exec(md);
  if (!m) throw new Error("Documento legal sem a linha \"Versão: AAAA-MM-DD\" no comentário do topo.");
  return m[1]!;
}

/** "2026-11-11" → "11 de novembro de 2026". */
export function dataPorExtenso(versao: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(versao);
  const mes = m ? MESES[Number(m[2]) - 1] : undefined;
  if (!m || !mes) throw new Error(`Versão inválida: ${versao}`);
  return `${Number(m[3])} de ${mes} de ${m[1]}`;
}

/** Destino de link entre documentos: "politica-de-privacidade.md" (com ou sem âncora) → "/privacidade". */
export function resolverLinkLegal(destino: string): string {
  const [arquivo = "", ancora] = destino.split("#");
  const doc = (DOCUMENTOS as Record<string, { rota: string }>)[arquivo.replace(/^\.\//, "")];
  return doc ? doc.rota + (ancora ? `#${ancora}` : "") : destino;
}

export interface PaginaLegal {
  titulo: string;
  versao: string;
  /** Corpo do documento já convertido (HTML escapado). */
  conteudo: string;
  vigencia: string;
}

export function converterDocumento(md: string): PaginaLegal {
  const versao = versaoDoDocumento(md);
  return {
    titulo: tituloDoDocumento(md) ?? "Documento legal",
    versao,
    conteudo: markdownParaHtml(md, { resolverLink: resolverLinkLegal }),
    vigencia: dataPorExtenso(versao),
  };
}

/** Preenche o modelo HTML (termos.html / privacidade.html) com o documento convertido. */
export function preencherModelo(modelo: string, pagina: PaginaLegal): string {
  const troca: Record<string, string> = {
    "<!--LEGAL_CONTEUDO-->": comSumario(pagina.conteudo),
    "%LEGAL_TITULO%": escaparHtml(pagina.titulo),
    "%LEGAL_VERSAO%": escaparHtml(pagina.versao),
    "%LEGAL_VIGENCIA%": escaparHtml(pagina.vigencia),
  };
  let saida = modelo;
  for (const [marca, valor] of Object.entries(troca)) saida = saida.split(marca).join(valor);
  return saida;
}
