// Cliente OIDC mínimo para o fluxo authorization code + PKCE (S256) com cliente confidencial (client_secret_basic).
// Escrito sobre fetch + jose para manter a superfície pequena e auditável.
import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, decodeJwt, jwtVerify, type JWTVerifyGetKey } from "jose";

export interface OpcoesOidc {
  issuer: string;
  projetoId: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Testes injetam o JWKS do IdP falso. */
  chaves?: JWTVerifyGetKey;
  fetch?: typeof fetch;
}

interface Descoberta {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
  revocation_endpoint?: string;
}

export interface Tokens { accessToken: string; expiraEm: number; refreshToken?: string; idToken?: string }

export class ErroOidc extends Error {}

const b64url = (b: Buffer) => b.toString("base64url");
export const aleatorio = () => b64url(randomBytes(32));
export const desafioPkce = (verifier: string) => b64url(createHash("sha256").update(verifier).digest());

export function criarClienteOidc(o: OpcoesOidc) {
  const f = o.fetch ?? fetch;
  let descoberta: Promise<Descoberta> | undefined;
  let jwks: JWTVerifyGetKey | undefined = o.chaves;

  async function descobrir(): Promise<Descoberta> {
    descoberta ??= (async () => {
      const r = await f(`${o.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new ErroOidc(`descoberta falhou: ${r.status}`);
      const d = (await r.json()) as Descoberta;
      if (d.issuer !== o.issuer) throw new ErroOidc("issuer da descoberta não confere");
      return d;
    })().catch((e) => { descoberta = undefined; throw e; });
    return descoberta;
  }

  const escopos = [
    "openid", "profile", "email", "offline_access",
    "urn:zitadel:iam:user:resourceowner",                      // tenant (organização) no token
    `urn:zitadel:iam:org:project:id:${o.projetoId}:aud`,      // projeto Esquadro no `aud` do access token
  ].join(" ");

  async function chamarToken(corpo: Record<string, string>): Promise<Tokens> {
    const d = await descobrir();
    const basic = Buffer.from(`${encodeURIComponent(o.clientId)}:${encodeURIComponent(o.clientSecret)}`).toString("base64");
    const r = await f(d.token_endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${basic}`, accept: "application/json" },
      body: new URLSearchParams(corpo),
      signal: AbortSignal.timeout(8000),
    });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok || typeof j.access_token !== "string") throw new ErroOidc(`token endpoint: ${r.status} ${String(j.error ?? "")}`);
    const at = j.access_token;
    const exp = decodeJwt(at).exp;   // o access token é JWT (configurado no Zitadel); validade vem dele
    if (typeof exp !== "number") throw new ErroOidc("access token sem exp");
    return {
      accessToken: at,
      expiraEm: exp,
      refreshToken: typeof j.refresh_token === "string" ? j.refresh_token : undefined,
      idToken: typeof j.id_token === "string" ? j.id_token : undefined,
    };
  }

  return {
    descobrir,

    async urlAutorizacao(p: { state: string; nonce: string; verifier: string }) {
      const d = await descobrir();
      const u = new URL(d.authorization_endpoint);
      u.search = new URLSearchParams({
        client_id: o.clientId, response_type: "code", redirect_uri: o.redirectUri, scope: escopos,
        state: p.state, nonce: p.nonce, code_challenge: desafioPkce(p.verifier), code_challenge_method: "S256",
      }).toString();
      return u.toString();
    },

    async trocarCodigo(code: string, verifier: string, nonce: string) {
      const t = await chamarToken({ grant_type: "authorization_code", code, redirect_uri: o.redirectUri, code_verifier: verifier });
      if (!t.idToken) throw new ErroOidc("resposta sem id_token");
      const d = await descobrir();
      jwks ??= createRemoteJWKSet(new URL(d.jwks_uri), { timeoutDuration: 5000 });
      const { payload } = await jwtVerify(t.idToken, jwks, { issuer: o.issuer, audience: o.clientId, algorithms: ["RS256"], clockTolerance: 30 });
      if (payload.nonce !== nonce) throw new ErroOidc("nonce não confere");
      if (typeof payload.sub !== "string") throw new ErroOidc("id_token sem sub");
      return { ...t, sub: payload.sub };
    },

    renovar: (refreshToken: string) => chamarToken({ grant_type: "refresh_token", refresh_token: refreshToken }),

    async perfil(accessToken: string): Promise<{ nome?: string; email?: string; sub?: string }> {
      const d = await descobrir();
      const r = await f(d.userinfo_endpoint, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(5000) });
      if (!r.ok) return {};
      const j = (await r.json()) as Record<string, unknown>;
      const s = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : undefined);
      return { sub: s(j.sub), nome: s(j.name) ?? s(j.preferred_username), email: s(j.email) };
    },

    /** Melhor esforço: falha de rede não impede o logout local. */
    async revogar(token: string) {
      const d = await descobrir();
      if (!d.revocation_endpoint) return;
      const basic = Buffer.from(`${encodeURIComponent(o.clientId)}:${encodeURIComponent(o.clientSecret)}`).toString("base64");
      await f(d.revocation_endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${basic}` },
        body: new URLSearchParams({ token, token_type_hint: "refresh_token" }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => undefined);
    },

    async urlSaida(posLogout: string) {
      const d = await descobrir();
      if (!d.end_session_endpoint) return posLogout;
      const u = new URL(d.end_session_endpoint);
      u.search = new URLSearchParams({ client_id: o.clientId, post_logout_redirect_uri: posLogout }).toString();
      return u.toString();
    },
  };
}

export type ClienteOidc = ReturnType<typeof criarClienteOidc>;
