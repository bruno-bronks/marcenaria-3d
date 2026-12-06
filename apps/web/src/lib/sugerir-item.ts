// Sugerir item de catálogo pela IA (F5.6, SPEC-006 R26; ADR-0027; Z43): cliente do SSE de `POST /v1/ia/sugerir-item`, validação da
// sugestão e a lógica pura do formulário de conferência. NADA é gravado aqui: a gravação é o `PUT /v1/catalogo/itens/{ref}`
// (catalogo-nuvem.ts), chamado só pelo clique do usuário em "Gravar no catálogo" (R4/R26). Textos da IA são sempre TEXTO.
import { CUSTO_IA_DECIMOS, TIPOS_ITEM, corHex, paraNumero, type ItemCatalogo, type TipoItem } from "@esquadro/core";
import { postarSse, type FalhaIa } from "./ia";
import { fonteValida, type FonteCitada } from "./perguntar";

export const REF_MIN = 2;
export const REF_MAX = 40;   // padrão Ref do contrato ∩ limite do catálogo da empresa (core: 40)
export const DESCRICAO_ITEM_MAX = 300;
/** Consultas de cada sugestão (R6 v1.8, tipo `sugestao`): a tabela do core está em décimos de consulta. */
export const CUSTO_SUGESTAO = CUSTO_IA_DECIMOS.sugestao / 10;
/** Padrão `Ref` do contrato. */
export const REF_PADRAO = /^[A-Z0-9][A-Z0-9._-]{1,39}$/;
export const ESPESSURA_MIN = 3;
export const ESPESSURA_MAX = 60;
export const PRECO_MAXIMO = 1_000_000;
export const COR_PADRAO = "#B9BDB8";

export type CampoIa = "fab" | "nome" | "tipo" | "cor" | "tex" | "espessuras" | "precos" | "preco" | "fita";
const CAMPOS_IA: readonly unknown[] = ["fab", "nome", "tipo", "cor", "tex", "espessuras", "precos", "preco", "fita"];
export type Confianca = "alta" | "media" | "baixa";
export const ROTULO_CONFIANCA: Record<Confianca, string> = { alta: "alta", media: "média", baixa: "baixa" };

/** Igual ao schema `ItemSugerido` do contrato 1.25.0 (preços em centavos; podem faltar). */
export interface ItemSugerido {
  ref: string; fab: string; nome: string; tipo: TipoItem; cor: string; tex: "liso" | "madeira";
  espessuras?: number[]; precos?: Record<string, number>; preco?: number; fita?: number;
  /** Campo de preço (`preco`, `fita`, `precos.18`…) → número `n` da citação. */
  fontesDosPrecos?: Record<string, number>;
  source: "ia-nao-verificado";
}
/** Igual ao schema `SugestaoItem` do contrato 1.25.0. */
export interface SugestaoItem {
  execucaoId: string; identificado: boolean; item?: ItemSugerido; camposDaIa: CampoIa[]; precosDescartados: number;
  confianca: Confianca; justificativa: string; citacoes: FonteCitada[]; modelo?: string;
}

export type EtapaSugestao = "buscando" | "sugerindo";
export interface ProgressoSugestao { etapa: EtapaSugestao; tentativa: number }
export const ROTULO_ETAPA_SUGESTAO: Record<EtapaSugestao, string> = { buscando: "Procurando nas suas fontes", sugerindo: "Montando a sugestão" };

export type ResultadoSugerir = { ok: true; sugestao: SugestaoItem } | FalhaIa;

const SUGESTAO_CANCELADA: FalhaIa = { ok: false, cancelado: true, mensagem: "Sugestão cancelada. Nada foi gravado no catálogo." };
const SUGESTAO_INVALIDA: FalhaIa = { ok: false, codigo: "IA_SUGESTAO_INVALIDA", mensagem: "A sugestão do assistente veio num formato inesperado e não foi mostrada. Tente de novo em instantes." };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIPOS = Object.keys(TIPOS_ITEM) as TipoItem[];
const centavos = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const texto = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** Referência como o servidor a normaliza: sem espaços nas pontas e em maiúsculas. */
export const normalizarRef = (s: string) => s.trim().toUpperCase();
export const refValida = (s: string) => REF_PADRAO.test(normalizarRef(s));

/**
 * `ItemSugerido` recebido para a referência pedida. Além do formato, confere a Z43 do lado do editor (defesa em profundidade):
 * todo preço precisa apontar, em `fontesDosPrecos`, para uma citação entregue nesta sugestão.
 */
export function itemSugeridoValido(i: unknown, ref: string, numeros: ReadonlySet<number>): i is ItemSugerido {
  const o = i as Partial<Record<keyof ItemSugerido, unknown>> | null;
  if (!o || typeof o !== "object") return false;
  if (o.ref !== normalizarRef(ref) || o.source !== "ia-nao-verificado") return false;
  if (!texto(o.fab, 60) || !texto(o.nome, 120) || !TIPOS.includes(o.tipo as TipoItem)) return false;
  if (typeof o.cor !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(o.cor) || (o.tex !== "liso" && o.tex !== "madeira")) return false;
  if (o.espessuras !== undefined && !(Array.isArray(o.espessuras) && o.espessuras.length <= 8
    && o.espessuras.every((e) => Number.isInteger(e) && e >= ESPESSURA_MIN && e <= ESPESSURA_MAX))) return false;
  const fontes = o.fontesDosPrecos ?? {};
  if (typeof fontes !== "object" || fontes === null || Array.isArray(fontes)) return false;
  if (!Object.values(fontes).every((n) => Number.isInteger(n) && numeros.has(n as number))) return false;
  const comFonte = (campo: string) => campo in (fontes as Record<string, number>);
  if (o.precos !== undefined) {
    if (typeof o.precos !== "object" || o.precos === null || Array.isArray(o.precos)) return false;
    for (const [k, v] of Object.entries(o.precos)) if (!/^[0-9]{1,2}$/.test(k) || !centavos(v) || !comFonte(`precos.${k}`)) return false;
  }
  for (const campo of ["preco", "fita"] as const) if (o[campo] !== undefined && (!centavos(o[campo]) || !comFonte(campo))) return false;
  return true;
}

/** `SugestaoItem` recebida: `identificado` ⇔ tem item; citações no formato e com números únicos. */
export function sugestaoValida(s: unknown, ref: string): s is SugestaoItem {
  const o = s as Partial<Record<keyof SugestaoItem, unknown>> | null;
  if (!o || typeof o !== "object") return false;
  if (typeof o.execucaoId !== "string" || !UUID.test(o.execucaoId) || typeof o.identificado !== "boolean") return false;
  if (!Array.isArray(o.camposDaIa) || !o.camposDaIa.every((c) => CAMPOS_IA.includes(c))) return false;
  if (!Number.isInteger(o.precosDescartados) || (o.precosDescartados as number) < 0) return false;
  if (o.confianca !== "alta" && o.confianca !== "media" && o.confianca !== "baixa") return false;
  if (!texto(o.justificativa, 400)) return false;
  if (!Array.isArray(o.citacoes) || o.citacoes.length > 12 || !o.citacoes.every(fonteValida)) return false;
  const numeros = new Set((o.citacoes as FonteCitada[]).map((c) => c.n));
  if (numeros.size !== o.citacoes.length) return false;
  if (o.identificado ? !itemSugeridoValido(o.item, ref, numeros) : o.item !== undefined) return false;
  return o.modelo === undefined || typeof o.modelo === "string";
}

export interface OpcoesSugerir {
  onProgresso?: (p: ProgressoSugestao) => void;
  signal?: AbortSignal;
  /** Renovação das consultas (de `/v1/ia/estado`), para a mensagem do 429. */
  renovaEm?: string | null;
  f?: typeof fetch;
}

/**
 * POST /v1/ia/sugerir-item e leitura do fluxo SSE. Resolve com a sugestão (validada) ou com uma falha já em pt-BR
 * (409 CATALOGO_REF_EXISTENTE, 403, 429 IA_LIMITE_PLANO, 503…); cancelar (signal) resolve com `cancelado: true`.
 */
export async function sugerirItem(ref: string, descricao: string, op: OpcoesSugerir = {}): Promise<ResultadoSugerir> {
  const r0 = normalizarRef(ref);
  const d = descricao.trim();
  const r = await postarSse<SugestaoItem>({
    url: "/v1/ia/sugerir-item", acao: "sugerir", evento: "sugestao", validar: (j): j is SugestaoItem => sugestaoValida(j, r0), etapas: ROTULO_ETAPA_SUGESTAO,
    textos: { invalido: SUGESTAO_INVALIDA, cancelado: SUGESTAO_CANCELADA, terminouAntes: "A conexão com o assistente terminou antes da sugestão. Tente de novo." },
  }, { ref: r0, ...(d ? { descricao: d.slice(0, DESCRICAO_ITEM_MAX) } : {}) }, { ...op, onProgresso: op.onProgresso as (p: { etapa: string; tentativa: number }) => void });
  return r.ok ? { ok: true, sugestao: r.valor } : r;
}

// ---------- formulário de conferência ----------

/** Valor em reais como o usuário vê/digita ("38,90"). */
export const reaisDeCentavos = (c: number | undefined): string =>
  c == null ? "" : (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

/** "38,90", "1.234,56", "R$ 38.90" → reais (2 casas); vazio, zero, negativo, inválido ou acima de R$ 1.000.000 → null. */
export function lerPreco(s: string): number | null {
  if (!s.trim()) return null;
  const v = Math.round(paraNumero(s, NaN) * 100) / 100;
  return Number.isFinite(v) && v > 0 && v <= PRECO_MAXIMO ? v : null;
}

export interface PrecoForm {
  valor: string;
  /** Número da citação de onde o preço saiu (só enquanto o valor é o da IA). */
  fonte?: number;
  /** Valor como veio da IA, para saber se o usuário mudou. */
  daIa?: string;
}
export interface LinhaEspessura { esp: string; espDaIa?: string; preco: PrecoForm }
export interface FormularioItem {
  ref: string;
  /** "ia-nao-verificado" (sugestão conferida) ou "tabela" (cadastro manual). */
  source: "ia-nao-verificado" | "tabela";
  fab: string; nome: string; tipo: TipoItem; cor: string; tex: "liso" | "madeira";
  linhas: LinhaEspessura[]; preco: PrecoForm; fita: PrecoForm;
  /** Valor de cada campo simples como veio da IA (só os de `camposDaIa`). */
  daIa: Partial<Record<"fab" | "nome" | "tipo" | "cor" | "tex", string>>;
}

export const usaEspessuras = (t: string) => t === "chapa" || t === "fundo";

/** Cadastro manual (sem IA): formulário vazio, origem "tabela". */
export function formularioVazio(ref: string): FormularioItem {
  return {
    ref: normalizarRef(ref), source: "tabela", fab: "", nome: "", tipo: "acessorio", cor: COR_PADRAO, tex: "liso",
    linhas: [{ esp: "18", preco: { valor: "" } }], preco: { valor: "" }, fita: { valor: "" }, daIa: {},
  };
}

/** Formulário preenchido com a sugestão; cada campo vindo da IA guarda o valor original (para a marca "sugerido pela IA"). */
export function formularioDaSugestao(s: SugestaoItem, ref: string): FormularioItem {
  const i = s.item;
  if (!s.identificado || !i) return formularioVazio(ref);
  const ia = new Set(s.camposDaIa);
  const fontes = i.fontesDosPrecos ?? {};
  const precoIa = (campo: string, c: number | undefined): PrecoForm =>
    c == null ? { valor: "" } : { valor: reaisDeCentavos(c), daIa: reaisDeCentavos(c), ...(fontes[campo] ? { fonte: fontes[campo] } : {}) };
  const esps = [...new Set([...(i.espessuras ?? []), ...Object.keys(i.precos ?? {}).map(Number)])].sort((a, b) => a - b);
  const linhas: LinhaEspessura[] = esps.map((e) => ({
    esp: String(e), ...(ia.has("espessuras") || ia.has("precos") ? { espDaIa: String(e) } : {}),
    preco: precoIa(`precos.${e}`, i.precos?.[String(e)]),
  }));
  const daIa: FormularioItem["daIa"] = {};
  for (const k of ["fab", "nome", "tipo", "cor", "tex"] as const) if (ia.has(k)) daIa[k] = i[k];
  return {
    ref: i.ref, source: "ia-nao-verificado", fab: i.fab, nome: i.nome, tipo: i.tipo, cor: i.cor.toUpperCase(), tex: i.tex,
    linhas: linhas.length ? linhas : [{ esp: i.tipo === "fundo" ? "6" : "18", preco: { valor: "" } }],
    preco: precoIa("preco", i.preco), fita: precoIa("fita", i.fita), daIa,
  };
}

/** O campo simples ainda tem o valor que a IA deu (mostra a marca "sugerido pela IA"). */
export const campoDaIa = (f: FormularioItem, k: keyof FormularioItem["daIa"]) =>
  f.daIa[k] !== undefined && (k === "cor" ? f.daIa[k]!.toUpperCase() === f.cor.toUpperCase() : f.daIa[k] === f[k]);
/** O preço ainda é o da IA: só então ele mostra a marca e a fonte. Editado pelo usuário, deixa de ser "da fonte". */
export const precoDaIa = (p: PrecoForm) => p.daIa !== undefined && p.valor.trim() === p.daIa;
export const espessuraDaIa = (l: LinhaEspessura) => l.espDaIa !== undefined && l.esp.trim() === l.espDaIa;

export type ErrosFormulario = Partial<Record<"fab" | "nome" | "cor" | "linhas" | "preco" | "fita" | `esp-${number}` | `preco-${number}`, string>>;
export type ResultadoFormulario = { ok: true; item: ItemCatalogo } | { ok: false; erros: ErrosFormulario };

/**
 * Valida o formulário e monta o item em reais (o cliente converte para centavos). Preço é obrigatório (SPEC-004 R11): chapa e
 * fundo precisam de ao menos uma espessura, e toda espessura precisa de preço; os demais tipos, de preço unitário.
 */
export function validarFormulario(f: FormularioItem): ResultadoFormulario {
  const erros: ErrosFormulario = {};
  const fab = f.fab.trim(), nome = f.nome.trim();
  if (!fab) erros.fab = "Informe o fabricante.";
  else if (fab.length > 60) erros.fab = "Use até 60 caracteres.";
  if (!nome) erros.nome = "Informe o nome do item.";
  else if (nome.length > 120) erros.nome = "Use até 120 caracteres.";
  if (!/^#[0-9A-Fa-f]{6}$/.test(f.cor.trim())) erros.cor = "Use a cor no formato #RRGGBB.";
  const item: ItemCatalogo = { ref: f.ref, fab, nome, tipo: f.tipo, cor: corHex(f.cor), tex: f.tex, source: f.source };
  if (usaEspessuras(f.tipo)) {
    const precos: Record<number, number> = {};
    const vistas = new Set<number>();
    if (!f.linhas.length) erros.linhas = "Informe ao menos uma espessura com preço.";
    f.linhas.forEach((l, k) => {
      const e = Number(l.esp.trim());
      if (!l.esp.trim() || !Number.isInteger(e) || e < ESPESSURA_MIN || e > ESPESSURA_MAX) erros[`esp-${k}`] = `Espessura de ${ESPESSURA_MIN} a ${ESPESSURA_MAX} mm.`;
      else if (vistas.has(e)) erros[`esp-${k}`] = "Espessura repetida.";
      vistas.add(e);
      const p = lerPreco(l.preco.valor);
      if (p == null) erros[`preco-${k}`] = l.preco.valor.trim() ? "Preço inválido." : "Preencha o preço.";
      if (!erros[`esp-${k}`] && p != null) precos[e] = p;
    });
    item.precos = precos;
    if (f.tipo === "chapa" && f.fita.valor.trim()) {
      const fita = lerPreco(f.fita.valor);
      if (fita == null) erros.fita = "Preço da fita inválido."; else item.fita = fita;
    }
  } else {
    const p = lerPreco(f.preco.valor);
    if (p == null) erros.preco = f.preco.valor.trim() ? "Preço inválido." : "Preencha o preço.";
    else item.preco = p;
  }
  return Object.keys(erros).length ? { ok: false, erros } : { ok: true, item };
}
