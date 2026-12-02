// Ficha técnica em PDF → texto por página, no navegador (F5.3, SPEC-006 R7; ADR-0024 §3). O servidor nunca recebe o PDF.
// Este módulo é puro: a montagem e as validações ficam aqui e o pdf.js entra atrás da interface `LeitorPdf` (src/lib/pdfjs.ts),
// de modo que os testes usam um leitor falso e o pdf.js só é baixado quando o usuário escolhe um arquivo.

export const MAX_BYTES_PDF = 20 * 1024 * 1024;
export const MAX_PAGINAS_PDF = 200;
export const MAX_CARACTERES_PDF = 400_000;
export const MAX_TITULO = 160;
export const MAX_NOME_ARQUIVO = 200;

export interface PaginaFicha { numero: number; texto: string }
/** Corpo do `POST /v1/conhecimento/documentos`. */
export interface FichaExtraida { titulo: string; nomeArquivo: string; paginas: PaginaFicha[] }

/** O que o extrator precisa do pdf.js. */
export interface PdfAberto {
  numPaginas: number;
  /** Texto bruto da página `numero` (1..numPaginas), já com as quebras de linha. */
  textoDaPagina(numero: number): Promise<string>;
  encerrar(): Promise<void> | void;
}
export interface LeitorPdf { abrir(dados: Uint8Array): Promise<PdfAberto> }

export interface ArquivoPdf { name: string; type?: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }

export type ResultadoExtracao = { ok: true; ficha: FichaExtraida; caracteres: number } | { ok: false; mensagem: string; cancelado?: boolean };
export interface OpcoesExtracao {
  /** Chamado a cada página lida (1..total). */
  aoProgresso?: (pagina: number, total: number) => void;
  sinal?: AbortSignal;
}

const mb = (bytes: number) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024));
const inteiro = (v: number) => new Intl.NumberFormat("pt-BR").format(v);

export const MENSAGEM_SEM_TEXTO = "Este PDF não tem texto selecionável. Ele parece ser digitalizado (só imagens), e o assistente ainda não lê imagens.";
const MENSAGEM_NAO_PDF = "Este arquivo não é um PDF. Escolha um arquivo .pdf.";
const MENSAGEM_ILEGIVEL = "Não foi possível ler este PDF. Ele pode estar protegido por senha ou danificado.";

/** Recusa antes de ler o conteúdo: tipo e tamanho. `null` = pode seguir. */
export function validarArquivo(a: Pick<ArquivoPdf, "name" | "type" | "size">): string | null {
  const pareceDocumento = /\.pdf$/i.test(a.name) || a.type === "application/pdf";
  if (!pareceDocumento) return MENSAGEM_NAO_PDF;
  if (a.size <= 0) return "O arquivo está vazio.";
  if (a.size > MAX_BYTES_PDF) return `Este PDF tem ${mb(a.size)} MB. O limite é ${mb(MAX_BYTES_PDF)} MB.`;
  return null;
}

/** Todo PDF começa com `%PDF-` (pode haver lixo nos primeiros 1024 bytes, como o próprio pdf.js aceita). */
export function temAssinaturaPdf(dados: Uint8Array): boolean {
  const ini = dados.subarray(0, 1024);
  for (let i = 0; i + 4 < ini.length; i++) {
    if (ini[i] === 0x25 && ini[i + 1] === 0x50 && ini[i + 2] === 0x44 && ini[i + 3] === 0x46 && ini[i + 4] === 0x2d) return true;
  }
  return false;
}

/** Título inicial: o nome do arquivo sem `.pdf`, com espaços normalizados e no máximo 160 caracteres. */
export function tituloDoArquivo(nome: string): string {
  const t = nome.replace(/\.pdf$/i, "").replace(/[\s_]+/g, " ").trim().slice(0, MAX_TITULO).trim();
  return t || "Ficha técnica";
}

/** Texto de uma página a partir dos itens do `getTextContent`: junta os `str` e quebra a linha onde `hasEOL`. Ignora marcadores sem texto. */
export function montarTextoPagina(itens: readonly object[]): string {
  let texto = "";
  for (const it of itens as readonly { str?: unknown; hasEOL?: unknown }[]) {
    if (typeof it.str !== "string") continue;   // TextMarkedContent
    texto += it.str;
    if (it.hasEOL === true) texto += "\n";
  }
  return texto;
}

/**
 * Limpa o texto de uma página para o servidor: sem caracteres de controle (o NUL derruba o Postgres), sem substitutos soltos
 * (UTF-16 inválido), espaços repetidos viram um, linhas aparadas e no máximo uma linha em branco seguida.
 */
export function normalizarTextoPagina(bruto: string): string {
  return bruto
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "�")
    .replace(/[ \t ]+/g, " ")
    .split("\n").map((l) => l.trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Lê o arquivo e monta `{ titulo, nomeArquivo, paginas }`. Recusa (com mensagem em pt-BR) o que o servidor também recusaria:
 * não é PDF, mais de 20 MB, mais de 200 páginas, mais de 400 000 caracteres no total ou nenhum texto selecionável.
 * Páginas sem texto ficam de fora; `numero` guarda a página original (é o que a citação mostra).
 */
export async function extrairFicha(arquivo: ArquivoPdf, obterLeitor: () => Promise<LeitorPdf>, op: OpcoesExtracao = {}): Promise<ResultadoExtracao> {
  const recusa = validarArquivo(arquivo);
  if (recusa) return { ok: false, mensagem: recusa };
  const cancelado = { ok: false, cancelado: true, mensagem: "Leitura do PDF cancelada." } as const;

  let dados: Uint8Array;
  try { dados = new Uint8Array(await arquivo.arrayBuffer()); } catch { return { ok: false, mensagem: "Não foi possível ler o arquivo escolhido." }; }
  if (dados.byteLength > MAX_BYTES_PDF) return { ok: false, mensagem: validarArquivo({ ...arquivo, size: dados.byteLength })! };
  if (!temAssinaturaPdf(dados)) return { ok: false, mensagem: MENSAGEM_NAO_PDF };
  if (op.sinal?.aborted) return cancelado;

  let pdf: PdfAberto;
  try { pdf = await (await obterLeitor()).abrir(dados); } catch { return { ok: false, mensagem: MENSAGEM_ILEGIVEL }; }

  try {
    if (!Number.isInteger(pdf.numPaginas) || pdf.numPaginas < 1) return { ok: false, mensagem: MENSAGEM_ILEGIVEL };
    if (pdf.numPaginas > MAX_PAGINAS_PDF) {
      return { ok: false, mensagem: `Este PDF tem ${inteiro(pdf.numPaginas)} páginas. O limite é ${MAX_PAGINAS_PDF} páginas por ficha.` };
    }
    const paginas: PaginaFicha[] = [];
    let caracteres = 0;
    for (let n = 1; n <= pdf.numPaginas; n++) {
      if (op.sinal?.aborted) return cancelado;
      op.aoProgresso?.(n, pdf.numPaginas);
      let texto: string;
      try { texto = normalizarTextoPagina(await pdf.textoDaPagina(n)); } catch { return { ok: false, mensagem: MENSAGEM_ILEGIVEL }; }
      if (!texto) continue;
      caracteres += texto.length;
      if (caracteres > MAX_CARACTERES_PDF) {
        return { ok: false, mensagem: `O texto deste PDF passa de ${inteiro(MAX_CARACTERES_PDF)} caracteres, que é o limite por ficha. Envie só as páginas que interessam.` };
      }
      paginas.push({ numero: n, texto });
    }
    if (!paginas.length) return { ok: false, mensagem: MENSAGEM_SEM_TEXTO };
    return { ok: true, caracteres, ficha: { titulo: tituloDoArquivo(arquivo.name), nomeArquivo: arquivo.name.slice(0, MAX_NOME_ARQUIVO), paginas } };
  } finally {
    try { await pdf.encerrar(); } catch { /* o PDF já foi lido; falha ao encerrar não muda o resultado */ }
  }
}
