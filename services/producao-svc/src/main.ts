import { autenticadorOidc } from "@esquadro/identidade";
import { criarApp } from "./app";
import { lerConfig } from "./config";
import { criarServicoExportacao } from "./application/exportacao";
import { criarFonteProjetoSvc } from "./adapters/out/projeto-svc";

const config = lerConfig(process.env);
const app = criarApp({
  config,
  autenticar: autenticadorOidc(config.oidc),
  gerar: criarServicoExportacao({ fonte: criarFonteProjetoSvc(config.upstreamProjeto), appUrl: config.appUrl }),
});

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
  app.log.info({ upstream: config.upstreamProjeto }, "producao-svc pronto");
} catch (e) {
  app.log.fatal({ err: e }, "falha ao iniciar");
  process.exit(1);
}
