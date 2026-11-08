import { criarApp } from "./app";
import { lerConfig } from "./config";

const config = lerConfig(process.env);
// Fase F1: sem dependências externas ainda; Postgres e NATS entram como verificações na F2.
const app = criarApp({ config, verificacoes: [] });

let encerrando = false;
async function encerrar(sinal: string) {
  if (encerrando) return;
  encerrando = true;
  app.log.info({ sinal }, "encerrando: drenando conexões");
  const limite = setTimeout(() => { app.log.error("encerramento excedeu o limite; saindo"); process.exit(1); }, config.tempoEncerramentoMs);
  limite.unref();
  await app.close();
  process.exit(0);
}
process.on("SIGTERM", () => void encerrar("SIGTERM"));
process.on("SIGINT", () => void encerrar("SIGINT"));

try {
  await app.listen({ port: config.porta, host: config.host });
} catch (e) {
  app.log.fatal({ err: e }, "falha ao iniciar");
  process.exit(1);
}
