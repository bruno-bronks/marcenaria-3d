// Consultas de IA por plano (SPEC-006 R6 v1.8, Z38, ADR-0023 §6, ADR-0031 §2). Tudo em DÉCIMOS de consulta (inteiros):
// toda ação vale 10 décimos (1 consulta). Sem plano (situação expirada), não há consulta: o débito é recusado (PLANO_EXPIRADO).
// O limite vem do plano efetivo no instante (Z29); o débito acontece numa transação com a linha da assinatura travada
// (FOR UPDATE), então débitos concorrentes da mesma empresa são serializados e a soma do mês nunca passa do limite.
import type pg from "pg";
import {
  CUSTO_IA_DECIMOS, limiteIaDecimos, mesDeReferenciaIa, planoDoIdGravado, planoEfetivo, planoPorId,
  type PlanoId, type TipoUsoIa,
} from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";
import { marcaNaCriacao, type ConfigAssinatura } from "./servico";
import { garantirAssinatura } from "./repositorio";

export interface SaldoIa {
  /** null = situação expirada (sem plano, limite 0). */
  plano: PlanoId | null;
  /** O plano efetivo veio de um pagamento (para o texto do PLANO_EXPIRADO). */
  jaPagou: boolean;
  /** Décimos de crédito. */
  limite: number;
  usados: number;
  restantes: number;
  /** Instante (ms) em que os créditos zeram: 00:00 do dia 1 do próximo mês em Brasília. */
  renovaEm: number;
}

export type ResultadoDebito =
  | { resultado: "debitado"; saldo: SaldoIa }
  | { resultado: "repetido"; saldo: SaldoIa }
  | { resultado: "sem_saldo"; saldo: SaldoIa }
  | { resultado: "expirado"; saldo: SaldoIa };

interface LinhaAssinatura { fim_teste: Date; plano_pago: string | null; fim_pago: Date | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function criarServicoCreditosIa({ pool, config, agora = Date.now }: {
  pool: pg.Pool; config: Pick<ConfigAssinatura, "planos" | "cortesia" | "termosExclusaoDesde">; agora?: () => number;
}) {
  /** Dentro da transação da empresa: garante a linha da assinatura (R9a), opcionalmente trava, e calcula o saldo do mês. */
  async function saldoNaTransacao(c: pg.PoolClient, tenant: string, t: number, travar: boolean, organizacao?: string): Promise<SaldoIa & { mes: string }> {
    await garantirAssinatura(c, tenant, t, marcaNaCriacao(config, tenant, organizacao, t));
    const a = (await c.query<LinhaAssinatura>(`SELECT fim_teste, plano_pago, fim_pago FROM assinatura.assinatura${travar ? " FOR UPDATE" : ""}`)).rows[0]!;
    const planoPago = planoDoIdGravado(a.plano_pago);   // ids antigos mapeados (ADR-0031 §1)
    const efetivo = planoEfetivo({ cortesia: config.cortesia.has(tenant), fimTeste: a.fim_teste.getTime(), planoPago, fimPago: planoPago === null ? null : a.fim_pago?.getTime() ?? null }, t);
    const limite = limiteIaDecimos(efetivo.plano === null ? null : planoPorId(config.planos, efetivo.plano));
    const m = mesDeReferenciaIa(t);
    const usados = (await c.query<{ n: number }>(
      "SELECT coalesce(sum(decimos), 0)::int AS n FROM assinatura.consumo_ia WHERE mes = $1 AND estornado_em IS NULL", [m.mes])).rows[0]!.n;
    return { plano: efetivo.plano, jaPagou: planoPago !== null, limite, usados, restantes: Math.max(0, limite - usados), renovaEm: m.renovaEmMs, mes: m.mes };
  }
  const semMes = ({ mes: _m, ...s }: SaldoIa & { mes: string }): SaldoIa => s;

  return {
    /** Saldo do mês corrente (Brasília). */
    saldo: (tenant: string, organizacao?: string) => comTenant(pool, tenant, async (c) => semMes(await saldoNaTransacao(c, tenant, agora(), false, organizacao))),

    /**
     * Z38 / Debitar: execução já registrada → repetição (nada muda); sem plano → expirado; sem saldo → recusa (nada muda);
     * senão registra.
     * Tudo numa transação com a assinatura da empresa travada.
     */
    debitar: (tenant: string, execucaoId: string, tipo: TipoUsoIa, organizacao?: string): Promise<ResultadoDebito> => comTenant(pool, tenant, async (c) => {
      const t = agora();
      const s = await saldoNaTransacao(c, tenant, t, true, organizacao);
      const ja = await c.query("SELECT 1 FROM assinatura.consumo_ia WHERE execucao_id = $1", [execucaoId]);
      if (ja.rowCount) return { resultado: "repetido", saldo: semMes(s) };
      if (s.plano === null) return { resultado: "expirado", saldo: semMes(s) };
      const custo = CUSTO_IA_DECIMOS[tipo];
      if (s.usados + custo > s.limite) return { resultado: "sem_saldo", saldo: semMes(s) };
      await c.query("INSERT INTO assinatura.consumo_ia (tenant_id, execucao_id, tipo, decimos, mes, criado_em) VALUES ($1, $2, $3, $4, $5, $6)",
        [tenant, execucaoId, tipo, custo, s.mes, new Date(t)]);
      const usados = s.usados + custo;
      return { resultado: "debitado", saldo: { ...semMes(s), usados, restantes: Math.max(0, s.limite - usados) } };
    }),

    /** Estorno (o modelo falhou ou recusou): idempotente; execução inexistente ou de outra empresa não muda nada (RLS). */
    /** `soTipo`: estorna só se o débito for desse tipo (a produção só estorna perguntas). */
    estornar: async (tenant: string, execucaoId: string, soTipo?: TipoUsoIa): Promise<void> => {
      if (!UUID.test(execucaoId)) return;
      await comTenant(pool, tenant, (c) =>
        c.query("UPDATE assinatura.consumo_ia SET estornado_em = $2 WHERE execucao_id = $1 AND estornado_em IS NULL AND ($3::text IS NULL OR tipo = $3)",
          [execucaoId, new Date(agora()), soTipo ?? null]));
    },
  };
}

export type ServicoCreditosIa = ReturnType<typeof criarServicoCreditosIa>;
