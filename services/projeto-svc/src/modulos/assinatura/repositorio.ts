// Módulo assinatura (F3.5a, SPEC-007 R9–R11, ADR-0021): fatos da assinatura de cada empresa (RLS).
// O plano efetivo NÃO é guardado: sai de `planoEfetivo` (@esquadro/core) no instante da leitura (Z29).
import type pg from "pg";
import { TESTE_DIAS, DIA_MS, creditar, planoDoIdGravado, type Ciclo, type Plano, type PlanoId } from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";

export interface FatosAssinatura { fimTeste: number; planoPago: PlanoId | null; fimPago: number | null; excluirAoFimDoTeste: boolean }

export interface Cobranca { id: string; plano: PlanoId; ciclo: Ciclo; valor: number; url: string; criadaEm: string; creditada: boolean }
export interface DadosCredito {
  cobrancaId: string; transacao: string; slug: string; valorPago: number; metodo: string | null; parcelas: number | null;
  origem: "webhook" | "retorno"; agora: number; planos: readonly Plano[];
}
export type ResultadoCredito = "creditada" | "ja_creditada" | "transacao_reutilizada";

/** Janela em que um link pendente é reaproveitado (R10). */
export const REAPROVEITAR_LINK_MS = 7 * DIA_MS;

export interface RepositorioAssinatura {
  /** Lê a assinatura; sem linha, cria com o teste de 7 dias a partir de `agora` (R9a). A marca de exclusão nasce false (F8.2). */
  obterOuCriar(tenant: string, agora: number): Promise<FatosAssinatura>;
  /** Link mais recente ainda não creditado e com menos de 7 dias (filtrado por plano e ciclo, se informados). */
  cobrancaPendente(tenant: string, agora: number, filtro?: { plano: PlanoId; ciclo: Ciclo }): Promise<Cobranca | null>;
  /** `criadaEm`: do mesmo relógio que `cobrancaPendente` usa (nunca o `now()` do banco: dois relógios divergem). */
  gravarCobranca(tenant: string, c: { id: string; plano: PlanoId; ciclo: Ciclo; valor: number; url: string; criadaEm: number }): Promise<Cobranca>;
  obterCobranca(tenant: string, id: string): Promise<Cobranca | null>;
  /** Sem empresa definida (webhook): a empresa dona da cobrança, ou null. */
  empresaDaCobranca(id: string): Promise<string | null>;
  /** Z30: registra o crédito e estende a assinatura na MESMA transação; repetição não muda nada. */
  creditar(tenant: string, d: DadosCredito): Promise<ResultadoCredito>;
}

interface LinhaCobranca { id: string; plano: string; ciclo: Ciclo; valor: number; url: string; criada_em: Date; creditada: boolean }
/** Ids antigos (oficina, industria) mapeados na leitura (ADR-0031 §1); a migração 14 já trocou os gravados. */
function planoDaCobranca(id: string): PlanoId {
  const p = planoDoIdGravado(id);
  if (!p) throw new Error(`cobrança com plano desconhecido: ${id}`);
  return p;
}
const daCobranca = (l: LinhaCobranca): Cobranca =>
  ({ id: l.id, plano: planoDaCobranca(l.plano), ciclo: l.ciclo, valor: l.valor, url: l.url, criadaEm: l.criada_em.toISOString(), creditada: l.creditada });
const SELECAO_COBRANCA = `SELECT c.id, c.plano, c.ciclo, c.valor, c.url, c.criada_em, (k.cobranca_id IS NOT NULL) AS creditada
  FROM assinatura.cobranca c LEFT JOIN assinatura.credito k ON k.cobranca_id = c.id`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Transação já usada por outra cobrança (UNIQUE de assinatura.credito.transacao): desfaz tudo. */
class TransacaoReutilizada extends Error {}

interface Linha { fim_teste: Date; plano_pago: string | null; fim_pago: Date | null; excluir_ao_fim_do_teste: boolean }
/** Plano pago com ids antigos mapeados (oficina → prata, industria → ouro; inicial/desconhecido → sem plano pago). */
const daLinha = (l: Linha): FatosAssinatura => {
  const planoPago = planoDoIdGravado(l.plano_pago);
  return {
    fimTeste: l.fim_teste.getTime(),
    planoPago,
    fimPago: planoPago === null ? null : l.fim_pago?.getTime() ?? null,
    excluirAoFimDoTeste: l.excluir_ao_fim_do_teste,
  };
};
const COLUNAS_ASSINATURA = "fim_teste, plano_pago, fim_pago, excluir_ao_fim_do_teste";

export function criarRepositorioAssinatura(pool: pg.Pool): RepositorioAssinatura {
  return {
    obterOuCriar: (tenant, agora) => comTenant(pool, tenant, async (c) => {
      // ON CONFLICT: dois primeiros acessos simultâneos criam uma linha só, e os dois leem a mesma.
      await c.query("INSERT INTO assinatura.assinatura (tenant_id, fim_teste) VALUES ($1, $2) ON CONFLICT (tenant_id) DO NOTHING",
        [tenant, new Date(agora + TESTE_DIAS * DIA_MS)]);
      const { rows } = await c.query<Linha>(`SELECT ${COLUNAS_ASSINATURA} FROM assinatura.assinatura`);
      return daLinha(rows[0]!);
    }),

    cobrancaPendente: (tenant, agora, filtro) => comTenant(pool, tenant, async (c) => {
      const { rows } = await c.query<LinhaCobranca>(
        `${SELECAO_COBRANCA} WHERE k.cobranca_id IS NULL AND c.criada_em > $1 AND ($2::text IS NULL OR (c.plano = $2 AND c.ciclo = $3))
         ORDER BY c.criada_em DESC LIMIT 1`, [new Date(agora - REAPROVEITAR_LINK_MS), filtro?.plano ?? null, filtro?.ciclo ?? null]);
      return rows[0] ? daCobranca(rows[0]) : null;
    }),

    gravarCobranca: (tenant, k) => comTenant(pool, tenant, async (c) => {
      await c.query("INSERT INTO assinatura.cobranca (id, tenant_id, plano, ciclo, valor, url, criada_em) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [k.id, tenant, k.plano, k.ciclo, k.valor, k.url, new Date(k.criadaEm)]);
      return daCobranca((await c.query<LinhaCobranca>(`${SELECAO_COBRANCA} WHERE c.id = $1`, [k.id])).rows[0]!);
    }),

    obterCobranca: (tenant, id) => comTenant(pool, tenant, async (c) => {
      if (!UUID.test(id)) return null;
      const { rows } = await c.query<LinhaCobranca>(`${SELECAO_COBRANCA} WHERE c.id = $1`, [id]);
      return rows[0] ? daCobranca(rows[0]) : null;
    }),

    empresaDaCobranca: async (id) => {
      if (!UUID.test(id)) return null;
      const r = await pool.query<{ t: string | null }>("SELECT assinatura.empresa_da_cobranca($1) AS t", [id]);
      return r.rows[0]?.t ?? null;
    },

    creditar: async (tenant, d) => {
      try {
        return await comTenant(pool, tenant, async (c): Promise<ResultadoCredito> => {
          // Serializa os créditos da empresa (webhook e retorno chegando juntos).
          const a = (await c.query<Linha>(`SELECT ${COLUNAS_ASSINATURA} FROM assinatura.assinatura FOR UPDATE`)).rows[0];
          if (!a) throw new Error("assinatura inexistente para uma cobrança");
          const k = (await c.query<LinhaCobranca>(`${SELECAO_COBRANCA} WHERE c.id = $1`, [d.cobrancaId])).rows[0];
          if (!k) throw new Error("cobrança inexistente");
          if (k.creditada) return "ja_creditada";
          const antes = daLinha(a);
          const depois = creditar({ cortesia: false, ...antes }, planoDaCobranca(k.plano), k.ciclo, d.agora, d.planos);
          try {
            await c.query(`INSERT INTO assinatura.credito (cobranca_id, tenant_id, transacao, slug, valor_pago, metodo, parcelas, origem, fim_pago_antes, fim_pago_depois)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
              [d.cobrancaId, tenant, d.transacao, d.slug, d.valorPago, d.metodo, d.parcelas, d.origem,
                antes.fimPago === null ? null : new Date(antes.fimPago), new Date(depois.fimPago!)]);
          } catch (e) {
            if ((e as { code?: string; constraint?: string }).code === "23505" && /transacao/.test((e as { constraint?: string }).constraint ?? "")) throw new TransacaoReutilizada();
            throw e;
          }
          await c.query("UPDATE assinatura.assinatura SET plano_pago = $1, fim_pago = $2, atualizada_em = now()", [depois.planoPago, new Date(depois.fimPago!)]);
          return "creditada";
        });
      } catch (e) {
        if (e instanceof TransacaoReutilizada) return "transacao_reutilizada";
        throw e;
      }
    },
  };
}
