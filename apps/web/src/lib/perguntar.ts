// Perguntar com fontes (F5.3, SPEC-006 R20; Z40): cliente do SSE de `POST /v1/ia/perguntar`, validação da resposta e a divisão do
// texto em pedaços e marcadores `[n]`. O texto do modelo é sempre tratado como TEXTO: o painel o escreve com {texto}, nunca como HTML.
import { CUSTO_IA_DECIMOS } from "@esquadro/core";
import { postarSse, type FalhaIa } from "./ia";

export const PERGUNTA_MIN = 3;
export const PERGUNTA_MAX = 1000;
/** Consultas de cada pergunta (SPEC-006 R6 v1.8: toda ação de IA vale 1). */
export const CUSTO_PERGUNTA = CUSTO_IA_DECIMOS.pergunta / 10;
export const NAO_ENCONTREI = "Não encontrei isso nas fontes.";
const MAX_CITACOES = 12;

export type TipoFonte = "ficha-tecnica" | "boas-praticas" | "catalogo";
export const ROTULO_TIPO_FONTE: Record<TipoFonte, string> = { "ficha-tecnica": "Ficha técnica", "boas-praticas": "Boas práticas", catalogo: "Catálogo" };

/** Igual ao schema `FonteCitada` do contrato 1.23.0. */
export interface FonteCitada { n: number; tipo: TipoFonte; titulo: string; documentoId?: string; pagina?: number; ref?: string; trecho: string }
/** Igual ao schema `RespostaIa` do contrato 1.23.0. */
export interface RespostaIa { execucaoId: string | null; texto: string; encontrou: boolean; citacoes: FonteCitada[]; modelo?: string }

export type EtapaPergunta = "buscando" | "respondendo";
export interface ProgressoPergunta { etapa: EtapaPergunta; tentativa: number }
export const ROTULO_ETAPA_PERGUNTA: Record<EtapaPergunta, string> = { buscando: "Buscando nas fontes", respondendo: "Respondendo" };

export type ResultadoPerguntar = { ok: true; resposta: RespostaIa } | FalhaIa;

const PERGUNTA_CANCELADA: FalhaIa = { ok: false, cancelado: true, mensagem: "Pergunta cancelada." };
const RESPOSTA_INVALIDA: FalhaIa = { ok: false, codigo: "IA_RESPOSTA_INVALIDA", mensagem: "A resposta do assistente veio num formato inesperado e não foi mostrada. Tente de novo em instantes." };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIPOS: readonly unknown[] = ["ficha-tecnica", "boas-praticas", "catalogo"];
const inteiroPositivo = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1;

/** Uma citação como o contrato define; o que não bate é recusado (o painel nunca mostra resposta fora do formato). */
export function fonteValida(c: unknown): c is FonteCitada {
  const o = c as Partial<Record<keyof FonteCitada, unknown>> | null;
  return !!o && typeof o === "object"
    && inteiroPositivo(o.n)
    && TIPOS.includes(o.tipo)
    && typeof o.titulo === "string" && o.titulo.length <= 200
    && typeof o.trecho === "string" && o.trecho.length <= 600
    && (o.documentoId === undefined || (typeof o.documentoId === "string" && UUID.test(o.documentoId)))
    && (o.pagina === undefined || inteiroPositivo(o.pagina))
    && (o.ref === undefined || typeof o.ref === "string");
}

/** `RespostaIa` recebida: `encontrou: false` ⇔ sem citações (Z40) e os números das citações são únicos. */
export function respostaValida(r: unknown): r is RespostaIa {
  const o = r as Partial<Record<keyof RespostaIa, unknown>> | null;
  if (!o || typeof o !== "object") return false;
  if (!(o.execucaoId === null || (typeof o.execucaoId === "string" && UUID.test(o.execucaoId)))) return false;
  if (typeof o.texto !== "string" || o.texto.length === 0 || o.texto.length > 4000) return false;
  if (typeof o.encontrou !== "boolean" || !Array.isArray(o.citacoes) || o.citacoes.length > MAX_CITACOES) return false;
  if (!o.citacoes.every(fonteValida)) return false;
  if (new Set((o.citacoes as FonteCitada[]).map((c) => c.n)).size !== o.citacoes.length) return false;
  if (o.encontrou === (o.citacoes.length === 0)) return false;
  return o.modelo === undefined || typeof o.modelo === "string";
}

export interface OpcoesPerguntar {
  onProgresso?: (p: ProgressoPergunta) => void;
  signal?: AbortSignal;
  /** Renovação das consultas (de `/v1/ia/estado`), para a mensagem do 429. */
  renovaEm?: string | null;
  f?: typeof fetch;
}

/**
 * POST /v1/ia/perguntar e leitura do fluxo SSE. Resolve com a resposta (validada) ou com uma falha já em pt-BR; cancelar (signal)
 * resolve com `cancelado: true`.
 */
export async function perguntar(pergunta: string, op: OpcoesPerguntar = {}): Promise<ResultadoPerguntar> {
  const r = await postarSse<RespostaIa>({
    url: "/v1/ia/perguntar", acao: "perguntar", evento: "resposta", validar: respostaValida, etapas: ROTULO_ETAPA_PERGUNTA,
    textos: { invalido: RESPOSTA_INVALIDA, cancelado: PERGUNTA_CANCELADA, terminouAntes: "A conexão com o assistente terminou antes da resposta. Tente de novo." },
  }, { pergunta: pergunta.trim() }, { ...op, onProgresso: op.onProgresso as (p: { etapa: string; tentativa: number }) => void });
  return r.ok ? { ok: true, resposta: r.valor } : r;
}

// ---------- marcadores [n] ----------

export type Segmento = { tipo: "texto"; texto: string } | { tipo: "marcador"; n: number; texto: string };

/**
 * Divide o texto da resposta em pedaços de texto puro e marcadores `[n]` que têm uma citação com esse número (viram chips).
 * Um `[n]` sem citação fica como texto comum. Não interpreta HTML: o resultado só é escrito como texto.
 */
export function dividirMarcadores(texto: string, citacoes: readonly Pick<FonteCitada, "n">[]): Segmento[] {
  const conhecidos = new Set(citacoes.map((c) => c.n));
  const out: Segmento[] = [];
  let ultimo = 0;
  const acrescentarTexto = (t: string) => {
    if (!t) return;
    const anterior = out[out.length - 1];
    if (anterior?.tipo === "texto") anterior.texto += t; else out.push({ tipo: "texto", texto: t });
  };
  for (const m of texto.matchAll(/\[(\d{1,3})\]/g)) {
    const n = Number(m[1]);
    acrescentarTexto(texto.slice(ultimo, m.index));
    if (conhecidos.has(n)) out.push({ tipo: "marcador", n, texto: m[0] }); else acrescentarTexto(m[0]);
    ultimo = m.index + m[0].length;
  }
  acrescentarTexto(texto.slice(ultimo));
  return out;
}

/** "pág. 3" (ficha técnica), "ref. X" (catálogo) ou nada (boas práticas). */
export function localDaFonte(f: FonteCitada): string | null {
  if (f.tipo === "ficha-tecnica" && f.pagina) return `pág. ${f.pagina}`;
  if (f.tipo === "catalogo" && f.ref) return `ref. ${f.ref}`;
  return null;
}

/** Fontes na ordem do número, sem alterar a lista recebida. */
export const fontesOrdenadas = (citacoes: readonly FonteCitada[]): FonteCitada[] => [...citacoes].sort((a, b) => a.n - b.n);
