// Cliente da página pública da proposta (F3.2, ADR-0018): o cliente final abre o link sem login.
// Mesma origem pelo BFF; sem cookie de sessão (credentials: "omit") — o token do link é a única credencial.
import type { EmpresaNaProposta, VisaoCliente } from "@esquadro/core";
import { COR_HEX, formatarDocumento, soDigitos } from "./empresa";

export type { VisaoCliente, EmpresaNaProposta };
export type Decisao = "aprovar" | "ajuste";
export type StatusDecidido = "aprovado" | "ajuste_pedido";

/** Formato do token do link (base64url de 32 bytes). */
export const TOKEN_PROPOSTA = /^[A-Za-z0-9_-]{43}$/;
/** Caminho da página pública: /p/o/<token>. */
export const ROTA_PROPOSTA = /^\/p\/o\/([A-Za-z0-9_-]{43})$/;

/** Token da URL, se o caminho for o da página pública da proposta. */
export function tokenDaRota(caminho: string): string | null {
  return ROTA_PROPOSTA.exec(caminho)?.[1] ?? null;
}

/** Cor de destaque da empresa: só #RRGGBB entra na página (vira uma custom property, nunca texto de estilo solto). */
export const corDestaque = (e: Pick<EmpresaNaProposta, "cor"> | null | undefined): string | null =>
  typeof e?.cor === "string" && COR_HEX.test(e.cor) ? e.cor : null;

/** Documento (CPF/CNPJ) com máscara; null se não houver o que mostrar. */
export function documentoNaProposta(e: Pick<EmpresaNaProposta, "documento"> | null | undefined): string | null {
  const d = typeof e?.documento === "string" ? soDigitos(e.documento) : "";
  return d.length === 11 || d.length === 14 ? formatarDocumento(d) : null;
}

/** Links de contato da proposta. O texto vem da marcenaria (dado não confiável): só dígitos e só um e-mail simples viram link. */
export function linkTelefone(texto: string | null | undefined): string | null {
  const t = typeof texto === "string" ? texto.trim() : "";
  const d = soDigitos(t);
  if (!/^[+\d\s().-]+$/.test(t) || d.length < 8 || d.length > 15) return null;
  return `tel:${t.startsWith("+") ? "+" : ""}${d}`;
}
export function linkEmail(texto: string | null | undefined): string | null {
  const t = typeof texto === "string" ? texto.trim() : "";
  return /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(t) ? `mailto:${t}` : null;
}

/** Imagem da logo na página pública (mesma origem; o token do link é a credencial). */
export const urlLogoProposta = (token: string) => `/v1/publico/propostas/${token}/logo`;

export type MotivoErroProposta = "nao-encontrada" | "ja-decidida" | "indisponivel" | "sem-rede" | "servidor";

export const MENSAGENS: Record<MotivoErroProposta, string> = {
  "nao-encontrada": "Proposta não encontrada. Confira o link recebido.",
  "ja-decidida": "Esta proposta já recebeu uma resposta.",
  indisponivel: "Esta proposta não está mais disponível para resposta.",
  "sem-rede": "Não foi possível conectar. Verifique sua internet e tente novamente.",
  servidor: "Algo deu errado do nosso lado. Tente novamente em alguns minutos.",
};

/** Erro com mensagem pronta para mostrar ao cliente, em português. */
export class ErroProposta extends Error {
  constructor(readonly motivo: MotivoErroProposta, mensagem: string = MENSAGENS[motivo], readonly status = 0) {
    super(mensagem);
    this.name = "ErroProposta";
  }
}

export interface ApiPropostaPublica {
  obter(token: string): Promise<VisaoCliente>;
  decidir(token: string, decisao: Decisao, extras?: { nome?: string; comentario?: string }): Promise<StatusDecidido>;
}

const LIMITE_NOME = 80;
const LIMITE_COMENTARIO = 1000;

export function criarApiPropostaPublica(f: typeof fetch = (...a) => fetch(...a)): ApiPropostaPublica {
  async function chamar<T>(metodo: "GET" | "POST", caminho: string, corpo?: unknown): Promise<T> {
    let r: Response;
    try {
      r = await f(caminho, {
        method: metodo,
        credentials: "omit",
        headers: { accept: "application/json", ...(corpo !== undefined ? { "content-type": "application/json" } : {}) },
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      });
    } catch {
      throw new ErroProposta("sem-rede");
    }
    if (r.ok) {
      try { return (await r.json()) as T; } catch { throw new ErroProposta("servidor", undefined, r.status); }
    }
    const j = await r.json().then((x: { codigo?: unknown; title?: unknown }) => x ?? {}, () => ({} as { codigo?: unknown; title?: unknown }));
    const titulo = typeof j.title === "string" && j.title.trim() ? j.title.trim() : undefined;
    if (r.status === 404) throw new ErroProposta("nao-encontrada", undefined, 404);
    if (r.status === 409) {
      const motivo = j.codigo === "PROPOSTA_JA_DECIDIDA" ? "ja-decidida" : "indisponivel";
      throw new ErroProposta(motivo, titulo ?? MENSAGENS[motivo], 409);
    }
    if (r.status === 429 || r.status >= 500) throw new ErroProposta("sem-rede", r.status === 429 ? "Muitas tentativas seguidas. Aguarde um instante e tente novamente." : MENSAGENS.servidor, r.status);
    throw new ErroProposta("servidor", undefined, r.status);
  }

  const caminho = (token: string) => {
    // Token fora do formato nem sai do navegador: a resposta seria 404 de qualquer jeito.
    if (!TOKEN_PROPOSTA.test(token)) throw new ErroProposta("nao-encontrada", undefined, 404);
    return `/v1/publico/propostas/${token}`;
  };

  return {
    obter: async (token) => chamar<VisaoCliente>("GET", caminho(token)),
    decidir: async (token, decisao, extras = {}) => {
      const corpo: { decisao: Decisao; nome?: string; comentario?: string } = { decisao };
      const nome = extras.nome?.trim().slice(0, LIMITE_NOME);
      const comentario = extras.comentario?.trim().slice(0, LIMITE_COMENTARIO);
      if (nome) corpo.nome = nome;
      if (comentario) corpo.comentario = comentario;
      const r = await chamar<{ status: StatusDecidido }>("POST", `${caminho(token)}/decisao`, corpo);
      return r.status;
    },
  };
}
