// Configuração somente por variáveis de ambiente (12-factor), validada na partida.
const NIVEIS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type NivelLog = (typeof NIVEIS)[number];

export interface Config {
  porta: number;
  host: string;
  nivelLog: NivelLog;
  versao: string;
  /** Origem pública do editor (cookies, redirecionamentos e checagem de Origin). */
  appUrl: string;
  oidc: { issuer: string; projetoId: string; clientId: string; clientSecret: string };
  /** Chaves AES-256 da sessão: a primeira cifra; as demais só decifram (rotação sem derrubar sessões). */
  chavesSessao: Buffer[];
  /** Serviços dentro do cluster. */
  upstreamProjeto: string;
  upstreamProducao: string;
  /** Autocadastro (ADR-0020): o único serviço com credencial administrativa do IdP. */
  upstreamCadastro: string;
  /** Assistente de IA (ADR-0023): /v1/ia/*. */
  upstreamIa: string;
  /** Duração máxima de uma sessão, mesmo com refresh (SPEC-007). */
  sessaoMaximaS: number;
}

const URL_SEGURA = /^https:\/\/[a-z0-9.-]+(:\d+)?$/;
const URL_LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;   // só testes e desenvolvimento

function chave(nome: string, valor: string): Buffer {
  const b = Buffer.from(valor, "base64url");
  if (b.length !== 32) throw new Error(`${nome} precisa ter 32 bytes em base64url (openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')`);
  return b;
}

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

  const appUrl = obrigatoria("APP_URL");
  const issuer = obrigatoria("ZITADEL_ISSUER");
  for (const [n, v] of [["APP_URL", appUrl], ["ZITADEL_ISSUER", issuer]] as const) {
    if (!URL_SEGURA.test(v) && !URL_LOCAL.test(v)) throw new Error(`${n} precisa ser https://<domínio>, sem barra no fim`);
  }
  const projetoId = obrigatoria("ZITADEL_PROJECT_ID");
  if (!/^\d{1,32}$/.test(projetoId)) throw new Error("ZITADEL_PROJECT_ID inválido");

  const chavesSessao = [chave("SESSION_KEY", obrigatoria("SESSION_KEY"))];
  if (env.SESSION_KEY_ANTERIOR) chavesSessao.push(chave("SESSION_KEY_ANTERIOR", env.SESSION_KEY_ANTERIOR));

  return {
    porta,
    host: env.HOST ?? "0.0.0.0",
    nivelLog,
    versao: env.SERVICE_VERSION ?? "0.0.0-dev",
    appUrl,
    oidc: { issuer, projetoId, clientId: obrigatoria("OIDC_CLIENT_ID"), clientSecret: obrigatoria("OIDC_CLIENT_SECRET") },
    chavesSessao,
    upstreamProjeto: env.UPSTREAM_PROJETO ?? "http://projeto-svc",
    upstreamProducao: env.UPSTREAM_PRODUCAO ?? "http://producao-svc",
    upstreamCadastro: env.UPSTREAM_CADASTRO ?? "http://cadastro-svc",
    upstreamIa: env.UPSTREAM_IA ?? "http://ia-svc",
    sessaoMaximaS: Number(env.SESSAO_MAXIMA_S ?? 7 * 24 * 3600),
  };
}
