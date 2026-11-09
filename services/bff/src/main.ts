import { criarApp } from "./app";
import { lerConfig } from "./config";
import { criarClienteOidc } from "./oidc";

const config = lerConfig(process.env);
const oidc = criarClienteOidc({ ...config.oidc, redirectUri: `${config.appUrl}/auth/callback` });
const app = criarApp({ config, oidc });

let encerrando = false;
async function encerrar(sinal: string) {
  if (encerrando) return;
  encerrando = true;
  app.log.info({ sinal }, "encerrando: drenando conexões");
  setTimeout(() => process.exit(1), 20_000).unref();
  await app.close();
  process.exit(0);
}
process.on("SIGTERM", () => void encerrar("SIGTERM"));
process.on("SIGINT", () => void encerrar("SIGINT"));

try {
  await app.listen({ port: config.porta, host: config.host });
  app.log.info({ issuer: config.oidc.issuer, upstream: config.upstreamProjeto }, "bff pronto");
} catch (e) {
  app.log.fatal({ err: e }, "falha ao iniciar");
  process.exit(1);
}
