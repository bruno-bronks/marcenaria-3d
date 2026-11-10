// Entrega da logo (autenticada e pelo link público) com os mesmos cabeçalhos de segurança e cache.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ArquivoLogo } from "./repositorio";

/** A logo é a ÚNICA resposta que pode ir para o cache (o app usa `no-store` em tudo): cache privado, 5 minutos. */
export const CACHE_LOGO = "private, max-age=300";

/**
 * Hook `onSend` do escopo da logo: roda depois do `onSend` global (que põe `no-store`) e sobrescreve, conscientemente,
 * só nas leituras bem-sucedidas (200/304). Erros e escritas continuam `no-store`.
 */
export function permitirCacheDaLogo(app: FastifyInstance) {
  app.addHook("onSend", async (req, reply) => {
    if ((req.method === "GET" || req.method === "HEAD") && (reply.statusCode === 200 || reply.statusCode === 304)) reply.header("cache-control", CACHE_LOGO);
  });
}

/** `If-None-Match` com a ETag (aceita lista, `*` e a forma fraca `W/`). */
function confere(cabecalho: string | undefined, etag: string): boolean {
  if (!cabecalho) return false;
  return cabecalho.split(",").map((s) => s.trim().replace(/^W\//, "")).some((s) => s === etag || s === "*");
}

/** Envia os bytes com o tipo gravado no banco, sem deixar o navegador adivinhar o tipo nem executar nada. */
export function responderLogo(req: FastifyRequest, reply: FastifyReply, logo: ArquivoLogo) {
  const etag = `"${logo.hash}"`;
  reply.header("etag", etag);
  reply.header("content-security-policy", "default-src 'none'");
  reply.header("x-content-type-options", "nosniff");
  reply.header("content-disposition", "inline");
  if (confere(req.headers["if-none-match"], etag)) return reply.code(304).send();
  return reply.code(200).type(logo.tipo).send(Buffer.from(logo.conteudo.buffer, logo.conteudo.byteOffset, logo.conteudo.byteLength));
}
