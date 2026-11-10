// Consumidor da outbox (ADR-0012, ADR-0019): despacha as mensagens pendentes, cada uma numa transação sob o RLS da
// empresa dona, junto com a marcação de publicada. Um consumidor por vez (advisory lock de sessão).
import type pg from "pg";
import { comTenant } from "../../adapters/out/db/pool";

export interface Mensagem { tenant_id: string; id: string; assunto: string; dados: Record<string, unknown>; tentativas: number }
/** Tratador de um assunto. Recebe a conexão JÁ sob o RLS da empresa da mensagem. Deve ser idempotente. */
export type Tratador = (t: pg.PoolClient, dados: Record<string, unknown>) => Promise<void>;
interface Registro { warn: (o: object, m: string) => void; error: (o: object, m: string) => void; info: (o: object, m: string) => void }

const TRAVA = "hashtext('esquadro:consumidor-outbox')";

export async function processarOutbox(pool: pg.Pool, tratadores: Record<string, Tratador>, log: Registro, limite = 50): Promise<{ publicadas: number; falhas: number }> {
  const c = await pool.connect();
  let publicadas = 0, falhas = 0;
  try {
    if (!(await c.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock(${TRAVA}) AS ok`)).rows[0]!.ok) return { publicadas, falhas };   // outro consumidor ativo
    try {
      const pendentes = (await c.query<Mensagem>("SELECT * FROM public.outbox_pendentes($1)", [limite])).rows;
      for (const m of pendentes) {
        const tratar = tratadores[m.assunto];
        try {
          await comTenant(pool, m.tenant_id, async (t) => {
            if (tratar) await tratar(t, m.dados);
            else log.warn({ assunto: m.assunto, id: m.id }, "outbox: assunto sem consumidor (marcado como publicado)");
            await t.query("UPDATE public.outbox SET publicado_em = now() WHERE id = $1", [m.id]);
          });
          publicadas++;
        } catch (e) {
          falhas++;
          const msg = e instanceof Error ? e.message.slice(0, 500) : String(e).slice(0, 500);
          await comTenant(pool, m.tenant_id, (t) => t.query("UPDATE public.outbox SET tentativas = tentativas + 1, ultimo_erro = $2 WHERE id = $1", [m.id, msg]))
            .catch(() => undefined);
          (m.tentativas + 1 >= 10 ? log.error : log.warn)({ assunto: m.assunto, id: m.id, tentativas: m.tentativas + 1, erro: msg },
            m.tentativas + 1 >= 10 ? "outbox: mensagem desistida após 10 tentativas (intervenção necessária)" : "outbox: falha ao tratar mensagem");
        }
      }
    } finally {
      await c.query(`SELECT pg_advisory_unlock(${TRAVA})`);
    }
  } finally {
    c.release();
  }
  if (publicadas) log.info({ publicadas }, "outbox: mensagens publicadas");
  return { publicadas, falhas };
}

/** Laço de fundo: a cada `intervaloMs`; um ciclo só por vez; `parar()` espera o ciclo em andamento. */
export function iniciarConsumidor(pool: pg.Pool, tratadores: Record<string, Tratador>, log: Registro, intervaloMs = 5000) {
  let ativo = true;
  let atual: Promise<unknown> = Promise.resolve();
  const timer = setInterval(() => {
    if (!ativo) return;
    atual = atual.then(() => processarOutbox(pool, tratadores, log)).catch((e) => log.error({ err: e }, "outbox: ciclo falhou"));
  }, intervaloMs);
  timer.unref();
  return { async parar() { ativo = false; clearInterval(timer); await atual; } };
}
