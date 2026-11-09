// Adaptador OIDC (ADR-0015): valida o access token JWT emitido pelo Zitadel e extrai tenant e papéis.
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { PAPEIS, TokenInvalido, tenantDaOrganizacao, type Autenticador, type Papel } from "../../../application/identidade";

export interface OpcoesOidc {
  issuer: string;
  /** Id do projeto Esquadro no Zitadel (vai no `aud` dos tokens). */
  audiencia: string;
  /** Chaves públicas; padrão: `${issuer}/oauth/v2/keys`. Testes injetam um JWKS local. */
  chaves?: JWTVerifyGetKey;
}

const CLAIM_ORG = "urn:zitadel:iam:user:resourceowner:id";

export function autenticadorOidc({ issuer, audiencia, chaves }: OpcoesOidc): Autenticador {
  const jwks = chaves ?? createRemoteJWKSet(new URL(`${issuer}/oauth/v2/keys`), { cooldownDuration: 30_000, timeoutDuration: 5_000 });
  const claimPapeis = `urn:zitadel:iam:org:project:${audiencia}:roles`;

  return async (cabecalho) => {
    if (!cabecalho) return null;
    const [esquema, token] = cabecalho.split(" ");
    if (esquema?.toLowerCase() !== "bearer" || !token) throw new TokenInvalido("esquema de autorização não suportado");
    let payload;
    try {
      ({ payload } = await jwtVerify(token, jwks, { issuer, audience: audiencia, algorithms: ["RS256"], clockTolerance: 30 }));
    } catch (e) {
      if (e instanceof errors.JOSEError) throw new TokenInvalido(e.code);
      throw e;   // falha de rede ao buscar chaves etc. → 500/503, não 401
    }
    const org = payload[CLAIM_ORG];
    if (typeof payload.sub !== "string" || typeof org !== "string" || !/^\d{1,32}$/.test(org)) throw new TokenInvalido("claims obrigatórias ausentes");
    const brutos = payload[claimPapeis];
    // Formato do Zitadel: { "<papel>": { "<orgId>": "<domínio>" } } — só valem papéis concedidos NESTA organização.
    const papeis = brutos && typeof brutos === "object"
      ? (Object.entries(brutos as Record<string, unknown>)
          .filter(([k, v]) => (PAPEIS as readonly string[]).includes(k) && !!v && typeof v === "object" && Object.hasOwn(v, org))
          .map(([k]) => k as Papel))
      : [];
    return { tenant: tenantDaOrganizacao(org), sujeito: payload.sub, papeis };
  };
}
