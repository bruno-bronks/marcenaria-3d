// Sessão em cookie cifrado (ADR-0016): AES-256-GCM, nome do cookie como dado associado, validade dentro do envelope.
// O navegador guarda um blob opaco; tokens só existem em claro dentro do BFF.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const COOKIE_SESSAO = "__Host-esq-sessao";
export const COOKIE_LOGIN = "__Host-esq-login";
/** Limite prático de um cookie (4096 bytes com nome e atributos). */
export const TAMANHO_MAXIMO = 3900;

export interface Sessao {
  /** access token (JWT) e sua expiração (epoch s) */
  at: string;
  exp: number;
  rt?: string;
  usuario: { sub: string; nome?: string; email?: string };
  /** criação da sessão (epoch s): limita a vida total mesmo com refresh */
  criada: number;
}

export interface PedidoLogin { state: string; nonce: string; verifier: string; retorno: string }

interface Envelope<T> { v: T; ate: number }

export function selar<T>(chave: Buffer, nome: string, valor: T, validadeS: number, agora = Date.now()): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave, iv, { authTagLength: 16 });
  c.setAAD(Buffer.from(nome));
  const env: Envelope<T> = { v: valor, ate: Math.floor(agora / 1000) + validadeS };
  const cifrado = Buffer.concat([c.update(JSON.stringify(env), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), cifrado]).toString("base64url");
}

/** Devolve o conteúdo, ou `null` se adulterado, de outra chave/cookie ou vencido. Nunca lança. */
export function abrir<T>(chaves: Buffer[], nome: string, selado: string | undefined, agora = Date.now()): T | null {
  if (!selado || selado.length > 8192) return null;
  const b = Buffer.from(selado, "base64url");
  if (b.length < 12 + 16 + 2) return null;
  for (const chave of chaves) {
    try {
      const d = createDecipheriv("aes-256-gcm", chave, b.subarray(0, 12), { authTagLength: 16 });   // tag curta é recusada
      d.setAAD(Buffer.from(nome));
      d.setAuthTag(b.subarray(12, 28));
      const env = JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as Envelope<T>;
      return env.ate > Math.floor(agora / 1000) ? env.v : null;
    } catch {
      /* tenta a próxima chave */
    }
  }
  return null;
}

// ---- cookies (RFC 6265), sem dependência: só o que o BFF usa ----

export function lerCookies(cabecalho: string | undefined): Map<string, string> {
  const m = new Map<string, string>();
  for (const parte of (cabecalho ?? "").split(";")) {
    const i = parte.indexOf("=");
    if (i <= 0) continue;
    const nome = parte.slice(0, i).trim();
    if (!m.has(nome)) m.set(nome, parte.slice(i + 1).trim());
  }
  return m;
}

/** Prefixo __Host-: Secure, Path=/, sem Domain (preso à origem exata). */
export function cookie(nome: string, valor: string, maxAgeS: number): string {
  return `${nome}=${valor}; Max-Age=${maxAgeS}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}
export const apagarCookie = (nome: string) => cookie(nome, "", 0);
