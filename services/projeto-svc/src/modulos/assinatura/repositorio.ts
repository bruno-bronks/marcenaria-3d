// Módulo assinatura (F3.5a, SPEC-007 R9–R11, ADR-0021): fatos da assinatura de cada empresa (RLS).
// O plano efetivo NÃO é guardado: sai de `planoEfetivo` (@esquadro/core) no instante da leitura (Z29).
import type pg from "pg";
import { TESTE_DIAS, DIA_MS, creditar, planoDoIdGravado, type Ciclo, type Plano, type PlanoId } from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";

export interface FatosAssinatura { fimTeste: number; planoPago: PlanoId | null; fimPago: number | null; excluirAoFimDoTeste: boolean }
/** `exclusaoAnunciadaPara`: hora da exclusão no e-mail `exclusao_24h` já aceito pelo provedor (R11b); null = sem aceite. */
export interface FatosComAviso extends FatosAssinatura { exclusaoAnunciadaPara: number | null }

/**
 * Gravado só na criação da assinatura (R9a, F8.2) e nunca mais alterado (Z47; gatilho marca_imutavel da migração 15):
 * a organização do Zitadel (para a remoção no cadastro-svc) e a marca de exclusão ao fim do teste.
 */
export interface MarcaNaCriacao { organizacao: string | null; excluirAoFimDoTeste: boolean }
export const SEM_MARCA: MarcaNaCriacao = { organizacao: null, excluirAoFimDoTeste: false };

/** Insere a assinatura do primeiro acesso (R9a) se ainda não existe; numa conta excluída, o gatilho recusa (EQ410). */
export async function garantirAssinatura(c: pg.PoolClient, tenant: string, agora: number, marca: MarcaNaCriacao): Promise<void> {
  await c.query(`INSERT INTO assinatura.assinatura (tenant_id, fim_teste, organizacao, excluir_ao_fim_do_teste) VALUES ($1, $2, $3, $4)
    ON CONFLICT (tenant_id) DO NOTHING`, [tenant, new Date(agora + TESTE_DIAS * DIA_MS), marca.organizacao, marca.excluirAoFimDoTeste]);
}

/** Chave da trava consultiva "pagamento em confirmação" da empresa; a função de exclusão usa a mesma (migração 15). */
export const chaveTravaPagamento = (tenant: string) => `esquadro:pagamento:${tenant}`;

export interface Cobranca { id: string; plano: PlanoId; ciclo: Ciclo; valor: number; url: string; criadaEm: string; creditada: boolean }
export interface DadosCredito {
  cobrancaId: string; transacao: string; slug: string; valorPago: number; metodo: string | null; parcelas: number | null;
  origem: "webhook" | "retorno"; agora: number; planos: readonly Plano[];
}
export type ResultadoCredito = "creditada" | "ja_creditada" | "transacao_reutilizada";

/** Janela em que um link pendente é reaproveitado (R10). */
export const REAPROVEITAR_LINK_MS = 7 * DIA_MS;

export interface RepositorioAssinatura {
  /** Lê a assinatura; sem linha, cria com o teste de 7 dias a partir de `agora` (R9a) e a marca dada (F8.2; padrão: sem marca). */
  obterOuCriar(tenant: string, agora: number, marca?: MarcaNaCriacao): Promise<FatosComAviso>;
  /** Link mais recente ainda não creditado e com menos de 7 dias (filtrado por plano e ciclo, se informados). */
  cobrancaPendente(tenant: string, agora: number, filtro?: { plano: PlanoId; ciclo: Ciclo }): Promise<Cobranca | null>;
  /** `criadaEm`: do mesmo relógio que `cobrancaPendente` usa (nunca o `now()` do banco: dois relógios divergem). */
  gravarCobranca(tenant: string, c: { id: string; plano: PlanoId; ciclo: Ciclo; valor: number; url: string; criadaEm: number }): Promise<Cobranca>;
  obterCobranca(tenant: string, id: string): Promise<Cobranca | null>;
  /** Sem empresa definida (webhook): a empresa dona da cobrança, ou null. */
  empresaDaCobranca(id: string): Promise<string | null>;
  /** Z30: registra o crédito e estende a assinatura na MESMA transação; repetição não muda nada. */
  creditar(tenant: string, d: DadosCredito): Promise<ResultadoCredito>;
  /**
   * F8.2: segura a trava compartilhada "pagamento em confirmação" da empresa enquanto `fn` roda (consulta à InfinitePay
   * e crédito). A rotina de exclusão pula a empresa enquanto a trava existir: o pagamento vence a exclusão.
   */
  comTravaDePagamento?<T>(tenant: string, fn: () => Promise<T>): Promise<T>;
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

/**
 * Confirmações com a trava ao mesmo tempo, por réplica. Cada uma segura uma conexão durante a consulta à InfinitePay e
 * usa outra para creditar: sem teto, 5 confirmações juntas esgotariam o pool (max 5) e parariam a API inteira.
 */
const CONFIRMACOES_SIMULTANEAS = 2;

function criarFila(maximo: number) {
  let ativos = 0;
  const espera: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (ativos >= maximo) await new Promise<void>((r) => espera.push(r));   // a vaga passa direto para quem espera
    else ativos++;
    try { return await fn(); }
    finally {
      const proximo = espera.shift();
      if (proximo) proximo(); else ativos--;
    }
  };
}

export function criarRepositorioAssinatura(pool: pg.Pool): RepositorioAssinatura {
  const naFila = criarFila(CONFIRMACOES_SIMULTANEAS);
  return {
    obterOuCriar: (tenant, agora, marca = SEM_MARCA) => comTenant(pool, tenant, async (c) => {
      // ON CONFLICT: dois primeiros acessos simultâneos criam uma linha só, e os dois leem a mesma.
      await garantirAssinatura(c, tenant, agora, marca);
      const { rows } = await c.query<Linha & { anunciada_para: Date | null }>(`SELECT ${COLUNAS_ASSINATURA},
        (SELECT v.anunciada_para FROM assinatura.aviso_exclusao v WHERE v.tipo = 'exclusao_24h') AS anunciada_para FROM assinatura.assinatura`);
      return { ...daLinha(rows[0]!), exclusaoAnunciadaPara: rows[0]!.anunciada_para?.getTime() ?? null };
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

    comTravaDePagamento: (tenant, fn) => naFila(async () => {
      // Conexão própria, fora de transação: a trava de sessão dura a confirmação inteira (inclusive a consulta HTTP).
      const c = await pool.connect();
      let descartar = true;   // conexão com trava de sessão presa nunca volta ao pool
      try {
        await c.query("SELECT pg_advisory_lock_shared(hashtextextended($1, 0))", [chaveTravaPagamento(tenant)]);
        try { return await fn(); }
        finally {
          await c.query("SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))", [chaveTravaPagamento(tenant)])
            .then(() => { descartar = false; }, () => undefined);
        }
      } finally {
        c.release(descartar);
      }
    }),
  };
}
