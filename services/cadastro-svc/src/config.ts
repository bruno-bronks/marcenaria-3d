// Configuração somente por variáveis de ambiente (12-factor).
// Diferente dos outros serviços, configuração de cadastro ausente NÃO derruba o processo: o serviço sobe, /healthz
// responde, /readyz falha e POST /v1/cadastro responde 503. Nunca aceita um cadastro sem poder verificá-lo.
import { createPrivateKey, type KeyObject } from "node:crypto";
import type { Remetente } from "./adapters/out/brevo";

const NIVEIS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type NivelLog = (typeof NIVEIS)[number];

/** Chave JSON de usuário de máquina do Zitadel ({ type, keyId, key, userId }); a chave privada nunca sai daqui. */
export interface ChaveZitadel {
  keyId: string;
  userId: string;
  chavePrivada: KeyObject;
}

export interface ConfigCadastro {
  /** Origem do Zitadel, sem barra no fim (é também o `iss` dos tokens e o `aud` da asserção JWT). */
  zitadelUrl: string;
  projetoId: string;
  /** Organização dona do projeto Esquadro: a compensação NUNCA a remove (defesa contra id trocado). */
  orgDonaId: string;
  chave: ChaveZitadel;
  turnstileSecret: string;
  turnstileHostname: string;
  /** Versão (data) dos Termos de Uso e da Política de Privacidade vigentes. */
  versaoTermos: string;
}

export interface Config {
  porta: number;
  host: string;
  nivelLog: NivelLog;
  versao: string;
  /** `null` quando falta ou é inválida alguma variável de `faltando`. */
  cadastro: ConfigCadastro | null;
  /** projeto-svc interno (http://projeto-svc:8080), para ler o limite de usuários do plano (ADR-0021 §5). Sem ele, convites falham fechados. */
  projetoSvcUrl: string | null;
  /**
   * F8.2 (ADR-0031): segredo compartilhado com o projeto-svc para a rota interna /interno/organizacoes/{id}
   * (Secret cadastro-interno, opcional). Ausente = rota desligada (503); o resto do serviço funciona igual.
   */
  segredoInterno: string | null;
  /**
   * F8.4 (ADR-0032): chave da API do Brevo (Secret cadastro-brevo, opcional). Ausente ou malformada = POST /interno/avisos
   * responde 503 e nenhuma conta é excluída (Z49); o cadastro e a equipe não podem cair por causa dela.
   */
  brevoChave: string | null;
  /** AVISO_REMETENTE, no formato "Nome <e-mail>". */
  remetente: Remetente;
  /** APP_URL: o único link dos e-mails. */
  urlApp: string;
  /** Nomes (só os nomes) das variáveis ausentes ou inválidas. */
  faltando: string[];
}

// https para qualquer domínio; http só para localhost (testes e integração com Testcontainers).
const URL_ZITADEL = /^(https:\/\/[a-z0-9.-]+(:\d+)?|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const ID_ZITADEL = /^[0-9]{1,30}$/;
const HOSTNAME = /^[a-z0-9.-]{1,253}$/;
const VERSAO = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export function lerChaveZitadel(json: string): ChaveZitadel {
  let bruto: unknown;
  try { bruto = JSON.parse(json); } catch { throw new Error("ZITADEL_CHAVE não é JSON"); }
  const c = bruto as Record<string, unknown>;
  if (typeof c?.keyId !== "string" || typeof c.userId !== "string" || typeof c.key !== "string") {
    throw new Error("ZITADEL_CHAVE precisa ter keyId, userId e key");
  }
  if (!ID_ZITADEL.test(c.keyId) || !ID_ZITADEL.test(c.userId)) throw new Error("ZITADEL_CHAVE com keyId ou userId inválido");
  // O Zitadel entrega PKCS#1 ("BEGIN RSA PRIVATE KEY"); o createPrivateKey aceita PKCS#1 e PKCS#8.
  let chavePrivada: KeyObject;
  try { chavePrivada = createPrivateKey(c.key); } catch { throw new Error("ZITADEL_CHAVE com chave privada ilegível"); }
  if (chavePrivada.asymmetricKeyType !== "rsa") throw new Error("ZITADEL_CHAVE precisa ser RSA");
  return { keyId: c.keyId, userId: c.userId, chavePrivada };
}

/** URL de serviço interno do cluster: http, sem caminho. Inválida derruba a subida (erro de implantação). */
function lerUrlInterna(v: string | undefined): string | null {
  if (!v?.trim()) return null;
  if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(v.trim())) throw new Error("PROJETO_SVC_URL precisa ser http(s)://<host>[:porta], sem caminho");
  return v.trim();
}

/** Segredo interno: 32 a 256 caracteres ASCII visíveis. Inválido derruba a subida (erro de implantação, como a URL). */
function lerSegredoInterno(v: string | undefined): string | null {
  if (!v?.trim()) return null;
  if (!/^[\x21-\x7e]{32,256}$/.test(v.trim())) throw new Error("CADASTRO_INTERNO_SEGREDO inválido (32 a 256 caracteres ASCII visíveis)");
  return v.trim();
}

function lerRemetente(v: string | undefined): Remetente {
  const m = /^([^<>"\x00-\x1f\x7f]{1,80}) <([a-z0-9._+-]{1,64}@[a-z0-9.-]{3,253})>$/.exec(v?.trim() || "Esquadro <nao-responda@marcenaria.bronks.ia.br>");
  if (!m) throw new Error("AVISO_REMETENTE precisa ser Nome <e-mail>");
  return { nome: m[1]!, email: m[2]! };
}

function lerUrlApp(v: string | undefined): string {
  const u = v?.trim() || "https://marcenaria.bronks.ia.br";
  if (!/^https:\/\/[a-z0-9.-]+$/.test(u)) throw new Error("APP_URL precisa ser https://<host>, sem caminho");
  return u;
}

export function lerConfig(env: Record<string, string | undefined>): Config {
  const porta = Number(env.PORT ?? "8080");
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new Error(`PORT inválida: ${env.PORT}`);
  const nivelLog = (env.LOG_LEVEL ?? "info") as NivelLog;
  if (!NIVEIS.includes(nivelLog)) throw new Error(`LOG_LEVEL inválido: ${env.LOG_LEVEL}`);

  const faltando: string[] = [];
  const ler = (nome: string, padrao: RegExp | null): string => {
    const v = env[nome]?.trim();
    if (!v || (padrao && !padrao.test(v))) { faltando.push(nome); return ""; }
    return v;
  };
  const zitadelUrl = ler("ZITADEL_URL", URL_ZITADEL);
  const projetoId = ler("ZITADEL_PROJETO_ID", ID_ZITADEL);
  const orgDonaId = ler("ZITADEL_ORG_DONA_ID", ID_ZITADEL);
  const chaveJson = ler("ZITADEL_CHAVE", null);
  const turnstileSecret = ler("TURNSTILE_SECRET", /^[\x21-\x7e]{1,256}$/);
  const turnstileHostname = ler("TURNSTILE_HOSTNAME", HOSTNAME);
  const versaoTermos = ler("VERSAO_TERMOS", VERSAO);
  let chave: ChaveZitadel | null = null;
  if (chaveJson) {
    try { chave = lerChaveZitadel(chaveJson); } catch { faltando.push("ZITADEL_CHAVE"); }
  }

  return {
    porta,
    host: env.HOST ?? "0.0.0.0",
    projetoSvcUrl: lerUrlInterna(env.PROJETO_SVC_URL),
    segredoInterno: lerSegredoInterno(env.CADASTRO_INTERNO_SEGREDO),
    brevoChave: /^[\x21-\x7e]{16,256}$/.test(env.BREVO_API_KEY?.trim() ?? "") ? env.BREVO_API_KEY!.trim() : null,
    remetente: lerRemetente(env.AVISO_REMETENTE),
    urlApp: lerUrlApp(env.APP_URL),
    nivelLog,
    versao: env.SERVICE_VERSION ?? "0.0.0-dev",
    cadastro: faltando.length === 0 && chave
      ? { zitadelUrl, projetoId, orgDonaId, chave, turnstileSecret, turnstileHostname, versaoTermos }
      : null,
    faltando,
  };
}
