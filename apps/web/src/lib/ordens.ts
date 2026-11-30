// Ordens de produção (F3.3, ADR-0019): fila para a oficina. Nasce da aprovação do orçamento; o status anda a_fazer → … → entregue.

export type StatusOrdem = "a_fazer" | "em_producao" | "pronta" | "entregue" | "cancelada";
export const STATUS_ORDEM: readonly StatusOrdem[] = ["a_fazer", "em_producao", "pronta", "entregue", "cancelada"];

export interface ResumoOrdem {
  id: string; numero: number; codigo: string; status: StatusOrdem;
  projetoId: string; projeto: string; versao: number; projetoRev: number;
  criadaEm: string; atualizadaEm: string;
}
export interface EventoOrdem { de: StatusOrdem | null; para: StatusOrdem; em: string; autor: string }
export interface DetalheOrdem extends ResumoOrdem { eventos: EventoOrdem[] }

export type TipoArquivoOrdem = "csv" | "dxf" | "dxf-pecas" | "etiquetas" | "book" | "cortecloud";
export type Falha = { ok: false; mensagem: string };

export const ROTULO_STATUS: Record<StatusOrdem, string> = {
  a_fazer: "A fazer", em_producao: "Em produção", pronta: "Pronta", entregue: "Entregue", cancelada: "Cancelada",
};

/** Texto do botão que leva a ordem ao passo seguinte. */
export const ROTULO_AVANCO: Partial<Record<StatusOrdem, string>> = {
  em_producao: "Iniciar produção", pronta: "Marcar pronta", entregue: "Marcar entregue",
};

const TRANSICOES: Record<StatusOrdem, readonly StatusOrdem[]> = {
  a_fazer: ["em_producao", "cancelada"],
  em_producao: ["pronta", "cancelada"],
  pronta: ["entregue", "cancelada"],
  entregue: [],
  cancelada: [],
};

/** Status para os quais a ordem pode ir (cancelada vale para qualquer um, menos entregue). */
export const proximosStatus = (status: StatusOrdem): StatusOrdem[] => [...TRANSICOES[status]];

/** O passo seguinte da linha de produção (sem cancelar), ou null se a ordem já está encerrada. */
export const proximoAvanco = (status: StatusOrdem): StatusOrdem | null => TRANSICOES[status].find((s) => s !== "cancelada") ?? null;

export const encerrada = (status: StatusOrdem) => TRANSICOES[status].length === 0;

type Papeis = readonly string[] | undefined | null;
/** Ver a fila: dono, projetista e produção. */
export const podeVerOrdens = (papeis: Papeis) => !!papeis?.some((p) => p === "dono" || p === "projetista" || p === "producao");
/** Mudar o status: só dono e produção. */
export const podeMudarStatus = (papeis: Papeis) => !!papeis?.some((p) => p === "dono" || p === "producao");

/** Arquivos da ordem: o producao-svc gera a partir da versão aprovada (ordemId no lugar de projetoId + rev). */
export function urlArquivo(tipo: TipoArquivoOrdem, ordemId: string, o: { formato?: "a4" | "termica" } = {}) {
  const q = new URLSearchParams({ ordemId });
  if (tipo === "etiquetas" && o.formato) q.set("formato", o.formato);
  return `/v1/exportacoes/${tipo}?${q}`;
}

/** Conta quantas ordens há em cada status. */
export function contarPorStatus(itens: readonly ResumoOrdem[]): Record<StatusOrdem, number> {
  const c: Record<StatusOrdem, number> = { a_fazer: 0, em_producao: 0, pronta: 0, entregue: 0, cancelada: 0 };
  for (const o of itens) c[o.status]++;
  return c;
}

const nomeDoCabecalho = (cd: string | null, padrao: string) => /filename="([^"]+)"/.exec(cd ?? "")?.[1] ?? padrao;
const SEM_CONEXAO: Falha = { ok: false, mensagem: "Sem conexão com o servidor agora." };

interface Problema { codigo?: string; title?: string; detail?: string }

/** Mensagem legível a partir de uma resposta de erro (problem+json); 409 mostra o título e o detalhe do servidor. */
export async function erroHttp(r: Response): Promise<Falha> {
  const p = (await r.json().catch(() => ({}))) as Problema;
  if (r.status === 401) return { ok: false, mensagem: "Sua sessão expirou. Entre de novo para continuar." };
  if (r.status === 403) return { ok: false, mensagem: p.title ?? "Seu papel não permite esta ação nas ordens de produção." };
  if (r.status === 404) return { ok: false, mensagem: p.title ?? "Ordem de produção não encontrada." };
  if (r.status === 409 && p.codigo === "ORDEM_TRANSICAO_INVALIDA") {
    return { ok: false, mensagem: [p.title, p.detail].filter(Boolean).join(" ") || "Esta ordem não pode mudar para esse status." };
  }
  return { ok: false, mensagem: "Não foi possível concluir agora. Tente de novo." };
}

export function criarOrdens(f: typeof fetch = (...a) => fetch(...a)) {
  const chamar = (url: string, init: RequestInit = {}) =>
    f(url, { credentials: "same-origin", headers: { accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) }, ...init });

  return {
    async listar(status?: StatusOrdem): Promise<{ ok: true; itens: ResumoOrdem[] } | Falha> {
      const q = status ? `?${new URLSearchParams({ status })}` : "";
      let r: Response;
      try { r = await chamar(`/v1/ordens${q}`); } catch { return SEM_CONEXAO; }
      return r.status === 200 ? { ok: true, itens: ((await r.json()) as { itens: ResumoOrdem[] }).itens } : erroHttp(r);
    },

    async obter(id: string): Promise<{ ok: true; ordem: DetalheOrdem } | Falha> {
      let r: Response;
      try { r = await chamar(`/v1/ordens/${encodeURIComponent(id)}`); } catch { return SEM_CONEXAO; }
      return r.status === 200 ? { ok: true, ordem: (await r.json()) as DetalheOrdem } : erroHttp(r);
    },

    async mudarStatus(id: string, status: StatusOrdem): Promise<{ ok: true; ordem: ResumoOrdem } | Falha> {
      let r: Response;
      try { r = await chamar(`/v1/ordens/${encodeURIComponent(id)}/status`, { method: "POST", body: JSON.stringify({ status }) }); } catch { return SEM_CONEXAO; }
      return r.status === 200 ? { ok: true, ordem: (await r.json()) as ResumoOrdem } : erroHttp(r);
    },

    urlArquivo,

    /** CSV, DXF, DXF por peça (ZIP) e CorteCloud (TXT): baixa o conteúdo (o nome vem do cabeçalho do servidor). */
    async baixar(tipo: "csv" | "dxf" | "dxf-pecas" | "cortecloud", ordem: Pick<ResumoOrdem, "id" | "codigo">): Promise<{ ok: true; nome: string; blob: Blob } | Falha> {
      let r: Response;
      try { r = await f(urlArquivo(tipo, ordem.id), { credentials: "same-origin" }); } catch { return SEM_CONEXAO; }
      if (!r.ok) {
        const e = await erroHttp(r);
        return r.status === 404 ? e : { ok: false, mensagem: r.status === 401 || r.status === 403 ? e.mensagem : "Não foi possível gerar o arquivo agora. Tente de novo." };
      }
      const padrao = tipo === "dxf-pecas" ? `${ordem.codigo}-pecas.zip` : tipo === "cortecloud" ? `${ordem.codigo}-cortecloud.txt` : `${ordem.codigo}.${tipo}`;
      return { ok: true, nome: nomeDoCabecalho(r.headers.get("content-disposition"), padrao), blob: await r.blob() };
    },
  };
}

export type Ordens = ReturnType<typeof criarOrdens>;
