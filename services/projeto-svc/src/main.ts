import { criarApp, type Verificacao } from "./app";
import { lerConfig } from "./config";
import { migrar } from "./adapters/out/db/migrador";
import { criarPool } from "./adapters/out/db/pool";
import { criarRepositorioProjetos } from "./adapters/out/db/repositorio-projetos";
import type { RepositorioProjetos } from "./application/projetos";
import { criarRepositorioCatalogo, type RepositorioCatalogo } from "./modulos/catalogo/repositorio";
import { criarRepositorioCompatibilidade, type RepositorioCompatibilidade } from "./modulos/catalogo/compatibilidade";
import { criarRepositorioComercial, type RepositorioComercial } from "./modulos/comercial/repositorio";
import { criarRepositorioLinkPublico, type RepositorioLinkPublico } from "./modulos/comercial/link-publico";
import { criarRepositorioProducao, type RepositorioProducao } from "./modulos/producao/repositorio";
import { criarRepositorioEmpresa, type RepositorioEmpresa } from "./modulos/empresa/repositorio";
import { criarRepositorioAssinatura } from "./modulos/assinatura/repositorio";
import { criarServicoAssinatura, type ServicoAssinatura } from "./modulos/assinatura/servico";
import { criarInfinitePay } from "./modulos/assinatura/infinitepay";
import { criarServicoCreditosIa, type ServicoCreditosIa } from "./modulos/assinatura/creditos-ia";
import { criarRepositorioConhecimento, type RepositorioConhecimento } from "./modulos/conhecimento/repositorio";
import { lerBoasPraticas, sincronizarBoasPraticas } from "./modulos/conhecimento/sincronizar-global";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { iniciarConsumidor } from "./modulos/producao/consumidor-outbox";
import { iniciarExclusaoSeHabilitada } from "./modulos/assinatura/exclusao-teste";
import { tratadoresOutbox } from "./modulos/producao/tratadores";
import { autenticadorFixo, autenticadorOidc, type Autenticador } from "@esquadro/identidade";

const config = lerConfig(process.env);
const verificacoes: Verificacao[] = [];
let projetos: RepositorioProjetos | undefined;
let catalogo: RepositorioCatalogo | undefined;
let compatibilidade: RepositorioCompatibilidade | undefined;
let comercial: RepositorioComercial | undefined;
let linkPublico: RepositorioLinkPublico | undefined;
let producao: RepositorioProducao | undefined;
let empresa: RepositorioEmpresa | undefined;
let assinatura: ServicoAssinatura | undefined;
let creditosIa: ServicoCreditosIa | undefined;
let conhecimento: RepositorioConhecimento | undefined;
let pararConsumidor: () => Promise<void> = async () => {};
let pararExclusao: () => Promise<void> = async () => {};
// Produção: OIDC. Desenvolvimento: TENANT_PADRAO. Sem nenhum dos dois, a API de projetos fica desligada.
const autenticar: Autenticador | undefined = config.oidc
  ? autenticadorOidc(config.oidc)
  : config.tenantPadrao ? autenticadorFixo(config.tenantPadrao) : undefined;
let encerrarBanco: () => Promise<void> = async () => {};

if (config.urlBanco) {
  if (config.urlMigracao) {
    const { aplicadas } = await migrar(config.urlMigracao);
    if (aplicadas.length) console.log(JSON.stringify({ level: 30, msg: "migrações aplicadas", aplicadas }));
    // Boas práticas globais (ADR-0024 §4), com o mesmo papel dono. A pasta fica ao lado do main.js na imagem
    // (/app/conhecimento) e em services/projeto-svc/conhecimento no desenvolvimento (src/ e dist/).
    // Sem a pasta, nada é apagado: a imagem quebrada não pode zerar a base global.
    const pasta = ["./conhecimento/", "../conhecimento/"].map((p) => fileURLToPath(new URL(p, import.meta.url))).find((p) => existsSync(p));
    if (pasta) {
      const r = await sincronizarBoasPraticas(config.urlMigracao, await lerBoasPraticas(pasta));
      console.log(JSON.stringify({ level: 30, msg: "boas práticas sincronizadas", trocados: r.trocados, removidos: r.removidos, inalterados: r.inalterados }));
    } else console.log(JSON.stringify({ level: 40, msg: "pasta de boas práticas não encontrada; base global mantida como está" }));
  }
  const pool = criarPool(config.urlBanco);
  const repo = criarRepositorioProjetos(pool);
  verificacoes.push(() => repo.verificar());
  encerrarBanco = () => pool.end();
  // A API de projetos só é servida com autenticação: sem ela, qualquer pessoa leria e alteraria projetos (LGPD).
  if (autenticar) { projetos = repo; catalogo = criarRepositorioCatalogo(pool); compatibilidade = criarRepositorioCompatibilidade(pool); comercial = criarRepositorioComercial(pool); linkPublico = criarRepositorioLinkPublico(pool); producao = criarRepositorioProducao(pool); empresa = criarRepositorioEmpresa(pool);
    assinatura = criarServicoAssinatura({
      repo: criarRepositorioAssinatura(pool), config: config.assinatura,
      infinitepay: config.infinitepayHandle ? criarInfinitePay({ handle: config.infinitepayHandle }) : null,
    });
    creditosIa = criarServicoCreditosIa({ pool, config: config.assinatura });
    conhecimento = criarRepositorioConhecimento(pool); }
  // Consumidor da outbox (ADR-0019): aprovação vira ordem de produção. Roda mesmo sem API (as mensagens não podem esperar o login).
  const repoProducao = producao ?? criarRepositorioProducao(pool);
  const consumidor = iniciarConsumidor(pool, tratadoresOutbox(repoProducao), {
    info: (o, m) => console.log(JSON.stringify({ level: 30, servico: "projeto-svc", msg: m, ...o })),
    warn: (o, m) => console.log(JSON.stringify({ level: 40, servico: "projeto-svc", msg: m, ...o })),
    error: (o, m) => console.log(JSON.stringify({ level: 50, servico: "projeto-svc", msg: m, ...o })),
  });
  pararConsumidor = () => consumidor.parar();
  // F8.2 (R11a): exclusão da conta de teste nunca paga. Desligada por padrão (EXCLUSAO_TESTE_HABILITADA).
  const logExclusao = {
    info: (o: object, m: string) => console.log(JSON.stringify({ level: 30, servico: "projeto-svc", msg: m, ...o })),
    warn: (o: object, m: string) => console.log(JSON.stringify({ level: 40, servico: "projeto-svc", msg: m, ...o })),
    error: (o: object, m: string) => console.log(JSON.stringify({ level: 50, servico: "projeto-svc", msg: m, ...o })),
  };
  const exclusao = iniciarExclusaoSeHabilitada(config.exclusao, { pool, cortesia: config.assinatura.cortesia, log: logExclusao });
  if (exclusao) pararExclusao = () => exclusao.parar();
  logExclusao.info({ habilitada: !!exclusao, intervaloMin: config.exclusao.intervaloMs / 60_000, termosNovos: config.assinatura.termosExclusaoDesde !== null }, "exclusao_teste.configuracao");
}

const app = criarApp({ config, verificacoes, projetos, catalogo, compatibilidade, comercial, linkPublico, producao, empresa, assinatura, creditosIa, conhecimento, autenticar });

let encerrando = false;
async function encerrar(sinal: string) {
  if (encerrando) return;
  encerrando = true;
  app.log.info({ sinal }, "encerrando: drenando conexões");
  const limite = setTimeout(() => { app.log.error("encerramento excedeu o limite; saindo"); process.exit(1); }, config.tempoEncerramentoMs);
  limite.unref();
  await app.close();
  await pararConsumidor();
  await pararExclusao();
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
