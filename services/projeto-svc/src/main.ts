import { criarApp, type Verificacao } from "./app";
import { lerConfig } from "./config";
import { migrar } from "./adapters/out/db/migrador";
import { criarPool } from "./adapters/out/db/pool";
import { criarRepositorioProjetos } from "./adapters/out/db/repositorio-projetos";
import type { RepositorioProjetos } from "./application/projetos";
import { criarRepositorioCatalogo, type RepositorioCatalogo } from "./modulos/catalogo/repositorio";
import { criarRepositorioComercial, type RepositorioComercial } from "./modulos/comercial/repositorio";
import { criarRepositorioLinkPublico, type RepositorioLinkPublico } from "./modulos/comercial/link-publico";
import { criarRepositorioProducao, type RepositorioProducao } from "./modulos/producao/repositorio";
import { criarRepositorioEmpresa, type RepositorioEmpresa } from "./modulos/empresa/repositorio";
import { criarRepositorioAssinatura } from "./modulos/assinatura/repositorio";
import { criarServicoAssinatura, type ServicoAssinatura } from "./modulos/assinatura/servico";
import { criarInfinitePay } from "./modulos/assinatura/infinitepay";
import { criarServicoCreditosIa, type ServicoCreditosIa } from "./modulos/assinatura/creditos-ia";
import { iniciarConsumidor } from "./modulos/producao/consumidor-outbox";
import { tratadoresOutbox } from "./modulos/producao/tratadores";
import { autenticadorFixo, autenticadorOidc, type Autenticador } from "@esquadro/identidade";

const config = lerConfig(process.env);
const verificacoes: Verificacao[] = [];
let projetos: RepositorioProjetos | undefined;
let catalogo: RepositorioCatalogo | undefined;
let comercial: RepositorioComercial | undefined;
let linkPublico: RepositorioLinkPublico | undefined;
let producao: RepositorioProducao | undefined;
let empresa: RepositorioEmpresa | undefined;
let assinatura: ServicoAssinatura | undefined;
let creditosIa: ServicoCreditosIa | undefined;
let pararConsumidor: () => Promise<void> = async () => {};
// Produção: OIDC. Desenvolvimento: TENANT_PADRAO. Sem nenhum dos dois, a API de projetos fica desligada.
const autenticar: Autenticador | undefined = config.oidc
  ? autenticadorOidc(config.oidc)
  : config.tenantPadrao ? autenticadorFixo(config.tenantPadrao) : undefined;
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
  // A API de projetos só é servida com autenticação: sem ela, qualquer pessoa leria e alteraria projetos (LGPD).
  if (autenticar) { projetos = repo; catalogo = criarRepositorioCatalogo(pool); comercial = criarRepositorioComercial(pool); linkPublico = criarRepositorioLinkPublico(pool); producao = criarRepositorioProducao(pool); empresa = criarRepositorioEmpresa(pool);
    assinatura = criarServicoAssinatura({
      repo: criarRepositorioAssinatura(pool), config: config.assinatura,
      infinitepay: config.infinitepayHandle ? criarInfinitePay({ handle: config.infinitepayHandle }) : null,
    });
    creditosIa = criarServicoCreditosIa({ pool, config: config.assinatura }); }
  // Consumidor da outbox (ADR-0019): aprovação vira ordem de produção. Roda mesmo sem API (as mensagens não podem esperar o login).
  const repoProducao = producao ?? criarRepositorioProducao(pool);
  const consumidor = iniciarConsumidor(pool, tratadoresOutbox(repoProducao), {
    info: (o, m) => console.log(JSON.stringify({ level: 30, servico: "projeto-svc", msg: m, ...o })),
    warn: (o, m) => console.log(JSON.stringify({ level: 40, servico: "projeto-svc", msg: m, ...o })),
    error: (o, m) => console.log(JSON.stringify({ level: 50, servico: "projeto-svc", msg: m, ...o })),
  });
  pararConsumidor = () => consumidor.parar();
}

const app = criarApp({ config, verificacoes, projetos, catalogo, comercial, linkPublico, producao, empresa, assinatura, creditosIa, autenticar });

let encerrando = false;
async function encerrar(sinal: string) {
  if (encerrando) return;
  encerrando = true;
  app.log.info({ sinal }, "encerrando: drenando conexões");
  const limite = setTimeout(() => { app.log.error("encerramento excedeu o limite; saindo"); process.exit(1); }, config.tempoEncerramentoMs);
  limite.unref();
  await app.close();
  await pararConsumidor();
  await encerrarBanco();
  process.exit(0);
}
process.on("SIGTERM", () => void encerrar("SIGTERM"));
process.on("SIGINT", () => void encerrar("SIGINT"));

try {
  await app.listen({ port: config.porta, host: config.host });
  app.log.info({ apiProjetos: !!projetos, autenticacao: config.oidc ? "oidc" : config.tenantPadrao ? "fixa" : "nenhuma", banco: !!config.urlBanco }, "projeto-svc pronto");
} catch (e) {
  app.log.fatal({ err: e }, "falha ao iniciar");
  process.exit(1);
}
