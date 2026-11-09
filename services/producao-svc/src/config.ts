// Configuração somente por variáveis de ambiente (12-factor), validada na partida.
const NIVEIS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type NivelLog = (typeof NIVEIS)[number];

export interface Config {
  porta: number;
  host: string;
  nivelLog: NivelLog;
  versao: string;
  oidc: { issuer: string; audiencia: string };
  upstreamProjeto: string;
  /** Origem pública do editor (URLs dos QR codes das etiquetas). */
  appUrl: string;
}

const URL_SEGURA = /^https:\/\/[a-z0-9.-]+(:\d+)?$/;

export function lerConfig(env: Record<string, string | undefined>): Config {
  const obrigatoria = (n: string) => {
    const v = env[n];
    if (!v) throw new Error(`variável obrigatória ausente: ${n}`);
    return v;
  };
  const porta = Number(env.PORT ?? "8080");
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new Error(`PORT inválida: ${env.PORT}`);
  const nivelLog = (env.LOG_LEVEL ?? "info") as NivelLog;
  if (!NIVEIS.includes(nivelLog)) throw new Error(`LOG_LEVEL inválido: ${env.LOG_LEVEL}`);
  const issuer = obrigatoria("OIDC_ISSUER");
  const appUrl = obrigatoria("APP_URL");
  for (const [n, v] of [["OIDC_ISSUER", issuer], ["APP_URL", appUrl]] as const) {
    if (!URL_SEGURA.test(v)) throw new Error(`${n} precisa ser https://<domínio>, sem barra no fim`);
  }
  const audiencia = obrigatoria("OIDC_AUDIENCE");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(audiencia)) throw new Error("OIDC_AUDIENCE inválida");
  return {
    porta,
    host: env.HOST ?? "0.0.0.0",
    nivelLog,
    versao: env.SERVICE_VERSION ?? "0.0.0-dev",
    oidc: { issuer, audiencia },
    upstreamProjeto: env.UPSTREAM_PROJETO ?? "http://projeto-svc",
    appUrl,
  };
}
