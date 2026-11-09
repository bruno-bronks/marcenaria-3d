import pg from "pg";
import { MIGRACOES, type Migracao } from "./migracoes";

const TRAVA = 0x45535155; // "ESQU": uma réplica migra por vez

/** Aplica as migrações pendentes, cada uma na sua transação, sob trava consultiva. Idempotente. */
export async function migrar(urlDono: string, migracoes: readonly Migracao[] = MIGRACOES): Promise<{ aplicadas: number[] }> {
  const c = new pg.Client({ connectionString: urlDono, application_name: "projeto-svc-migracao" });
  await c.connect();
  const aplicadas: number[] = [];
  try {
    await c.query("SELECT pg_advisory_lock($1)", [TRAVA]);
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migracoes (
      versao integer PRIMARY KEY, nome text NOT NULL, aplicada_em timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await c.query<{ versao: number }>("SELECT versao FROM schema_migracoes");
    const feitas = new Set(rows.map((r) => r.versao));
    for (const m of [...migracoes].sort((a, b) => a.versao - b.versao)) {
      if (feitas.has(m.versao)) continue;
      await c.query("BEGIN");
      try {
        await c.query(m.sql);
        await c.query("INSERT INTO schema_migracoes (versao, nome) VALUES ($1, $2)", [m.versao, m.nome]);
        await c.query("COMMIT");
        aplicadas.push(m.versao);
      } catch (e) {
        await c.query("ROLLBACK");
        throw new Error(`migração ${m.versao} (${m.nome}) falhou: ${(e as Error).message}`);
      }
    }
  } finally {
    await c.query("SELECT pg_advisory_unlock($1)", [TRAVA]).catch(() => {});
    await c.end();
  }
  return { aplicadas };
}
