import { criarApp, type Verificacao } from "./app";
import { lerConfig } from "./config";
import { migrar } from "./adapters/out/db/migrador";
import { criarPool } from "./adapters/out/db/pool";
import { criarRepositorioProjetos } from "./adapters/out/db/repositorio-projetos";
import type { RepositorioProjetos } from "./application/projetos";

const config = lerConfig(process.env);
const verificacoes: Verificacao[] = [];
let projetos: RepositorioProjetos | undefined;
let encerrarBanco: () => Promise<void> = async () => {};

if (config.urlBanco) {
  if (config.urlMigracao) {
    const { aplicadas } = await migrar(config.urlMigracao);
    if (aplicadas.length) console.log(JSON.stringify({ level: 30, msg: "migrações aplicadas", aplicadas }));
  }
  const pool = criarPool(config.urlBanco);
  const repo = criarRepositorioProjetos(pool);
  verificacoes.push(() => repo.verificar());
  encerrarBanco = () => pool.end();
  // A API de projetos só é servida com tenant configurado. Em produção ela fica DESLIGADA até o
  // login (F2.3): sem autenticação, qualquer pessoa na internet leria e alteraria projetos (LGPD).
  if (config.tenantPadrao) projetos = repo;
}

const app = criarApp({ config, verificacoes, projetos });

let encerrando = false;
async function encerrar(sinal: string) {
  if (encerrando) return;
  encerrando = true;
  app.log.info({ sinal }, "encerrando: drenando conexões");
  const limite = setTimeout(() => { app.log.error("encerramento excedeu o limite; saindo"); process.exit(1); }, config.tempoEncerramentoMs);
  limite.unref();
  await app.close();
  await encerrarBanco();
  process.exit(0);
}
process.on("SIGTERM", () => void encerrar("SIGTERM"));
process.on("SIGINT", () => void encerrar("SIGINT"));

try {
  await app.listen({ port: config.porta, host: config.host });
  app.log.info({ apiProjetos: !!projetos, banco: !!config.urlBanco }, "projeto-svc pronto");
} catch (e) {
  app.log.fatal({ err: e }, "falha ao iniciar");
  process.exit(1);
}
