// Assistente de IA no editor (F5.1, SPEC-006 R2–R4, R11, R12; F5.2, R19): estado, geração e revisão por SSE e conversão da proposta.
// A proposta NUNCA altera o projeto sozinha: este módulo só lê e converte; quem aplica é o clique do usuário no painel.
// A revisão pela IA nem propõe alteração: só devolve achados para leitura.
// F5.3 (R20): perguntar com fontes reaproveita o fluxo SSE (postarSse) em `perguntar.ts`.
import { TIPOS_MODULO, criarModulo, type Ambiente, type AchadoRevisao, type ConfigProjeto, type Modulo, type TipoModulo } from "@esquadro/core";

export const DESCRICAO_MIN = 10;
export const DESCRICAO_MAX = 8000;
export const MAX_MODULOS = 40;

/** Consultas de IA do mês (contrato `CreditosIa`; toda ação vale 1 consulta). `plano` null = sem plano (situação expirada). */
export interface CreditosIa { plano: string | null; limite: number; usados: number; restantes: number; renovaEm: string }
export type MotivoIndisponivel = "sem-chave" | "provedor-indisponivel" | "plano-expirado" | "sem-creditos";
export interface EstadoIa { disponivel: boolean; motivo: MotivoIndisponivel | null; creditos: CreditosIa | null }

export interface ModuloProposto {
  type: TipoModulo; nome: string; x: number; y?: number; z: number; rot: 0 | 90 | 180 | 270; w: number; h: number; d: number;
  doors?: number; drawers?: number; drawerPos?: "topo" | "base"; shelves?: number; div?: number;
}
export interface PropostaLayout {
  execucaoId: string;
  ambiente: Ambiente;
  modulos: ModuloProposto[];
  observacoes: string;
  avisos: string[];
  validacao: {
    valido: boolean;
    violacoes: { modulo: number | null; codigo: string; mensagem: string }[];
    resumo: { modulos: number; pecas: number; chapas: number; totalCentavos: number };
  };
  modelo: string;
}

export type EtapaIa = "interpretando" | "gerando" | "validando" | "corrigindo";
export interface ProgressoIa { etapa: EtapaIa; tentativa: number }
export const ROTULO_ETAPA: Record<EtapaIa, string> = {
  interpretando: "Interpretando o pedido",
  gerando: "Gerando o layout",
  validando: "Validando com o motor de engenharia",
  corrigindo: "Corrigindo a proposta",
};

export type FalhaIa = { ok: false; mensagem: string; codigo?: string; cancelado?: boolean };
export type ResultadoGerar = { ok: true; proposta: PropostaLayout } | FalhaIa;

// ---------- mensagens ----------

const fmtData = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", timeZone: "America/Sao_Paulo" });
/** "1 de dezembro" a partir do instante de renovação das consultas (fuso de Brasília). */
export function dataRenovacao(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : fmtData.format(d);
}

/** "1 consulta", "2 consultas", "0,8 consulta" (histórico de antes da v1.8 tem frações). */
export function consultas(n: number): string {
  const v = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(n);
  return `${v} ${n >= 2 || n === 0 ? "consultas" : "consulta"}`;
}

export type AcaoIa = "gerar" | "revisar" | "perguntar" | "sugerir" | "rascunho";

const MENSAGEM_PADRAO = "Não foi possível gerar a proposta agora. Tente de novo em instantes.";
const MENSAGEM_PADRAO_REVISAO = "Não foi possível revisar o projeto agora. Tente de novo em instantes.";
const MENSAGEM_POR_CODIGO: Record<string, string> = {
  IA_SAIDA_INVALIDA: "O assistente não conseguiu montar uma proposta válida desta vez. A consulta foi devolvida. Tente descrever o ambiente de outro jeito.",
  IA_RECUSADA: "O assistente recusou este pedido. A consulta foi devolvida. Reescreva a descrição focando no ambiente e nos móveis.",
  IA_INDISPONIVEL: "O assistente de IA está indisponível no momento. A consulta foi devolvida. O editor continua funcionando; tente de novo em alguns minutos.",
  IA_PROPOSTA_INVALIDA: "A proposta não passou na validação de engenharia, então não foi mostrada. A consulta foi devolvida. Tente de novo ou detalhe melhor as medidas.",
};
const MENSAGEM_PADRAO_PERGUNTA = "Não foi possível responder agora. Tente de novo em instantes.";
const MENSAGEM_POR_CODIGO_PERGUNTA: Record<string, string> = {
  IA_SAIDA_INVALIDA: "O assistente não conseguiu montar uma resposta válida desta vez. A consulta foi devolvida. Tente reformular a pergunta.",
  IA_RECUSADA: "O assistente recusou esta pergunta. A consulta foi devolvida. Reformule falando de materiais, ferragens e do catálogo.",
  IA_INDISPONIVEL: MENSAGEM_POR_CODIGO.IA_INDISPONIVEL!,
};
// F5.6 (R26): sugerir item de catálogo.
const MENSAGEM_PADRAO_SUGESTAO = "Não foi possível sugerir o item agora. Tente de novo em instantes.";
const MENSAGEM_POR_CODIGO_SUGESTAO: Record<string, string> = {
  CATALOGO_REF_EXISTENTE: "Essa referência já está no catálogo (da empresa ou de referência). Nenhuma consulta foi usada.",
  IA_SAIDA_INVALIDA: "O assistente não conseguiu montar uma sugestão válida desta vez. A consulta foi devolvida. Tente de novo ou descreva melhor o item.",
  IA_RECUSADA: "O assistente recusou este pedido. A consulta foi devolvida. Descreva o item falando só do material ou da ferragem.",
  IA_INDISPONIVEL: MENSAGEM_POR_CODIGO.IA_INDISPONIVEL!,
};
// F5.7 (R27): rascunho por fotos e vídeo.
const MENSAGEM_PADRAO_RASCUNHO = "Não foi possível montar o rascunho agora. Tente de novo em instantes.";
const MENSAGEM_POR_CODIGO_RASCUNHO: Record<string, string> = {
  IA_SAIDA_INVALIDA: "O assistente não conseguiu montar um rascunho válido desta vez. A consulta foi devolvida. Tente com outras fotos ou informe uma medida de referência.",
  IA_RECUSADA: "O assistente recusou estas imagens. A consulta foi devolvida. Use fotos só do ambiente, sem pessoas nem documentos.",
  IA_INDISPONIVEL: "O assistente de IA está indisponível no momento. A consulta foi devolvida. O editor continua funcionando; tente de novo em alguns minutos.",
  CORPO_GRANDE_DEMAIS: "As fotos ficaram grandes demais para o envio (4,5 MB no total). Use menos fotos e tente de novo.",
  IA_PROPOSTA_INVALIDA: "O rascunho não passou na validação de engenharia, então não foi mostrado. A consulta foi devolvida. Tente com outras fotos.",
};
const MENSAGEM_POR_CODIGO_REVISAO: Record<string, string> = {
  IA_SAIDA_INVALIDA: "O assistente não conseguiu concluir a revisão desta vez. A consulta foi devolvida. Tente de novo em instantes; a revisão técnica gratuita continua valendo.",
  IA_RECUSADA: "O assistente recusou revisar este projeto. A consulta foi devolvida. A revisão técnica gratuita continua valendo.",
  IA_INDISPONIVEL: MENSAGEM_POR_CODIGO.IA_INDISPONIVEL!,
};

const mensagemPadrao = (acao: AcaoIa) =>
  acao === "revisar" ? MENSAGEM_PADRAO_REVISAO : acao === "perguntar" ? MENSAGEM_PADRAO_PERGUNTA : acao === "sugerir" ? MENSAGEM_PADRAO_SUGESTAO
    : acao === "rascunho" ? MENSAGEM_PADRAO_RASCUNHO : MENSAGEM_PADRAO;

export interface ProblemaIa { codigo?: string; detail?: string; renovaEm?: string }

/** Mensagem em pt-BR para uma falha HTTP anterior ao fluxo (401/403/422/429/503…) ou para o evento `erro` do SSE. */
export function mensagemDeErro(status: number | null, problema: ProblemaIa | null | undefined, renovaEm?: string | null, acao: AcaoIa = "gerar"): { mensagem: string; codigo?: string } {
  const codigo = problema?.codigo;
  const porCodigo = acao === "revisar" ? MENSAGEM_POR_CODIGO_REVISAO : acao === "perguntar" ? MENSAGEM_POR_CODIGO_PERGUNTA
    : acao === "sugerir" ? MENSAGEM_POR_CODIGO_SUGESTAO : acao === "rascunho" ? MENSAGEM_POR_CODIGO_RASCUNHO : MENSAGEM_POR_CODIGO;
  if (codigo && porCodigo[codigo]) return { mensagem: porCodigo[codigo]!, codigo };
  if (status === 401) return { mensagem: "Sua sessão expirou. Entre de novo para usar o assistente de IA.", codigo };
  if (status === 403) {
    if (acao === "rascunho") return { mensagem: "Seu papel não permite gerar rascunho por fotos com IA. Isso é do dono e dos projetistas.", codigo };
    return { mensagem: acao === "perguntar"
      ? "Seu papel não permite perguntar ao assistente. Isso é do dono, dos projetistas e da produção."
      : acao === "sugerir"
        ? "Seu papel não permite sugerir itens de catálogo com IA. Isso é do dono e dos projetistas."
        : `Seu papel não permite ${acao === "revisar" ? "revisar projetos" : "gerar projetos"} com IA. Isso é do dono e dos projetistas.`, codigo };
  }
  if (status === 429) {
    const quando = dataRenovacao(problema?.renovaEm ?? renovaEm);
    return { mensagem: `As consultas de IA deste mês acabaram.${quando ? ` Elas renovam em ${quando}.` : " Elas renovam no início do próximo mês."}`, codigo: codigo ?? "IA_LIMITE_PLANO" };
  }
  // SPEC-007 R9c (v1.5): sem plano (teste ou carência vencidos), a IA não roda. O texto do servidor diz qual dos dois.
  if (status === 402 || codigo === "PLANO_EXPIRADO") {
    const detalhe = typeof problema?.detail === "string" && problema.detail.trim() ? problema.detail.trim() : null;
    return { mensagem: detalhe ?? PLANO_EXPIRADO_IA, codigo: codigo ?? "PLANO_EXPIRADO" };
  }
  if (status === 409 && acao === "sugerir") return { mensagem: MENSAGEM_POR_CODIGO_SUGESTAO.CATALOGO_REF_EXISTENTE!, codigo: codigo ?? "CATALOGO_REF_EXISTENTE" };
  if (status === 413 && acao === "rascunho") return { mensagem: MENSAGEM_POR_CODIGO_RASCUNHO.CORPO_GRANDE_DEMAIS!, codigo: codigo ?? "CORPO_GRANDE_DEMAIS" };
  if (status === 503) return { mensagem: "O assistente de IA está indisponível no momento. O editor continua funcionando; tente de novo em alguns minutos.", codigo };
  if (status === 422) {
    if (acao === "rascunho") return { mensagem: "As imagens não foram aceitas. Envie de 1 a 6 fotos (JPEG, PNG ou WebP) e, se informar, uma medida de referência entre 300 e 20.000 mm.", codigo };
    return { mensagem: acao === "revisar"
      ? `O projeto não foi aceito para revisão. Ele precisa ter de 1 a ${MAX_MODULOS} módulos.`
      : acao === "perguntar"
        ? "A pergunta não foi aceita. Escreva entre 3 e 1.000 caracteres."
        : acao === "sugerir"
          ? "A referência não foi aceita. Use de 2 a 64 letras sem acento, números, ponto, hífen ou sublinhado; a descrição vai até 300 caracteres."
          : `A descrição não foi aceita. Escreva entre ${DESCRICAO_MIN} e ${DESCRICAO_MAX} caracteres, falando do ambiente e dos móveis.`, codigo };
  }
  return { mensagem: mensagemPadrao(acao), codigo };
}

const PLANO_EXPIRADO_IA = "Sem plano ativo. Assine um plano para continuar usando a IA.";

/** Texto curto de por que o assistente não está disponível (SPEC-006 R12; UC-02). */
export function dicaIndisponivel(e: EstadoIa): string {
  if (e.motivo === "plano-expirado") return PLANO_EXPIRADO_IA;
  if (e.motivo === "sem-creditos") {
    const quando = dataRenovacao(e.creditos?.renovaEm);
    return `As consultas de IA deste mês acabaram.${quando ? ` Elas renovam em ${quando}.` : ""}`;
  }
  return "Assistente indisponível no momento. O restante do editor segue funcionando normalmente.";
}

// ---------- estado e consultas ----------

export async function estadoIa(f: typeof fetch = (...a) => fetch(...a)): Promise<EstadoIa | null> {
  try {
    const r = await f("/v1/ia/estado", { credentials: "same-origin", headers: { accept: "application/json" } });
    if (!r.ok) return null;
    const j = (await r.json()) as Partial<EstadoIa>;
    if (typeof j?.disponivel !== "boolean") return null;
    return { disponivel: j.disponivel, motivo: j.motivo ?? null, creditos: j.creditos ?? null };
  } catch {
    return null;
  }
}

// ---------- SSE ----------

export interface EventoSse { evento: string; dados: string }

/**
 * Parser incremental de `text/event-stream` (WHATWG): aceita pedaços quebrados em qualquer ponto (inclusive no meio de uma
 * linha, de um caractere UTF-8 ou entre o \r e o \n), vários eventos num pedaço, comentários e campos desconhecidos.
 * `empurrar` recebe texto já decodificado; `fim` descarrega o que sobrou (evento sem a linha em branco final).
 */
export function criarParserSse(aoEvento: (e: EventoSse) => void) {
  let resto = "";
  let evento = "";
  let dados: string[] = [];
  let temDados = false;

  const despachar = () => {
    if (temDados) aoEvento({ evento: evento || "message", dados: dados.join("\n") });
    evento = ""; dados = []; temDados = false;
  };
  const linha = (l: string) => {
    if (l === "") return despachar();
    if (l.startsWith(":")) return;
    const i = l.indexOf(":");
    const campo = i < 0 ? l : l.slice(0, i);
    let valor = i < 0 ? "" : l.slice(i + 1);
    if (valor.startsWith(" ")) valor = valor.slice(1);
    if (campo === "event") evento = valor;
    else if (campo === "data") { dados.push(valor); temDados = true; }
  };
  const processar = (final: boolean) => {
    // \r no fim do pedaço pode ser metade de um \r\n: espera o próximo (a não ser que acabou o fluxo).
    const segura = !final && resto.endsWith("\r") ? resto.slice(0, -1) : resto;
    const guardado = resto.slice(segura.length);
    const partes = segura.split(/\r\n|\n|\r/);
    const ultima = partes.pop()!;
    for (const l of partes) linha(l);
    resto = ultima + guardado;
    if (final && resto) { linha(resto); resto = ""; }
  };
  return {
    empurrar(texto: string) { resto += texto; processar(false); },
    fim() { processar(true); despachar(); },
  };
}

// ---------- fluxo SSE (gerar e revisar) ----------

const ehAborto = (e: unknown, signal?: AbortSignal) => !!signal?.aborted || (e instanceof DOMException && e.name === "AbortError");

export interface OpcoesFluxo {
  onProgresso?: (p: { etapa: string; tentativa: number }) => void;
  signal?: AbortSignal;
  renovaEm?: string | null;
  f?: typeof fetch;
}
export interface DefinicaoFluxo<T> {
  url: string;
  acao: AcaoIa;
  /** Evento final com o resultado; o que chega nele passa por `validar` antes de ser aceito. */
  evento: string;
  validar: (j: unknown) => j is T;
  etapas: Record<string, string>;
  textos: { invalido: FalhaIa; cancelado: FalhaIa; terminouAntes: string };
}

/**
 * POST + leitura do fluxo SSE (fetch + ReadableStream; EventSource não faz POST). Resolve com o resultado validado ou com uma
 * falha já em pt-BR; cancelar (signal) resolve com `cancelado: true`.
 */
export async function postarSse<T>(d: DefinicaoFluxo<T>, corpo: unknown, op: OpcoesFluxo): Promise<{ ok: true; valor: T } | FalhaIa> {
  const f = op.f ?? ((...a) => fetch(...a));
  const padrao = mensagemPadrao(d.acao);
  let r: Response;
  try {
    r = await f(d.url, {
      method: "POST", credentials: "same-origin", signal: op.signal,
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify(corpo),
    });
  } catch (e) {
    if (ehAborto(e, op.signal)) return d.textos.cancelado;
    return { ok: false, mensagem: "Sem conexão com o servidor agora. Tente de novo quando a rede voltar." };
  }
  if (!r.ok) {
    const problema = (await r.json().catch(() => null)) as ProblemaIa | null;
    return { ok: false, ...mensagemDeErro(r.status, problema, op.renovaEm, d.acao) };
  }
  if (!r.body) return { ok: false, mensagem: padrao };

  const fim: { valor: T | null; falha: FalhaIa | null } = { valor: null, falha: null };
  const parser = criarParserSse((e) => {
    if (fim.valor || fim.falha) return;
    let j: unknown;
    try { j = JSON.parse(e.dados); } catch { return; }
    if (e.evento === "progresso") {
      const p = j as Partial<{ etapa: string; tentativa: number }>;
      if (typeof p?.etapa === "string" && p.etapa in d.etapas) op.onProgresso?.({ etapa: p.etapa, tentativa: Number(p.tentativa) || 1 });
    } else if (e.evento === d.evento) {
      if (d.validar(j)) fim.valor = j;
      else fim.falha = d.textos.invalido;
    } else if (e.evento === "erro") {
      fim.falha = { ok: false, ...mensagemDeErro(null, j as ProblemaIa, null, d.acao) };
    }
  });

  const leitor = r.body.getReader();
  const decodificador = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      parser.empurrar(decodificador.decode(value, { stream: true }));
      if (fim.valor || fim.falha) break;
    }
    parser.empurrar(decodificador.decode());
    parser.fim();
  } catch (e) {
    if (ehAborto(e, op.signal)) return d.textos.cancelado;
    return fim.falha ?? { ok: false, mensagem: "A conexão com o assistente caiu antes de terminar. Tente de novo." };
  } finally {
    void leitor.cancel().catch(() => {});
  }
  if (op.signal?.aborted && !fim.valor) return d.textos.cancelado;
  if (fim.valor) return { ok: true, valor: fim.valor };
  if (fim.falha) return fim.falha;
  return { ok: false, mensagem: d.textos.terminouAntes };
}

// ---------- geração ----------

export interface EntradaGerar { descricao: string; ambiente: Ambiente; modulosAtuais?: readonly Modulo[] }
export interface OpcoesGerar {
  onProgresso?: (p: ProgressoIa) => void;
  signal?: AbortSignal;
  /** Renovação dos créditos (de `/v1/ia/estado`), para a mensagem do 429. */
  renovaEm?: string | null;
  f?: typeof fetch;
}

const CANCELADO: FalhaIa = { ok: false, cancelado: true, mensagem: "Geração cancelada. Nada foi alterado no projeto." };

/** Subconjunto do módulo do editor que a IA recebe como contexto (só leitura). */
export function paraModuloProposto(m: Modulo): ModuloProposto {
  return {
    type: m.type, nome: m.nome.slice(0, 80), x: m.x, y: m.y, z: m.z, rot: (m.rot % 360 + 360) % 360 as ModuloProposto["rot"],
    w: m.w, h: m.h, d: m.d, doors: m.doors, drawers: m.drawers, drawerPos: m.drawerPos, shelves: m.shelves, div: m.div,
  };
}

const propostaValida = (p: unknown): p is PropostaLayout => {
  const o = p as Partial<PropostaLayout> | null;
  return !!o && typeof o === "object" && Array.isArray(o.modulos) && o.modulos.length >= 1 && o.modulos.length <= MAX_MODULOS
    && o.modulos.every((m) => m && typeof m.type === "string" && m.type in TIPOS_MODULO && [m.x, m.z, m.w, m.h, m.d].every(Number.isFinite))
    && !!o.ambiente && !!o.validacao?.resumo && Array.isArray(o.avisos ?? []);
};

/**
 * POST /v1/ia/gerar e leitura do fluxo SSE.
 * Resolve com a proposta ou com uma falha já em pt-BR; cancelar (signal) resolve com `cancelado: true`.
 */
export async function gerarLayout(entrada: EntradaGerar, op: OpcoesGerar = {}): Promise<ResultadoGerar> {
  const corpo = {
    descricao: entrada.descricao.trim(),
    ambiente: entrada.ambiente,
    modulosAtuais: (entrada.modulosAtuais ?? []).slice(0, MAX_MODULOS).map(paraModuloProposto),
  };
  const r = await postarSse<PropostaLayout>({
    url: "/v1/ia/gerar", acao: "gerar", evento: "proposta", validar: propostaValida, etapas: ROTULO_ETAPA,
    textos: {
      invalido: { ok: false, codigo: "IA_PROPOSTA_INVALIDA", mensagem: MENSAGEM_POR_CODIGO.IA_PROPOSTA_INVALIDA! },
      cancelado: CANCELADO, terminouAntes: "A conexão com o assistente terminou antes da proposta. Tente de novo.",
    },
  }, corpo, { ...op, onProgresso: op.onProgresso as OpcoesFluxo["onProgresso"] });
  return r.ok ? { ok: true, proposta: r.valor } : r;
}

// ---------- revisão pela IA (F5.2, SPEC-006 R19) ----------

export type EtapaRevisao = "analisando" | "revisando";
export interface ProgressoRevisao { etapa: EtapaRevisao; tentativa: number }
export const ROTULO_ETAPA_REVISAO: Record<EtapaRevisao, string> = {
  analisando: "Analisando o projeto com as regras de engenharia",
  revisando: "A IA está revisando o projeto",
};

/** Igual ao schema `RevisaoProjeto` do contrato 1.22.0. */
export interface RevisaoIa { execucaoId: string; achados: AchadoRevisao[]; resumo: string; modelo: string }
export type ResultadoRevisar = { ok: true; revisao: RevisaoIa } | FalhaIa;

export interface EntradaRevisar { ambiente: Ambiente; modulos: readonly Modulo[]; settings?: Partial<ConfigProjeto> }
export interface OpcoesRevisar {
  onProgresso?: (p: ProgressoRevisao) => void;
  signal?: AbortSignal;
  renovaEm?: string | null;
  f?: typeof fetch;
}

const REVISAO_CANCELADA: FalhaIa = { ok: false, cancelado: true, mensagem: "Revisão cancelada. Nada foi alterado no projeto." };
const REVISAO_INVALIDA: FalhaIa = { ok: false, codigo: "IA_REVISAO_INVALIDA", mensagem: "A resposta do assistente veio num formato inesperado e não foi mostrada. A revisão técnica gratuita continua valendo; tente de novo em instantes." };

const SEVERIDADES = ["alta", "media", "baixa"] as const;
const CATEGORIAS = ["geometria", "ergonomia", "estrutura", "ferragens", "aproveitamento", "custo", "outros"] as const;
export const MAX_ACHADOS = 80;
const texto = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** Um achado como o contrato define (`AchadoRevisao`); `nModulos` limita o índice do módulo. */
export function achadoValido(a: unknown, nModulos: number): a is AchadoRevisao {
  const o = a as Partial<Record<keyof AchadoRevisao, unknown>> | null;
  return !!o && typeof o === "object"
    && typeof o.id === "string" && o.id.length >= 1 && o.id.length <= 120
    && (o.origem === "regra" || o.origem === "ia")
    && (SEVERIDADES as readonly unknown[]).includes(o.severidade)
    && (CATEGORIAS as readonly unknown[]).includes(o.categoria)
    && (o.modulo === null || (Number.isInteger(o.modulo) && (o.modulo as number) >= 0 && (o.modulo as number) < nModulos))
    && (o.moduloId === undefined || texto(o.moduloId, 120))
    && typeof o.codigo === "string" && o.codigo.length >= 1 && o.codigo.length <= 60
    && texto(o.mensagem, 500) && o.mensagem.length > 0
    && (o.sugestao === undefined || texto(o.sugestao, 500));
}

/** `revisao` recebida: valida antes de mostrar (o texto da IA nunca é HTML: o painel só o escreve como texto). */
export function revisaoValida(r: unknown, nModulos: number): r is RevisaoIa {
  const o = r as Partial<Record<keyof RevisaoIa, unknown>> | null;
  return !!o && typeof o === "object"
    && typeof o.execucaoId === "string" && o.execucaoId.length > 0
    && Array.isArray(o.achados) && o.achados.length <= MAX_ACHADOS && o.achados.every((a) => achadoValido(a, nModulos))
    && texto(o.resumo, 1500) && typeof o.modelo === "string";
}

/** Só os campos técnicos que a revisão usa (chapa, serra, refilo, estratégia de corte); preços e margens não saem do navegador. */
export function configParaRevisao(s: Partial<ConfigProjeto> | undefined): Partial<Pick<ConfigProjeto, "sheetL" | "sheetW" | "kerf" | "trim" | "corte">> | undefined {
  if (!s) return undefined;
  const out: Partial<Pick<ConfigProjeto, "sheetL" | "sheetW" | "kerf" | "trim" | "corte">> = {};
  for (const k of ["sheetL", "sheetW", "kerf", "trim"] as const) if (Number.isFinite(s[k])) out[k] = s[k];
  if (typeof s.corte === "string") out.corte = s.corte;
  return out;
}

/**
 * POST /v1/ia/revisar e leitura do fluxo SSE. Resolve com a revisão (validada) ou com uma falha já em pt-BR; cancelar (signal)
 * resolve com `cancelado: true`. Nunca altera o projeto.
 */
export async function revisarProjetoIa(entrada: EntradaRevisar, op: OpcoesRevisar = {}): Promise<ResultadoRevisar> {
  const modulos = entrada.modulos;
  const settings = configParaRevisao(entrada.settings);
  const corpo = { ambiente: entrada.ambiente, modulos, ...(settings && Object.keys(settings).length ? { settings } : {}) };
  const r = await postarSse<RevisaoIa>({
    url: "/v1/ia/revisar", acao: "revisar", evento: "revisao", validar: (j): j is RevisaoIa => revisaoValida(j, modulos.length), etapas: ROTULO_ETAPA_REVISAO,
    textos: { invalido: REVISAO_INVALIDA, cancelado: REVISAO_CANCELADA, terminouAntes: "A conexão com o assistente terminou antes da revisão. Tente de novo." },
  }, corpo, { ...op, onProgresso: op.onProgresso as OpcoesFluxo["onProgresso"] });
  return r.ok ? { ok: true, revisao: r.valor } : r;
}

// ---------- conversão e diff ----------

/**
 * ModuloProposto → módulo do editor: materiais e ferragens vêm dos padrões do projeto (a IA não escolhe), ids novos,
 * e os módulos nascem com Sistema 32 e minifix como os adicionados à mão (SPEC-001 R28).
 */
export function moduloPropostoParaEditor(p: ModuloProposto, gerarId: () => string, nomesExistentes: ReadonlySet<string> = new Set()): Modulo {
  const T = TIPOS_MODULO[p.type];
  const sobre: Partial<Modulo> = { s32: true, minifix: true, x: p.x, z: p.z, rot: p.rot, w: p.w, h: p.h, d: p.d };
  if (p.y != null) sobre.y = p.y;
  if (p.doors != null) sobre.doors = p.doors;
  if (p.drawers != null) sobre.drawers = p.drawers;
  if (p.drawerPos) sobre.drawerPos = p.drawerPos;
  if (p.shelves != null) sobre.shelves = p.shelves;
  if (p.div != null) sobre.div = p.div;
  const m = criarModulo(p.type, sobre, gerarId);
  let nome = (p.nome || T.nome).trim().slice(0, 80) || T.nome;
  for (let i = 2; nomesExistentes.has(nome); i++) nome = `${(p.nome || T.nome).trim().slice(0, 74)} ${i}`;
  m.nome = nome;
  return m;
}

type Caixa = { x: number; z: number; y: number; w: number; d: number; h: number };
const caixa = (m: { x: number; y?: number; z: number; rot: number; w: number; h: number; d: number }, y0: number): Caixa => {
  const gira = ((m.rot % 180) + 180) % 180 === 90;
  return { x: m.x, z: m.z, y: m.y ?? y0, w: gira ? m.d : m.w, d: gira ? m.w : m.d, h: m.h };
};
const cruza = (a: Caixa, b: Caixa) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d && a.y < b.y + b.h && b.y < a.y + a.h;

export interface Sobreposicao { proposto: string; com: string; existente: boolean }

/** Pares que ocupam o mesmo espaço (planta e altura): propostos × módulos atuais e propostos × propostos. */
export function sobreposicoes(propostos: readonly ModuloProposto[], atuais: readonly Modulo[]): Sobreposicao[] {
  const out: Sobreposicao[] = [];
  const cp = propostos.map((p) => caixa(p, TIPOS_MODULO[p.type].y));
  propostos.forEach((p, i) => {
    for (const m of atuais) if (cruza(cp[i]!, caixa(m, m.y))) out.push({ proposto: p.nome, com: m.nome, existente: true });
    for (let j = i + 1; j < propostos.length; j++) if (cruza(cp[i]!, cp[j]!)) out.push({ proposto: p.nome, com: propostos[j]!.nome, existente: false });
  });
  return out;
}

export const ambienteMudou = (a: Ambiente, b: Ambiente) => a.w !== b.w || a.d !== b.d || a.h !== b.h;

// ---------- permissão ----------

type EstadoConta = { autenticado: boolean; papeis?: string[] } | null | "carregando";
/** Papéis do usuário logado ([] se não logado ou sem resposta do servidor). */
export const papeisDaConta = (e: EstadoConta): readonly string[] => (e && e !== "carregando" && e.autenticado ? e.papeis ?? [] : []);
/** Gerar com IA: dono e projetista (o BFF/serviço repetem a checagem; isto só evita mostrar o que daria 403). */
export const podeGerarComIa = (papeis: readonly string[]) => papeis.some((p) => p === "dono" || p === "projetista");
/** Perguntar às fontes (R20): dono, projetista e produção (leitura não). */
export const podePerguntarComIa = (papeis: readonly string[]) => papeis.some((p) => p === "dono" || p === "projetista" || p === "producao");
/** Enviar e apagar fichas técnicas (R21): dono e projetista. Listar vale para todos os papéis. */
export const podeGerirFichas = (papeis: readonly string[]) => papeis.some((p) => p === "dono" || p === "projetista");
