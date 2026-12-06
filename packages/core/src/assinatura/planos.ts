// Planos e assinatura (SPEC-007 R9–R11, Z29–Z31, ADR-0021). Funções puras: o plano efetivo é calculado no instante
// da leitura, sem job que mude status. O mesmo código roda no projeto-svc e no editor.

export const IDS_PLANO = ["inicial", "oficina", "industria"] as const;
export type PlanoId = (typeof IDS_PLANO)[number];
export type Ciclo = "mensal" | "anual";
export type Situacao = "cortesia" | "ativa" | "carencia" | "teste" | "gratuita";

export interface Plano {
  id: PlanoId;
  nome: string;
  /** Centavos por mês (0 = grátis). */
  mensal: number;
  /** Centavos pelo ano; null = sem ciclo anual. */
  anual: number | null;
  /** null = sem limite. */
  usuarios: number | null;
  projetosAtivos: number | null;
  /** Créditos de IA por mês (SPEC-006 R6); 0 = sem IA. */
  creditosIa: number;
}

/** R9: valores PROVISÓRIOS (a cobrança só abre com os definitivos). Anual = 10 mensalidades. */
export const PLANOS_PADRAO: readonly Plano[] = [
  { id: "inicial", nome: "Inicial", mensal: 0, anual: null, usuarios: 1, projetosAtivos: 3, creditosIa: 5 },
  { id: "oficina", nome: "Oficina", mensal: 14_900, anual: 149_000, usuarios: 5, projetosAtivos: 50, creditosIa: 60 },
  { id: "industria", nome: "Indústria", mensal: 39_900, anual: 399_000, usuarios: 20, projetosAtivos: null, creditosIa: 250 },
];

export const DIA_MS = 86_400_000;
export const TESTE_DIAS = 14;
export const CARENCIA_DIAS = 7;
/** R11: avisos ao dono. */
export const AVISO_TESTE_DIAS = 3;
export const AVISO_VENCIMENTO_DIAS = 7;
/** Valor mínimo de um link da InfinitePay (R$ 1,00). */
export const VALOR_MINIMO = 100;

/** Fatos guardados (o resto é calculado). Instantes em ms desde a época. */
export interface Assinatura {
  cortesia: boolean;
  fimTeste: number;
  planoPago: PlanoId | null;
  fimPago: number | null;
}

export interface Efetivo { plano: PlanoId; situacao: Situacao; fimCarencia: number | null }

/** Z29 — função total de (assinatura, agora). Ordem de R9b. */
export function planoEfetivo(a: Assinatura, agora: number): Efetivo {
  if (a.cortesia) return { plano: "industria", situacao: "cortesia", fimCarencia: null };
  if (a.fimPago !== null && a.planoPago !== null) {
    const fimCarencia = a.fimPago + CARENCIA_DIAS * DIA_MS;
    if (agora <= a.fimPago) return { plano: a.planoPago, situacao: "ativa", fimCarencia };
    if (agora <= fimCarencia) return { plano: a.planoPago, situacao: "carencia", fimCarencia };
  }
  if (agora < a.fimTeste) return { plano: "oficina", situacao: "teste", fimCarencia: null };
  return { plano: "inicial", situacao: "gratuita", fimCarencia: null };
}

export type Aviso = { tipo: "teste_acabando" | "vencimento_proximo" | "carencia"; ate: number } | null;

/** R11: o que avisar ao dono agora. */
export function avisoDaAssinatura(a: Assinatura, agora: number): Aviso {
  const e = planoEfetivo(a, agora);
  if (e.situacao === "carencia") return { tipo: "carencia", ate: e.fimCarencia! };
  if (e.situacao === "ativa" && a.fimPago! - agora <= AVISO_VENCIMENTO_DIAS * DIA_MS) return { tipo: "vencimento_proximo", ate: a.fimPago! };
  if (e.situacao === "teste" && a.fimTeste - agora <= AVISO_TESTE_DIAS * DIA_MS) return { tipo: "teste_acabando", ate: a.fimTeste };
  return null;
}

/** Assinatura nova (R9a): 14 dias de teste a partir de agora. */
export const novaAssinatura = (agora: number, cortesia = false): Assinatura =>
  ({ cortesia, fimTeste: agora + TESTE_DIAS * DIA_MS, planoPago: null, fimPago: null });

export function planoPorId(planos: readonly Plano[], id: PlanoId): Plano {
  const p = planos.find((x) => x.id === id);
  if (!p) throw new Error(`plano desconhecido: ${id}`);
  return p;
}

/** Cabe mais um? (Z, PodeCrescer) — `null` = sem limite. */
export const podeCrescer = (limite: number | null, emUso: number) => limite === null || emUso < limite;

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

/** Valor de uma cobrança em centavos; null = combinação inexistente (plano grátis ou sem anual). */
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
    if (!inteiroOuNulo(p.usuarios, 1) || !inteiroOuNulo(p.projetosAtivos, 1)) throw new Error(`PLANOS: ${p.id} com limite inválido`);
    if (!Number.isInteger(p.creditosIa) || (p.creditosIa as number) < 0) throw new Error(`PLANOS: ${p.id} com creditosIa inválido`);
    return {
      id: p.id as PlanoId, nome: p.nome.trim(), mensal: p.mensal as number, anual: p.anual as number | null,
      usuarios: p.usuarios as number | null, projetosAtivos: p.projetosAtivos as number | null, creditosIa: p.creditosIa as number,
    };
  });
  for (const id of IDS_PLANO) if (lista.filter((p) => p.id === id).length !== 1) throw new Error(`PLANOS: ${id} precisa aparecer uma vez`);
  if (planoPorId(lista, "inicial").mensal !== 0) throw new Error("PLANOS: o inicial é grátis");
  for (const id of ["oficina", "industria"] as const) if (planoPorId(lista, id).mensal < VALOR_MINIMO) throw new Error(`PLANOS: ${id} precisa custar pelo menos R$ 1,00`);
  return IDS_PLANO.map((id) => planoPorId(lista, id));
}

// Créditos de IA (SPEC-006 R6, Z38, ADR-0023 §6). Valores em DÉCIMOS de crédito, sempre inteiros.

/** Custo de cada uso em décimos de crédito: geração e revisão valem 1 crédito; pergunta e sugestão de item
 *  de catálogo (SPEC-006 R26, ADR-0027), 0,2; rascunho por fotos (SPEC-006 R27, ADR-0028), 2 (provisório). */
export const CUSTO_IA_DECIMOS = { geracao: 10, revisao: 10, pergunta: 2, sugestao: 2, rascunho: 20 } as const;
export type TipoUsoIa = keyof typeof CUSTO_IA_DECIMOS;
export const TIPOS_USO_IA = Object.keys(CUSTO_IA_DECIMOS) as readonly TipoUsoIa[];

/** Brasília: UTC−3 fixo (sem horário de verão desde 2019). */
export const DESLOCAMENTO_BRASILIA_MS = -3 * 3_600_000;

export interface MesIa {
  /** "AAAA-MM" no fuso de Brasília. */
  mes: string;
  /** Instante (ms) de 00:00 do dia 1 deste mês em Brasília. */
  inicioMs: number;
  /** Instante (ms) de 00:00 do dia 1 do mês seguinte em Brasília: quando os créditos zeram. */
  renovaEmMs: number;
}

/** Mês de referência dos créditos de IA no instante `agoraMs` (aritmética pura, sem relógio). */
export function mesDeReferenciaIa(agoraMs: number): MesIa {
  const local = agoraMs + DESLOCAMENTO_BRASILIA_MS;
  const [ano, mes] = civilDeDias(Math.floor(local / DIA_MS));
  const proximo = mes === 12 ? [ano + 1, 1] as const : [ano, mes + 1] as const;
  const inicioMs = diasDeCivil(ano, mes, 1) * DIA_MS - DESLOCAMENTO_BRASILIA_MS;
  const renovaEmMs = diasDeCivil(proximo[0], proximo[1], 1) * DIA_MS - DESLOCAMENTO_BRASILIA_MS;
  return { mes: `${String(ano).padStart(4, "0")}-${String(mes).padStart(2, "0")}`, inicioMs, renovaEmMs };
}

/** Limite do mês em décimos (Z38: limite = plano.creditosIa × 10). */
export const limiteIaDecimos = (p: Plano) => p.creditosIa * 10;
