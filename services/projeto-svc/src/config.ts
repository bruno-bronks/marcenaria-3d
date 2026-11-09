// Configuração somente por variáveis de ambiente (12-factor), validada na partida.
const NIVEIS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type NivelLog = (typeof NIVEIS)[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface Config {
  porta: number;
  host: string;
  nivelLog: NivelLog;
  versao: string;
  /** Tempo máximo para drenar conexões no SIGTERM (servicos.md §5: ≤ 20 s). */
  tempoEncerramentoMs: number;
  /** Postgres: papel da aplicação (sem BYPASSRLS) e papel dono (migrações) — ADR-0014. */
  urlBanco?: string;
  urlMigracao?: string;
  /** Tenant único até a F2.3 (login com Zitadel). */
  tenantPadrao?: string;
}

export function lerConfig(env: Record<string, string | undefined>): Config {
  const porta = Number(env.PORT ?? "8080");
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new Error(`PORT inválida: ${env.PORT}`);
  const nivelLog = (env.LOG_LEVEL ?? "info") as NivelLog;
  if (!NIVEIS.includes(nivelLog)) throw new Error(`LOG_LEVEL inválido: ${env.LOG_LEVEL} (use ${NIVEIS.join(", ")})`);
  if (env.TENANT_PADRAO !== undefined && !UUID.test(env.TENANT_PADRAO)) throw new Error("TENANT_PADRAO precisa ser um UUID");
  return {
    porta,
    host: env.HOST ?? "0.0.0.0",
    nivelLog,
    versao: env.SERVICE_VERSION ?? "0.0.0-dev",
    tempoEncerramentoMs: 20000,
    urlBanco: env.DATABASE_URL,
    urlMigracao: env.MIGRATION_DATABASE_URL,
    tenantPadrao: env.TENANT_PADRAO,
  };
}
