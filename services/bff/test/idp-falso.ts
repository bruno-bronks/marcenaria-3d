// IdP OIDC falso, por HTTP de verdade: descoberta, JWKS, token (code + PKCE, refresh com rotação), userinfo, revogação.
import { createHash, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

export const CLIENTE = { id: "cliente-bff", segredo: "segredo-de-teste" };
export const PROJETO = "398864433880760367";
export const ORG = "398856000000000001";

export async function subirIdp() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const app = Fastify();
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_r, b, d) => d(null, Object.fromEntries(new URLSearchParams(b as string))));
  let issuer = "";   // definido após o listen (as rotas leem na hora da chamada)

  const codigos = new Map<string, { nonce: string; desafio: string; sub: string }>();
  const refreshValidos = new Map<string, string>();   // rt → sub
  const revogados: string[] = [];
  const estado = { duracaoAt: 300, chamadasRefresh: 0, falharRefresh: false };

  const accessToken = (sub: string) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": ORG,
    [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: { projetista: { [ORG]: "esquadro.exemplo.com" } },
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(sub).setIssuer(issuer).setAudience([PROJETO, CLIENTE.id])
    .setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + estado.duracaoAt).sign(privateKey);

  const autenticado = (h?: string) => h === "Basic " + Buffer.from(`${CLIENTE.id}:${CLIENTE.segredo}`).toString("base64");

  app.get("/.well-known/openid-configuration", async () => ({
    issuer, authorization_endpoint: `${issuer}/oauth/v2/authorize`, token_endpoint: `${issuer}/oauth/v2/token`,
    userinfo_endpoint: `${issuer}/oidc/v1/userinfo`, jwks_uri: `${issuer}/oauth/v2/keys`,
    end_session_endpoint: `${issuer}/oidc/v1/end_session`, revocation_endpoint: `${issuer}/oauth/v2/revoke`,
  }));
  app.get("/oauth/v2/keys", async () => ({ keys: [jwk] }));

  app.post<{ Body: Record<string, string> }>("/oauth/v2/token", async (req, reply) => {
    if (!autenticado(req.headers.authorization)) return reply.code(401).send({ error: "invalid_client" });
    const b = req.body;
    if (b.grant_type === "authorization_code") {
      const c = codigos.get(b.code ?? "");
      codigos.delete(b.code ?? "");   // uso único
      const desafio = createHash("sha256").update(b.code_verifier ?? "").digest("base64url");
      if (!c || desafio !== c.desafio) return reply.code(400).send({ error: "invalid_grant" });
      const rt = randomUUID();
      refreshValidos.set(rt, c.sub);
      const idToken = await new SignJWT({ nonce: c.nonce }).setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setSubject(c.sub).setIssuer(issuer).setAudience(CLIENTE.id).setIssuedAt().setExpirationTime("5m").sign(privateKey);
      return { access_token: await accessToken(c.sub), token_type: "Bearer", expires_in: estado.duracaoAt, refresh_token: rt, id_token: idToken };
    }
    if (b.grant_type === "refresh_token") {
      estado.chamadasRefresh++;
      const sub = refreshValidos.get(b.refresh_token ?? "");
      if (estado.falharRefresh || !sub) return reply.code(400).send({ error: "invalid_grant" });
      refreshValidos.delete(b.refresh_token!);   // rotação: o antigo deixa de valer
      const rt = randomUUID();
      refreshValidos.set(rt, sub);
      return { access_token: await accessToken(sub), token_type: "Bearer", expires_in: estado.duracaoAt, refresh_token: rt };
    }
    return reply.code(400).send({ error: "unsupported_grant_type" });
  });

  app.get("/oidc/v1/userinfo", async (req) => {
    const sub = (req.headers.authorization ?? "").length > 20 ? "usuario-1" : "";
    return { sub, name: "Bruno Bronks", email: "bruno@exemplo.com" };
  });

  app.post<{ Body: Record<string, string> }>("/oauth/v2/revoke", async (req) => {
    if (autenticado(req.headers.authorization) && req.body.token) { revogados.push(req.body.token); refreshValidos.delete(req.body.token); }
    return {};
  });

  /** Simula o usuário autenticando no IdP: registra um código para o pedido feito pelo BFF. */
  function emitirCodigo(urlAutorizacao: string, sub = "usuario-1") {
    const u = new URL(urlAutorizacao);
    const code = randomUUID();
    codigos.set(code, { nonce: u.searchParams.get("nonce")!, desafio: u.searchParams.get("code_challenge")!, sub });
    return code;
  }

  await app.listen({ port: 0, host: "127.0.0.1" });
  const addr = app.server.address();
  issuer = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  return { issuer, app, emitirCodigo, revogados, estado, fechar: () => app.close() };
}

/** Serviço de destino falso: devolve o que recebeu. */
export async function subirUpstream(cabecalhos: Record<string, string> = {}) {
  const app = Fastify();
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "string" }, (_r, b, d) => d(null, b));
  app.all("/*", async (req, reply) => {
    reply.header("etag", '"7"');
    for (const [k, v] of Object.entries(cabecalhos)) if (k !== "x-servico") reply.header(k, v);
    return { servico: cabecalhos["x-servico"] ?? "projeto", metodo: req.method, url: req.url, authorization: req.headers.authorization ?? null, cookie: req.headers.cookie ?? null, clienteIp: req.headers["x-cliente-ip"] ?? null, ifMatch: req.headers["if-match"] ?? null, corpo: req.body ?? null };
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const addr = app.server.address();
  return { url: `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`, fechar: () => app.close() };
}
