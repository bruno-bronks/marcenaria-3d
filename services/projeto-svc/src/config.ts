// Configuração somente por variáveis de ambiente (12-factor), validada na partida.
import { PLANOS_PADRAO, validarPlanos } from "@esquadro/core";
import { tenantDaOrganizacao } from "@esquadro/identidade";
import type { ConfigAssinatura } from "./modulos/assinatura/servico";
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
  /** Desenvolvimento: tenant fixo, sem login. Exclusivo com OIDC. */
  tenantPadrao?: string;
  /** Produção (ADR-0015): access token JWT do Zitadel. */
  oidc?: { issuer: string; audiencia: string };
  /** Planos e assinatura (ADR-0021 §3–4): PLANOS (JSON, opcional), ASSINATURA_CORTESIA (ids de organização do Zitadel), COBRANCA_HABILITADA. */
  assinatura: ConfigAssinatura;
  /** InfiniteTag (sem o $), pública: cria links e confirma pagamentos (ADR-0021 §6). */
  infinitepayHandle: string | null;
}

export function lerConfig(env: Record<string, string | undefined>): Config {
  const porta = Number(env.PORT ?? "8080");
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new Error(`PORT inválida: ${env.PORT}`);
  const nivelLog = (env.LOG_LEVEL ?? "info") as NivelLog;
  if (!NIVEIS.includes(nivelLog)) throw new Error(`LOG_LEVEL inválido: ${env.LOG_LEVEL} (use ${NIVEIS.join(", ")})`);
  if (env.TENANT_PADRAO !== undefined && !UUID.test(env.TENANT_PADRAO)) throw new Error("TENANT_PADRAO precisa ser um UUID");
  const { OIDC_ISSUER: issuer, OIDC_AUDIENCE: audiencia } = env;
  if (!!issuer !== !!audiencia) throw new Error("OIDC_ISSUER e OIDC_AUDIENCE vão juntos");
  if (issuer && !/^https:\/\/[a-z0-9.-]+$/.test(issuer)) throw new Error("OIDC_ISSUER precisa ser https://<domínio>, sem barra no fim");
  if (audiencia && !/^[A-Za-z0-9_-]{1,64}$/.test(audiencia)) throw new Error("OIDC_AUDIENCE inválida");
  if (issuer && env.TENANT_PADRAO) throw new Error("TENANT_PADRAO (sem login) e OIDC são exclusivos");
  let planos = PLANOS_PADRAO;
  if (env.PLANOS?.trim()) {
    let bruto: unknown;
    try { bruto = JSON.parse(env.PLANOS); } catch { throw new Error("PLANOS não é JSON"); }
    planos = validarPlanos(bruto);
  }
  const orgsCortesia = (env.ASSINATURA_CORTESIA ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  for (const o of orgsCortesia) if (!/^[0-9]{1,30}$/.test(o)) throw new Error(`ASSINATURA_CORTESIA: id de organização inválido (${o})`);
  if (![undefined, "", "true", "false"].includes(env.COBRANCA_HABILITADA)) throw new Error("COBRANCA_HABILITADA precisa ser true ou false");
  const handle = env.INFINITEPAY_HANDLE?.trim().replace(/^\$/, "") || null;
  if (handle && !/^[a-z0-9_-]{1,64}$/.test(handle)) throw new Error("INFINITEPAY_HANDLE inválido (a InfiniteTag, sem o $)");
  const urlApp = env.APP_URL?.trim() || null;
  if (urlApp && !/^https:\/\/[a-z0-9.-]+$/.test(urlApp)) throw new Error("APP_URL precisa ser https://<domínio>, sem barra no fim");
  if (env.COBRANCA_HABILITADA === "true" && (!handle || !urlApp)) throw new Error("COBRANCA_HABILITADA=true exige INFINITEPAY_HANDLE e APP_URL");
  return {
    porta,
    host: env.HOST ?? "0.0.0.0",
    nivelLog,
    versao: env.SERVICE_VERSION ?? "0.0.0-dev",
    tempoEncerramentoMs: 20000,
    urlBanco: env.DATABASE_URL,
    urlMigracao: env.MIGRATION_DATABASE_URL,
    tenantPadrao: env.TENANT_PADRAO,
    oidc: issuer && audiencia ? { issuer, audiencia } : undefined,
    assinatura: { planos, cortesia: new Set(orgsCortesia.map(tenantDaOrganizacao)), cobrancaHabilitada: env.COBRANCA_HABILITADA === "true", urlApp },
    infinitepayHandle: handle,
  };
}
