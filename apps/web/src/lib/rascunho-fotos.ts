// Rascunho por fotos e vídeo (F5.7, SPEC-006 R27; ADR-0028; Z44): cliente do SSE de `POST /v1/ia/rascunho-fotos` e validação
// defensiva da resposta. O rascunho NUNCA altera o projeto sozinho: quem aplica é o clique do usuário (R4), e aplicar grava
// `room.medidasEstimadas = true`. As imagens vão no corpo só desta chamada (já preparadas em `imagens-ambiente.ts`, sem EXIF);
// o nome dos arquivos nunca é enviado. Textos da IA são sempre TEXTO na tela.
import { CUSTO_IA_DECIMOS, TIPOS_MODULO } from "@esquadro/core";
import { MAX_MODULOS, postarSse, type FalhaIa, type ModuloProposto, type PropostaLayout } from "./ia";
import { BASE64_MAX, LEGENDA_MAX, MAX_IMAGENS, type ImagemPreparada } from "./imagens-ambiente";

/** Créditos de cada rascunho (R6, tipo `rascunho`, provisório): a tabela do core está em décimos de crédito. */
export const CUSTO_RASCUNHO = CUSTO_IA_DECIMOS.rascunho / 10;
export const DESCRICAO_RASCUNHO_MAX = 2000;
export const REFERENCIA_MM_MIN = 300;
export const REFERENCIA_MM_MAX = 20000;
export const REFERENCIA_DESCRICAO_MAX = 120;
/** Corpo inteiro até 4,5 MB (abaixo do `client_max_body_size` de 5 MB do nginx). */
export const CORPO_MAX = 4_500_000;
export const AVISO_LGPD = "As fotos são enviadas ao provedor de IA só para esta análise e não ficam guardadas. Não fotografe pessoas nem documentos.";

export type TipoReferencia = "largura-parede" | "pe-direito" | "altura-porta" | "outro";
export const ROTULO_REFERENCIA: Record<TipoReferencia, string> = {
  "largura-parede": "Largura de uma parede",
  "pe-direito": "Pé-direito",
  "altura-porta": "Altura da porta",
  outro: "Outra medida",
};
export interface MedidaReferencia { tipo: TipoReferencia; mm: number; descricao?: string }
export interface ImagemAmbiente { tipo: "image/jpeg" | "image/png" | "image/webp"; dados: string; legenda?: string }

export type Parede = "fundo" | "esquerda" | "direita" | "frente";
export const ROTULO_PAREDE: Record<Parede, string> = { fundo: "fundo", esquerda: "esquerda", direita: "direita", frente: "frente" };
export type TipoAbertura = "porta" | "janela" | "passagem";
export const ROTULO_ABERTURA: Record<TipoAbertura, string> = { porta: "Porta", janela: "Janela", passagem: "Passagem" };
export type TipoPonto = "agua" | "esgoto" | "eletrica" | "gas";
export const ROTULO_PONTO: Record<TipoPonto, string> = { agua: "Água", esgoto: "Esgoto", eletrica: "Elétrica", gas: "Gás" };
export interface AberturaEstimada { tipo: TipoAbertura; parede: Parede; x: number; largura: number; altura: number; peitoril?: number }
export interface PontoEstimado { tipo: TipoPonto; parede: Parede; x: number; altura: number }
export type Confianca = "alta" | "media" | "baixa";
export const ROTULO_CONFIANCA: Record<Confianca, string> = { alta: "alta", media: "média", baixa: "baixa" };

/** Igual ao schema `RascunhoFotos` do contrato 1.26.0. */
export interface RascunhoFotos {
  execucaoId: string;
  ambiente: PropostaLayout["ambiente"];
  modulos: ModuloProposto[];
  aberturas: AberturaEstimada[];
  pontos: PontoEstimado[];
  confianca: Confianca;
  observacoes: string;
  avisos: string[];
  validacao: PropostaLayout["validacao"];
  modelo: string;
}

export type EtapaRascunho = "analisando" | "gerando" | "validando";
export interface ProgressoRascunho { etapa: EtapaRascunho; tentativa: number }
export const ROTULO_ETAPA_RASCUNHO: Record<EtapaRascunho, string> = {
  analisando: "Analisando as imagens",
  gerando: "Gerando o rascunho",
  validando: "Validando com o motor de engenharia",
};

export type ResultadoRascunho = { ok: true; rascunho: RascunhoFotos } | FalhaIa;

const RASCUNHO_CANCELADO: FalhaIa = { ok: false, cancelado: true, mensagem: "Rascunho cancelado. Nada foi alterado no projeto." };
const RASCUNHO_INVALIDO: FalhaIa = {
  ok: false, codigo: "IA_PROPOSTA_INVALIDA",
  mensagem: "O rascunho do assistente veio num formato inesperado e não foi mostrado. Nada foi alterado no projeto; tente de novo em instantes.",
};

// ---------- validação ----------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const inteiro = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const texto = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const um = <T extends string>(v: unknown, valores: Record<T, unknown>): v is T => typeof v === "string" && Object.prototype.hasOwnProperty.call(valores, v);

/** Comprimento da parede olhando para ela: fundo e frente correm na largura (`w`), esquerda e direita na profundidade (`d`). */
export const comprimentoParede = (p: Parede, amb: { w: number; d: number }) => (p === "fundo" || p === "frente" ? amb.w : amb.d);

const aberturaBemFormada = (a: unknown): a is AberturaEstimada => {
  const o = a as Partial<Record<keyof AberturaEstimada, unknown>> | null;
  return !!o && typeof o === "object" && um(o.tipo, ROTULO_ABERTURA) && um(o.parede, ROTULO_PAREDE)
    && inteiro(o.x, 0) && inteiro(o.largura, 100) && inteiro(o.altura, 100) && (o.peitoril === undefined || inteiro(o.peitoril, 0));
};
const pontoBemFormado = (p: unknown): p is PontoEstimado => {
  const o = p as Partial<Record<keyof PontoEstimado, unknown>> | null;
  return !!o && typeof o === "object" && um(o.tipo, ROTULO_PONTO) && um(o.parede, ROTULO_PAREDE) && inteiro(o.x, 0) && inteiro(o.altura, 0);
};
/** Dentro da parede citada (a mesma regra do servidor; aqui é só defesa em profundidade). */
export const aberturaCabe = (a: AberturaEstimada, amb: { w: number; d: number; h: number }) =>
  a.x + a.largura <= comprimentoParede(a.parede, amb) && (a.peitoril ?? 0) + a.altura <= amb.h;
export const pontoCabe = (p: PontoEstimado, amb: { w: number; d: number; h: number }) => p.x <= comprimentoParede(p.parede, amb) && p.altura <= amb.h;

const moduloBemFormado = (m: unknown): m is ModuloProposto => {
  const o = m as Partial<ModuloProposto> | null;
  return !!o && typeof o === "object" && typeof o.type === "string" && o.type in TIPOS_MODULO
    && [o.x, o.z, o.w, o.h, o.d].every(Number.isFinite) && typeof o.nome === "string";
};

/**
 * `rascunho` recebido. Além do formato, confere a Z44 do lado do editor: o ambiente estimado vem SEMPRE com
 * `medidasEstimadas: true`; sem isso a resposta é recusada como saída inválida (nada é mostrado nem aplicado).
 */
export function rascunhoValido(r: unknown): r is RascunhoFotos {
  const o = r as Partial<Record<keyof RascunhoFotos, unknown>> | null;
  if (!o || typeof o !== "object") return false;
  if (typeof o.execucaoId !== "string" || !UUID.test(o.execucaoId) || typeof o.modelo !== "string") return false;
  const a = o.ambiente as Partial<PropostaLayout["ambiente"]> | null | undefined;
  if (!a || typeof a !== "object" || !inteiro(a.w, 800, 20000) || !inteiro(a.d, 800, 20000) || !inteiro(a.h, 2000, 6000)) return false;
  if (a.medidasEstimadas !== true) return false;
  if (!Array.isArray(o.modulos) || o.modulos.length < 1 || o.modulos.length > MAX_MODULOS || !o.modulos.every(moduloBemFormado)) return false;
  if (!Array.isArray(o.aberturas) || o.aberturas.length > 20 || !o.aberturas.every(aberturaBemFormada)) return false;
  if (!Array.isArray(o.pontos) || o.pontos.length > 30 || !o.pontos.every(pontoBemFormado)) return false;
  if (!um(o.confianca, ROTULO_CONFIANCA) || !texto(o.observacoes, 2000)) return false;
  if (!Array.isArray(o.avisos) || o.avisos.length > 20 || !o.avisos.every((x) => texto(x, 300))) return false;
  const v = o.validacao as Partial<PropostaLayout["validacao"]> | null | undefined;
  return !!v && typeof v === "object" && typeof v.valido === "boolean" && Array.isArray(v.violacoes) && !!v.resumo && typeof v.resumo === "object";
}

/** Tira aberturas e pontos fora da parede citada (o servidor já descarta; isto só garante a tela). */
export function semForaDaParede(r: RascunhoFotos): { rascunho: RascunhoFotos; descartados: number } {
  const aberturas = r.aberturas.filter((x) => aberturaCabe(x, r.ambiente));
  const pontos = r.pontos.filter((x) => pontoCabe(x, r.ambiente));
  return { rascunho: { ...r, aberturas, pontos }, descartados: r.aberturas.length - aberturas.length + r.pontos.length - pontos.length };
}

// ---------- entrada ----------

export interface EntradaRascunho { imagens: readonly Pick<ImagemPreparada, "tipo" | "dados" | "legenda">[]; referencia?: MedidaReferencia | null; descricao?: string }

export const referenciaValida = (r: MedidaReferencia) =>
  um(r.tipo, ROTULO_REFERENCIA) && inteiro(r.mm, REFERENCIA_MM_MIN, REFERENCIA_MM_MAX) && (r.descricao === undefined || texto(r.descricao, REFERENCIA_DESCRICAO_MAX));

/** Corpo do POST: só tipo, dados e legenda de cada imagem (nada de nome de arquivo); campos vazios ficam de fora. */
export function corpoRascunho(e: EntradaRascunho) {
  const descricao = (e.descricao ?? "").trim().slice(0, DESCRICAO_RASCUNHO_MAX);
  const ref = e.referencia;
  const refDescricao = ref?.descricao?.trim().slice(0, REFERENCIA_DESCRICAO_MAX);
  return {
    imagens: e.imagens.map((i): ImagemAmbiente => {
      const legenda = (i.legenda ?? "").trim().slice(0, LEGENDA_MAX);
      return { tipo: i.tipo, dados: i.dados, ...(legenda ? { legenda } : {}) };
    }),
    ...(ref ? { referencia: { tipo: ref.tipo, mm: ref.mm, ...(refDescricao ? { descricao: refDescricao } : {}) } } : {}),
    ...(descricao ? { descricao } : {}),
  };
}

/** Motivo para não enviar (em pt-BR), ou null se a entrada está dentro do contrato. */
export function problemaDaEntrada(e: EntradaRascunho): string | null {
  if (!e.imagens.length) return "Escolha pelo menos uma foto ou um vídeo do ambiente.";
  if (e.imagens.length > MAX_IMAGENS) return `Use no máximo ${MAX_IMAGENS} imagens.`;
  if (e.imagens.some((i) => i.dados.length > BASE64_MAX)) return "Uma das imagens ficou grande demais para o envio. Remova e escolha de novo.";
  if (e.referencia && !referenciaValida(e.referencia)) return `A medida de referência precisa ficar entre ${REFERENCIA_MM_MIN.toLocaleString("pt-BR")} e ${REFERENCIA_MM_MAX.toLocaleString("pt-BR")} mm.`;
  if (JSON.stringify(corpoRascunho(e)).length > CORPO_MAX) return "As imagens passaram do limite de envio (4,5 MB no total). Use menos fotos.";
  return null;
}

export interface OpcoesRascunho {
  onProgresso?: (p: ProgressoRascunho) => void;
  signal?: AbortSignal;
  /** Renovação dos créditos (de `/v1/ia/estado`), para a mensagem do 429. */
  renovaEm?: string | null;
  f?: typeof fetch;
}

/**
 * POST /v1/ia/rascunho-fotos e leitura do fluxo SSE. Resolve com o rascunho (validado, sem aberturas/pontos fora da parede)
 * ou com uma falha já em pt-BR (413, 422, 403, 429, 503…); cancelar (signal) resolve com `cancelado: true`. Nunca altera o projeto.
 */
export async function gerarRascunho(e: EntradaRascunho, op: OpcoesRascunho = {}): Promise<ResultadoRascunho> {
  const problema = problemaDaEntrada(e);
  if (problema) return { ok: false, mensagem: problema };
  const r = await postarSse<RascunhoFotos>({
    url: "/v1/ia/rascunho-fotos", acao: "rascunho", evento: "rascunho", validar: rascunhoValido, etapas: ROTULO_ETAPA_RASCUNHO,
    textos: { invalido: RASCUNHO_INVALIDO, cancelado: RASCUNHO_CANCELADO, terminouAntes: "A conexão com o assistente terminou antes do rascunho. Tente de novo." },
  }, corpoRascunho(e), { ...op, onProgresso: op.onProgresso as (p: { etapa: string; tentativa: number }) => void });
  return r.ok ? { ok: true, rascunho: semForaDaParede(r.valor).rascunho } : r;
}
