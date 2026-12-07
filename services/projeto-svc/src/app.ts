import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { CORE_VERSION, mesDeReferenciaIa } from "@esquadro/core";
import type { Config } from "./config";
import type { RepositorioProjetos } from "./application/projetos";
import { registrarRotasProjetos } from "./adapters/in/http/rotas-projetos";
import type { Autenticador } from "@esquadro/identidade";
import type { RepositorioCatalogo } from "./modulos/catalogo/repositorio";
import { registrarRotasCatalogo } from "./modulos/catalogo/rotas";
import type { RepositorioCompatibilidade } from "./modulos/catalogo/compatibilidade";
import type { RepositorioComercial } from "./modulos/comercial/repositorio";
import { registrarRotasComercial } from "./modulos/comercial/rotas";
import type { RepositorioLinkPublico } from "./modulos/comercial/link-publico";
import { registrarRotasPublicas } from "./modulos/comercial/rotas-publicas";
import type { RepositorioProducao } from "./modulos/producao/repositorio";
import { registrarRotasProducao } from "./modulos/producao/rotas";
import type { RepositorioEmpresa } from "./modulos/empresa/repositorio";
import { registrarRotasEmpresa } from "./modulos/empresa/rotas";
import type { ServicoAssinatura } from "./modulos/assinatura/servico";
import { registrarRotasAssinatura } from "./modulos/assinatura/rotas";
import type { ServicoCreditosIa } from "./modulos/assinatura/creditos-ia";
import { registrarRotasCreditosIa } from "./modulos/assinatura/rotas-creditos-ia";
import type { RepositorioConhecimento } from "./modulos/conhecimento/repositorio";
import { registrarRotasConhecimento } from "./modulos/conhecimento/rotas";

export const NOME_SERVICO = "projeto-svc";

/** Porta de saída para o readiness: cada dependência (Postgres, NATS…) fornece uma verificação. */
export type Verificacao = () => Promise<void>;

export interface Dependencias { config: Config; verificacoes: Verificacao[]; projetos?: RepositorioProjetos; catalogo?: RepositorioCatalogo;
  /** Mapa de compatibilidade (SPEC-006 R8): exige o módulo de catálogo (valida contra o catálogo efetivo). */
  compatibilidade?: RepositorioCompatibilidade; comercial?: RepositorioComercial; linkPublico?: RepositorioLinkPublico; producao?: RepositorioProducao; empresa?: RepositorioEmpresa; assinatura?: ServicoAssinatura; creditosIa?: ServicoCreditosIa; conhecimento?: RepositorioConhecimento; autenticar?: Autenticador; agora?: () => number;
  /** Testes: recebe cada rota registrada (o teste de isolamento exige um caso para todas — SPEC-007 R7). */
  aoRegistrarRota?: (metodo: string, url: string) => void }

/** RFC 9457 Problem Details com o código estável das SPECs. */
function problema(reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) {
  return reply
    .code(status)
    .type("application/problem+json")
    .send({ type: `https://esquadro.app/erros/${codigo}`, title, status, codigo, ...(detail ? { detail } : {}), instance: reply.request.url });
}

export function criarApp({ config, verificacoes, projetos, catalogo, compatibilidade, comercial, linkPublico, producao, empresa, assinatura, creditosIa, conhecimento, autenticar, agora, aoRegistrarRota }: Dependencias): FastifyInstance {
  if ((projetos || catalogo || comercial || producao || empresa || creditosIa || conhecimento) && !autenticar) throw new Error("a API de projetos exige um autenticador (OIDC em produção)");
  const app = Fastify({
    bodyLimit: 2 * 1024 * 1024,
    logger: {
      level: config.nivelLog,
      base: { servico: NOME_SERVICO, versao: config.versao },
      // nunca registrar segredos nem dados pessoais (RNF-061)
      redact: { paths: ["req.headers.authorization", "req.headers.cookie", "*.cliente", "*.credencial"], remove: true },
    },
    disableRequestLogging: false,
    requestIdHeader: "x-request-id",
  });

  if (aoRegistrarRota) app.addHook("onRoute", (r) => { for (const m of [r.method].flat()) if (m !== "HEAD") aoRegistrarRota(m, r.url); });

  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("cache-control", "no-store");
    reply.removeHeader("x-powered-by");
  });

  app.get("/healthz", async () => ({ status: "ok" }));

  app.get("/readyz", async (_req, reply) => {
    try {
      await Promise.all(verificacoes.map((v) => v()));
      return { status: "pronto" };
    } catch (e) {
      app.log.warn({ err: e }, "readiness falhou");
      return problema(reply, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível", "Uma dependência não respondeu.");
    }
  });

  app.get("/v1/info", async () => ({ servico: NOME_SERVICO, versao: config.versao, coreVersion: CORE_VERSION }));

  // Limite de projetos novos no mês do plano efetivo (R9c, Z48), quando o módulo de assinatura está ligado.
  const limiteDeProjetos = assinatura ? async (tenant: string, organizacao?: string) => {
    const e = await assinatura.estado(tenant, organizacao);
    const mes = mesDeReferenciaIa(e.instante);
    return {
      plano: e.plano ? { id: e.plano.id, nome: e.plano.nome } : null,
      jaPagou: e.fatos.planoPago !== null,
      limite: { maximo: e.plano ? e.plano.projetosNoMes : 0, desdeMs: mes.inicioMs, ateMs: mes.renovaEmMs, agoraMs: e.instante },
    };
  } : undefined;
  if (projetos && autenticar) registrarRotasProjetos(app, { repo: projetos, autenticar, problema, limiteDeProjetos });
  if (projetos && assinatura && autenticar) registrarRotasAssinatura(app, {
    servico: assinatura, contarProjetosNoMes: (t, desde, ate) => projetos.contarCriadosNoMes(t, desde, ate), autenticar, problema, agora,
    consultasIaUsadas: creditosIa ? async (t) => (await creditosIa.saldo(t)).usados / 10 : undefined,
  });
  if (creditosIa && autenticar) registrarRotasCreditosIa(app, { servico: creditosIa, autenticar, problema });
  if (catalogo && autenticar) registrarRotasCatalogo(app, { repo: catalogo, compatibilidade, autenticar, problema });
  if (comercial && autenticar) registrarRotasComercial(app, { repo: comercial, autenticar, problema, agora });
  if (linkPublico && autenticar) registrarRotasPublicas(app, { repo: linkPublico, autenticar, problema, agora });
  if (producao && autenticar) registrarRotasProducao(app, { repo: producao, autenticar, problema });
  if (empresa && autenticar) registrarRotasEmpresa(app, { repo: empresa, autenticar, problema });
  // A busca usa o catálogo efetivo da empresa (SPEC-006 R7.3): o módulo de conhecimento exige o de catálogo.
  if (conhecimento && catalogo && autenticar) registrarRotasConhecimento(app, { repo: conhecimento, catalogo, compatibilidade, autenticar, problema });

  app.setNotFoundHandler((_req, reply) => problema(reply, 404, "RECURSO_NAO_ENCONTRADO", "Recurso não encontrado"));

  app.setErrorHandler((err: { statusCode?: number; message: string; validation?: unknown }, req, reply) => {
    if (err.validation) return problema(reply, 422, "REQUISICAO_INVALIDA", "Requisição inválida", err.message);
    // F8.2: o gatilho conta_nao_excluida (migração 15) recusa recriar a assinatura de uma conta excluída (R11a).
    if ((err as { code?: string }).code === "EQ410") return problema(reply, 410, "CONTA_EXCLUIDA", "Esta conta foi excluída", "O teste terminou sem assinatura e os dados da empresa foram apagados.");
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) {
      req.log.error({ err }, "erro inesperado");
      return problema(reply, 500, "ERRO_INTERNO", "Erro interno");
    }
    return problema(reply, status, "REQUISICAO_INVALIDA", "Requisição inválida", err.message);
  });

  return app;
}
