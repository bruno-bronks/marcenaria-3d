import pg from "pg";

export function criarPool(url: string, aoErro: (e: Error) => void = (e) => console.error(JSON.stringify({ level: 50, msg: "conexão ociosa do Postgres caiu", erro: e.message }))): pg.Pool {
  const pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, application_name: "projeto-svc" });
  // Sem este listener, um restart do Postgres derrubaria o processo inteiro (evento 'error' não tratado).
  // Com ele, o pool descarta a conexão, o /readyz responde 503 e o serviço volta sozinho quando o banco voltar.
  pool.on("error", aoErro);
  return pool;
}

/**
 * Executa `fn` numa transação com `app.tenant_id` LOCAL (SPEC-007 R6). O valor some no COMMIT/ROLLBACK,
 * então nada vaza para a próxima transação da mesma conexão do pool.
 */
export async function comTenant<T>(pool: pg.Pool, tenantId: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
