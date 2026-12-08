// Planos e assinatura (SPEC-007 R9–R11a v1.5, Z29–Z31, Z47, Z48, ADR-0021, ADR-0031). Funções puras: o plano efetivo
// é calculado no instante da leitura, sem job que mude status. O mesmo código roda no projeto-svc e no editor.

export const IDS_PLANO = ["bronze", "prata", "ouro"] as const;
export type PlanoId = (typeof IDS_PLANO)[number];
export type Ciclo = "mensal" | "anual";
/** `expirada`: teste vencido ou carência vencida, sem plano (R9b, passo 5): só leitura. Não há plano gratuito. */
export type Situacao = "cortesia" | "ativa" | "carencia" | "teste" | "expirada";

export interface Plano {
  id: PlanoId;
  nome: string;
  /** Centavos por mês. */
  mensal: number;
  /** Centavos pelo ano (12 meses); null = sem ciclo anual. */
  anual: number | null;
  /** null = sem limite. */
  usuarios: number | null;
  /** Projetos criados no mês corrente de Brasília (Z48), inclusive duplicados, importados e arquivados; null = sem limite. */
  projetosNoMes: number | null;
  /** Consultas de IA por mês (SPEC-006 R6); 0 = sem IA. */
  creditosIa: number;
}

/** R9 (v1.5, decisão do Bronks em 2026-12-06): anual = 10 mensalidades. */
export const PLANOS_PADRAO: readonly Plano[] = [
  { id: "bronze", nome: "Bronze", mensal: 29_700, anual: 297_000, usuarios: 1, projetosNoMes: 3, creditosIa: 1 },
  { id: "prata", nome: "Prata", mensal: 39_700, anual: 397_000, usuarios: 2, projetosNoMes: 5, creditosIa: 3 },
  { id: "ouro", nome: "Ouro", mensal: 54_900, anual: 549_000, usuarios: 3, projetosNoMes: 10, creditosIa: 5 },
];

/** Plano da cortesia (R9a) e do teste (R9a, 7 dias). */
export const PLANO_CORTESIA: PlanoId = "ouro";
export const PLANO_TESTE: PlanoId = "bronze";

export const DIA_MS = 86_400_000;
export const TESTE_DIAS = 7;
export const CARENCIA_DIAS = 7;
/** R11: avisos ao dono (a partir do 5º dia do teste = 3 dias antes do fim). */
export const AVISO_TESTE_DIAS = 3;
export const AVISO_VENCIMENTO_DIAS = 7;
/** R11a / Z47: a conta de teste nunca paga é excluível 24 h depois do fim do teste. */
export const EXCLUSAO_ESPERA_MS = 24 * 3_600_000;
/** Valor mínimo de um link da InfinitePay (R$ 1,00). */
export const VALOR_MINIMO = 100;

/**
 * Ids antigos (ADR-0021, até a v1.4) lidos de dados gravados antes da migração 14 ou de caches antigos (ADR-0031 §1):
 * `oficina` → `prata`, `industria` → `ouro`. `inicial` nunca foi plano pago (era o piso gratuito): vira "sem plano pago",
 * e o plano efetivo sai do teste ou fica `expirada`, conforme `fimTeste`. Qualquer outro valor também vira null.
 */
export const IDS_PLANO_ANTIGOS: Readonly<Record<string, PlanoId | null>> = { oficina: "prata", industria: "ouro", inicial: null };
export function planoDoIdGravado(id: string | null | undefined): PlanoId | null {
  if (id === null || id === undefined) return null;
  if ((IDS_PLANO as readonly string[]).includes(id)) return id as PlanoId;
  return Object.prototype.hasOwnProperty.call(IDS_PLANO_ANTIGOS, id) ? IDS_PLANO_ANTIGOS[id]! : null;
}

/** Fatos guardados (o resto é calculado). Instantes em ms desde a época. */
export interface Assinatura {
  cortesia: boolean;
  fimTeste: number;
  planoPago: PlanoId | null;
  fimPago: number | null;
  /** R9a / R11a: gravado no cadastro, nunca muda. Ausente = false (empresas anteriores aos Termos v2026-12). */
  excluirAoFimDoTeste?: boolean;
}

export interface Efetivo { plano: PlanoId | null; situacao: Situacao; fimCarencia: number | null }

/** Z29 — função total de (assinatura, agora). Ordem de R9b. */
export function planoEfetivo(a: Assinatura, agora: number): Efetivo {
  if (a.cortesia) return { plano: PLANO_CORTESIA, situacao: "cortesia", fimCarencia: null };
  let fimCarencia: number | null = null;
  if (a.fimPago !== null && a.planoPago !== null) {
    fimCarencia = a.fimPago + CARENCIA_DIAS * DIA_MS;
    if (agora <= a.fimPago) return { plano: a.planoPago, situacao: "ativa", fimCarencia };
    if (agora <= fimCarencia) return { plano: a.planoPago, situacao: "carencia", fimCarencia };
  }
  if (agora < a.fimTeste) return { plano: PLANO_TESTE, situacao: "teste", fimCarencia: null };
  return { plano: null, situacao: "expirada", fimCarencia };
}

export type Aviso = { tipo: "teste_acabando" | "vencimento_proximo" | "carencia"; ate: number } | null;

/** R11: o que avisar ao dono agora. A situação `expirada` não é aviso: é estado (o app mostra a faixa por ela). */
export function avisoDaAssinatura(a: Assinatura, agora: number): Aviso {
  const e = planoEfetivo(a, agora);
  if (e.situacao === "carencia") return { tipo: "carencia", ate: e.fimCarencia! };
  if (e.situacao === "ativa" && a.fimPago! - agora <= AVISO_VENCIMENTO_DIAS * DIA_MS) return { tipo: "vencimento_proximo", ate: a.fimPago! };
  if (e.situacao === "teste" && a.fimTeste - agora <= AVISO_TESTE_DIAS * DIA_MS) return { tipo: "teste_acabando", ate: a.fimTeste };
  return null;
}

/** Assinatura nova (R9a): 7 dias de teste do Bronze a partir de agora. */
export const novaAssinatura = (agora: number, cortesia = false, excluirAoFimDoTeste = false): Assinatura =>
  ({ cortesia, fimTeste: agora + TESTE_DIAS * DIA_MS, planoPago: null, fimPago: null, excluirAoFimDoTeste });

/**
 * Z47 — a empresa pode ser excluída pela rotina da F8.2: marcada no cadastro, sem cortesia, nunca pagou (o plano pago só
 * nasce de um crédito confirmado, Z30) e já se passaram 24 h do fim do teste. Pura: a rotina confere de novo na transação.
 */
export function excluivel(a: Assinatura, agora: number): boolean {
  return a.excluirAoFimDoTeste === true && !a.cortesia && a.planoPago === null && a.fimPago === null
    && agora >= a.fimTeste + EXCLUSAO_ESPERA_MS;
}

/**
 * R11a (F8.2): instante a partir do qual a conta de teste nunca paga pode ser excluída (fim do teste + 24 h), para os
 * avisos do app; null quando a regra não vale para ela (sem a marca, cortesia ou já pagou). Não depende da chave
 * EXCLUSAO_TESTE_HABILITADA: a marca só nasce para quem aceitou os Termos novos.
 */
export function exclusaoPrevista(a: Assinatura): number | null {
  return a.excluirAoFimDoTeste === true && !a.cortesia && a.planoPago === null && a.fimPago === null
    ? a.fimTeste + EXCLUSAO_ESPERA_MS : null;
}

/**
 * R11b (F8.4, ADR-0032 §4): instante da exclusão mostrado ao usuário, o mesmo na tela e no e-mail. `anunciadaPara` é a
 * hora escrita no e-mail `exclusao_24h` aceito pelo provedor (null = ainda sem aceite). Sem o aceite, a exclusão não
 * acontece antes de 24 h a partir de agora (ou do fim do teste, se ele ainda não acabou). null: a regra não vale.
 */
export function exclusaoComAviso(a: Assinatura, agora: number, anunciadaPara: number | null): number | null {
  const base = exclusaoPrevista(a);
  return base === null ? null : Math.max(base, anunciadaPara ?? (agora >= a.fimTeste ? agora + EXCLUSAO_ESPERA_MS : base));
}

export function planoPorId(planos: readonly Plano[], id: PlanoId): Plano {
  const p = planos.find((x) => x.id === id);
  if (!p) throw new Error(`plano desconhecido: ${id}`);
  return p;
}

/** Cabe mais um? (Z, PodeCrescer) — `null` = sem limite. */
export const podeCrescer = (limite: number | null, emUso: number) => limite === null || emUso < limite;

/** Recursos limitados pelo plano (PodeCrescer, R9c). */
export type Recurso = "projetosNoMes" | "usuarios" | "consultasIa";
export function limiteDoRecurso(p: Plano, r: Recurso): number | null {
  return r === "projetosNoMes" ? p.projetosNoMes : r === "usuarios" ? p.usuarios : p.creditosIa;
}
export type Crescimento = { ok: true } | { ok: false; motivo: "expirado" } | { ok: false; motivo: "limite"; limite: number };
/**
 * PodeCrescer (Z): sem plano efetivo (`expirada`) → PLANO_EXPIRADO; uso no limite → PLANO_LIMITE_*.
 * `plano` é o plano efetivo já resolvido na tabela (null = sem plano).
 */
export function verificarCrescimento(plano: Plano | null, recurso: Recurso, emUso: number): Crescimento {
  if (plano === null) return { ok: false, motivo: "expirado" };
  const limite = limiteDoRecurso(plano, recurso);
  return podeCrescer(limite, emUso) ? { ok: true } : { ok: false, motivo: "limite", limite: limite! };
}

// Calendário civil (gregoriano proléptico, UTC) sem relógio: algoritmo "days from civil" de Howard Hinnant.
function diasDeCivil(ano: number, mes: number, dia: number): number {   // mes 1–12
  const a = mes <= 2 ? ano - 1 : ano;
  const era = Math.floor(a / 400);
  const anoDaEra = a - era * 400;
  const diaDoAno = Math.floor((153 * (mes + (mes > 2 ? -3 : 9)) + 2) / 5) + dia - 1;
  const diaDaEra = anoDaEra * 365 + Math.floor(anoDaEra / 4) - Math.floor(anoDaEra / 100) + diaDoAno;
  return era * 146_097 + diaDaEra - 719_468;
}
function civilDeDias(z0: number): [number, number, number] {
  const z = z0 + 719_468;
  const era = Math.floor(z / 146_097);
  const diaDaEra = z - era * 146_097;
  const anoDaEra = Math.floor((diaDaEra - Math.floor(diaDaEra / 1460) + Math.floor(diaDaEra / 36_524) - Math.floor(diaDaEra / 146_096)) / 365);
  const diaDoAno = diaDaEra - (365 * anoDaEra + Math.floor(anoDaEra / 4) - Math.floor(anoDaEra / 100));
  const mp = Math.floor((5 * diaDoAno + 2) / 153);
  const dia = diaDoAno - Math.floor((153 * mp + 2) / 5) + 1;
  const mes = mp < 10 ? mp + 3 : mp - 9;
  return [anoDaEra + era * 400 + (mes <= 2 ? 1 : 0), mes, dia];
}
const bissexto = (a: number) => (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
const diasNoMes = (a: number, m: number) => [31, bissexto(a) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;

/** Soma meses no calendário UTC, prendendo o dia ao fim do mês (31/01 + 1 mês = 28 ou 29/02); mantém a hora. */
export function somarMeses(instante: number, meses: number): number {
  const dias = Math.floor(instante / DIA_MS);
  const hora = instante - dias * DIA_MS;
  const [ano, mes, dia] = civilDeDias(dias);
  const total = ano * 12 + (mes - 1) + meses;
  const a2 = Math.floor(total / 12), m2 = total - a2 * 12 + 1;
  return diasDeCivil(a2, m2, Math.min(dia, diasNoMes(a2, m2))) * DIA_MS + hora;
}

export const mesesDoCiclo = (c: Ciclo) => (c === "anual" ? 12 : 1);
export const NOME_CICLO: Record<Ciclo, string> = { mensal: "mensal", anual: "anual" };

/** Valor de uma cobrança em centavos; null = combinação inexistente (sem anual ou abaixo do mínimo). */
export function valorDoCiclo(p: Plano, c: Ciclo): number | null {
  const v = c === "anual" ? p.anual : p.mensal;
  return v !== null && v >= VALOR_MINIMO ? v : null;
}

/**
 * R10a / Z31 — novo fim do pago depois de um pagamento confirmado.
 * - primeiro pagamento ou mesmo plano: max(agora, fimPago, fimTeste) + ciclo;
 * - outro plano pago: o restante do período antigo vira dias do novo, na proporção dos preços mensais (para baixo),
 *   e o fim é agora + dias convertidos + ciclo.
 */
export function creditar(a: Assinatura, plano: PlanoId, ciclo: Ciclo, agora: number, planos: readonly Plano[]): Assinatura {
  const meses = mesesDoCiclo(ciclo);
  if (a.planoPago === null || a.fimPago === null || a.planoPago === plano) {
    const inicio = Math.max(agora, a.fimPago ?? 0, a.fimTeste);
    return { ...a, planoPago: plano, fimPago: somarMeses(inicio, meses) };
  }
  const antigo = planoPorId(planos, a.planoPago), novo = planoPorId(planos, plano);
  const restanteMs = Math.max(0, a.fimPago - agora);
  const dias = novo.mensal > 0 ? Math.floor((restanteMs / DIA_MS) * antigo.mensal / novo.mensal) : 0;
  return { ...a, planoPago: plano, fimPago: somarMeses(agora + dias * DIA_MS, meses) };
}

/** Valida uma tabela de planos vinda da configuração (PLANOS): os três ids, valores inteiros e coerentes. */
export function validarPlanos(bruto: unknown): Plano[] {
  if (!Array.isArray(bruto)) throw new Error("PLANOS precisa ser uma lista");
  const inteiroOuNulo = (v: unknown, min: number) => v === null || (Number.isInteger(v) && (v as number) >= min);
  const lista = bruto.map((p: Record<string, unknown>) => {
    if (!IDS_PLANO.includes(p?.id as PlanoId)) throw new Error(`PLANOS: id inválido (${String(p?.id)})`);
    if (typeof p.nome !== "string" || !p.nome.trim()) throw new Error(`PLANOS: ${p.id} sem nome`);
    if (!Number.isInteger(p.mensal) || (p.mensal as number) < 0) throw new Error(`PLANOS: ${p.id} com mensal inválido`);
    if (!inteiroOuNulo(p.anual, VALOR_MINIMO)) throw new Error(`PLANOS: ${p.id} com anual inválido`);
    if (!inteiroOuNulo(p.usuarios, 1) || !inteiroOuNulo(p.projetosNoMes, 1)) throw new Error(`PLANOS: ${p.id} com limite inválido`);
    if (!Number.isInteger(p.creditosIa) || (p.creditosIa as number) < 0) throw new Error(`PLANOS: ${p.id} com creditosIa inválido`);
    return {
      id: p.id as PlanoId, nome: p.nome.trim(), mensal: p.mensal as number, anual: p.anual as number | null,
      usuarios: p.usuarios as number | null, projetosNoMes: p.projetosNoMes as number | null, creditosIa: p.creditosIa as number,
    };
  });
  for (const id of IDS_PLANO) if (lista.filter((p) => p.id === id).length !== 1) throw new Error(`PLANOS: ${id} precisa aparecer uma vez`);
  // Não há plano gratuito (R9): todos têm cobrança mensal de pelo menos R$ 1,00.
  for (const id of IDS_PLANO) if (planoPorId(lista, id).mensal < VALOR_MINIMO) throw new Error(`PLANOS: ${id} precisa custar pelo menos R$ 1,00`);
  return IDS_PLANO.map((id) => planoPorId(lista, id));
}

// Consultas de IA (SPEC-006 R6 v1.8, Z38, ADR-0023 §6, ADR-0031 §2). Valores em DÉCIMOS de consulta, sempre inteiros
// (a unidade do banco continua em décimos: o histórico guarda débitos de 0,2 de antes da v1.8).

/** Custo de cada uso em décimos: toda ação de IA vale 1 consulta (v1.8). O tipo continua registrado, para relatório. */
export const CUSTO_IA_DECIMOS = { geracao: 10, revisao: 10, pergunta: 10, sugestao: 10, rascunho: 10 } as const;
export type TipoUsoIa = keyof typeof CUSTO_IA_DECIMOS;
export const TIPOS_USO_IA = Object.keys(CUSTO_IA_DECIMOS) as readonly TipoUsoIa[];

/** Brasília: UTC−3 fixo (sem horário de verão desde 2019). */
export const DESLOCAMENTO_BRASILIA_MS = -3 * 3_600_000;

export interface MesIa {
  /** "AAAA-MM" no fuso de Brasília. */
  mes: string;
  /** Instante (ms) de 00:00 do dia 1 deste mês em Brasília. */
  inicioMs: number;
  /** Instante (ms) de 00:00 do dia 1 do mês seguinte em Brasília: quando as consultas e a vaga de projetos zeram. */
  renovaEmMs: number;
}

/** Mês de referência (consultas de IA e projetos novos) no instante `agoraMs` (aritmética pura, sem relógio). */
export function mesDeReferenciaIa(agoraMs: number): MesIa {
  const local = agoraMs + DESLOCAMENTO_BRASILIA_MS;
  const [ano, mes] = civilDeDias(Math.floor(local / DIA_MS));
  const proximo = mes === 12 ? [ano + 1, 1] as const : [ano, mes + 1] as const;
  const inicioMs = diasDeCivil(ano, mes, 1) * DIA_MS - DESLOCAMENTO_BRASILIA_MS;
  const renovaEmMs = diasDeCivil(proximo[0], proximo[1], 1) * DIA_MS - DESLOCAMENTO_BRASILIA_MS;
  return { mes: `${String(ano).padStart(4, "0")}-${String(mes).padStart(2, "0")}`, inicioMs, renovaEmMs };
}

/** Limite do mês em décimos (Z38: limite = plano.creditosIa × 10); sem plano (`expirada`), 0. */
export const limiteIaDecimos = (p: Plano | null) => (p === null ? 0 : p.creditosIa * 10);

/** Z48: instante (ms) de 00:00 do dia 1 do mês corrente em Brasília — início da contagem de projetos novos. */
export const inicioDoMesEmBrasilia = (agoraMs: number): number => mesDeReferenciaIa(agoraMs).inicioMs;
