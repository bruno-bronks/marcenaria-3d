// Fichas técnicas da empresa na base de conhecimento (F5.3, SPEC-006 R7 e R21). REST do projeto-svc, que NÃO depende da IA:
// listar, enviar e remover continuam funcionando com o assistente fora do ar (R12). O servidor recebe só o texto extraído do PDF.
import type { FichaExtraida } from "./ficha-pdf";

/** Máximo de documentos por empresa (R7); o servidor devolve o valor vigente em `limite`. */
export const LIMITE_DOCUMENTOS = 100;

/** Igual ao schema `DocumentoConhecimento` do contrato 1.23.0. */
export interface DocumentoConhecimento {
  id: string; titulo: string; nomeArquivo: string; paginas: number; trechos: number; caracteres: number; criadoEm: string; criadoPor: string;
}
export interface ListaDocumentos { documentos: DocumentoConhecimento[]; limite: number }

export type FalhaConhecimento = { ok: false; mensagem: string; codigo?: string; status?: number };
type Resultado<T> = ({ ok: true } & T) | FalhaConhecimento;

type Acao = "listar" | "enviar" | "remover";
interface Problema { codigo?: string }

const SEM_CONEXAO: FalhaConhecimento = { ok: false, mensagem: "Sem conexão com o servidor agora. Tente de novo quando a rede voltar." };

/** Mensagem em pt-BR para uma resposta de erro (RFC 9457) das rotas de conhecimento. */
export function mensagemConhecimento(status: number, codigo: string | undefined, acao: Acao): string {
  if (status === 401) return "Sua sessão expirou. Entre de novo para continuar.";
  if (status === 403) {
    return acao === "listar"
      ? "Seu papel não permite ver as fichas técnicas da empresa."
      : "Só o dono e os projetistas enviam e apagam fichas técnicas.";
  }
  if (codigo === "CONHECIMENTO_LIMITE" || (status === 409 && acao === "enviar")) {
    return `A empresa já tem ${LIMITE_DOCUMENTOS} fichas técnicas. Apague alguma que não usa mais para enviar outra.`;
  }
  if (codigo === "CONHECIMENTO_INVALIDO" || (status === 422 && acao === "enviar")) {
    return "O servidor não aceitou esta ficha. Confira se o PDF tem até 200 páginas, no máximo 400 mil caracteres de texto e texto selecionável (não escaneado).";
  }
  if (status === 404 && acao === "remover") return "Essa ficha técnica não existe mais. A lista foi atualizada.";
  if (status === 503) return "O servidor de fichas técnicas está indisponível no momento. Tente de novo em alguns minutos.";
  return acao === "listar" ? "Não foi possível carregar as fichas técnicas agora. Tente de novo em instantes."
    : acao === "enviar" ? "Não foi possível guardar a ficha técnica agora. Tente de novo em instantes."
      : "Não foi possível apagar a ficha técnica agora. Tente de novo em instantes.";
}

async function falha(r: Response, acao: Acao): Promise<FalhaConhecimento> {
  const problema = (await r.json().catch(() => null)) as Problema | null;
  const codigo = typeof problema?.codigo === "string" ? problema.codigo : undefined;
  return { ok: false, mensagem: mensagemConhecimento(r.status, codigo, acao), codigo, status: r.status };
}

const ehTexto = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const ehInteiro = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

export function documentoValido(d: unknown): d is DocumentoConhecimento {
  const o = d as Partial<Record<keyof DocumentoConhecimento, unknown>> | null;
  return !!o && typeof o === "object" && ehTexto(o.id, 80) && ehTexto(o.titulo, 160) && ehTexto(o.nomeArquivo, 200)
    && ehInteiro(o.paginas) && ehInteiro(o.trechos) && ehInteiro(o.caracteres)
    && typeof o.criadoEm === "string" && typeof o.criadoPor === "string";
}

const FORMATO_INESPERADO: FalhaConhecimento = { ok: false, mensagem: "A resposta do servidor veio num formato inesperado. Tente de novo em instantes." };

/** GET /v1/conhecimento/documentos: os documentos da empresa, do mais novo ao mais antigo. */
export async function listarDocumentos(f: typeof fetch = (...a) => fetch(...a)): Promise<Resultado<ListaDocumentos>> {
  let r: Response;
  try {
    r = await f("/v1/conhecimento/documentos", { credentials: "same-origin", headers: { accept: "application/json" } });
  } catch { return SEM_CONEXAO; }
  if (!r.ok) return falha(r, "listar");
  const j = (await r.json().catch(() => null)) as Partial<ListaDocumentos> | null;
  if (!j || !Array.isArray(j.documentos) || !j.documentos.every(documentoValido)) return FORMATO_INESPERADO;
  return { ok: true, documentos: j.documentos, limite: Number.isInteger(j.limite) && (j.limite as number) > 0 ? (j.limite as number) : LIMITE_DOCUMENTOS };
}

/** POST /v1/conhecimento/documentos: guarda o texto extraído (201 com o documento). */
export async function enviarDocumento(ficha: FichaExtraida, f: typeof fetch = (...a) => fetch(...a)): Promise<Resultado<{ documento: DocumentoConhecimento }>> {
  let r: Response;
  try {
    r = await f("/v1/conhecimento/documentos", {
      method: "POST", credentials: "same-origin",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ titulo: ficha.titulo, nomeArquivo: ficha.nomeArquivo, paginas: ficha.paginas }),
    });
  } catch { return SEM_CONEXAO; }
  if (!r.ok) return falha(r, "enviar");
  const d = (await r.json().catch(() => null)) as unknown;
  return documentoValido(d) ? { ok: true, documento: d } : FORMATO_INESPERADO;
}

/** DELETE /v1/conhecimento/documentos/{id}: apaga o documento e os trechos de verdade (sem lixeira). */
export async function removerDocumento(id: string, f: typeof fetch = (...a) => fetch(...a)): Promise<Resultado<object>> {
  let r: Response;
  try {
    r = await f(`/v1/conhecimento/documentos/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "same-origin", headers: { accept: "application/json" } });
  } catch { return SEM_CONEXAO; }
  if (!r.ok) return falha(r, "remover");
  return { ok: true };
}
