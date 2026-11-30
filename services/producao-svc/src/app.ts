// producao-svc (ADR-0017): exportações síncronas a partir do projeto salvo no servidor.
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { CORE_VERSION } from "@esquadro/core";
import { TokenInvalido, type Autenticador, type Identidade } from "@esquadro/identidade";
import type { Config } from "./config";
import { COMERCIAIS, DE_PRODUCAO, TIPOS, type Origem, type Resultado, type TipoExportacao, type criarServicoExportacao } from "./application/exportacao";

export const NOME_SERVICO = "producao-svc";
const UUID = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

export interface Dependencias { config: Config; autenticar: Autenticador; gerar: ReturnType<typeof criarServicoExportacao> }

function problema(reply: FastifyReply, status: number, codigo: string, title: string, extra: Record<string, unknown> = {}) {
  return reply.code(status).type("application/problem+json")
    .send({ type: `https://esquadro.app/erros/${codigo}`, title, status, codigo, ...extra, instance: reply.request.url });
}

/** HTML gerado nunca executa nada: sem scripts, sem rede, origem isolada (defesa extra além do escape). */
const CSP_ARQUIVO = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox allow-modals";

export function criarApp({ config, autenticar, gerar }: Dependencias): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.nivelLog,
      base: { servico: NOME_SERVICO, versao: config.versao },
      redact: { paths: ["req.headers.authorization", "req.headers.cookie"], remove: true },
    },
    requestIdHeader: "x-request-id",
  });

  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("cache-control", "no-store");   // dados de projeto e de cliente: nunca em cache compartilhado
  });

  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async () => ({ status: "pronto" }));
  app.get("/v1/exportacoes/info", async () => ({ servico: NOME_SERVICO, versao: config.versao, coreVersion: CORE_VERSION }));

  app.get<{ Params: { tipo: TipoExportacao }; Querystring: { projetoId?: string; rev?: number; orcamentoId?: string; ordemId?: string; agrupar?: boolean; formato?: "a4" | "termica" } }>(
    "/v1/exportacoes/:tipo",
    {
      schema: {
        params: { type: "object", required: ["tipo"], properties: { tipo: { type: "string", enum: [...TIPOS] } } },
        querystring: {
          type: "object", additionalProperties: false,
          properties: {
            projetoId: { type: "string", pattern: "^[A-Za-z0-9_.-]{1,64}$" },
            rev: { type: "integer", minimum: 1 },
            // Versão de orçamento emitida (F3.1): alternativa a projetoId+rev, só para proposta e WhatsApp.
            orcamentoId: { type: "string", pattern: UUID },
            // Ordem de produção (F3.3, ADR-0019): alternativa às outras duas, só para os arquivos de produção (DE_PRODUCAO).
            ordemId: { type: "string", pattern: UUID },
            agrupar: { type: "boolean", default: false },
            formato: { type: "string", enum: ["a4", "termica"], default: "a4" },
          },
        },
      },
    },
    async (req, reply) => {
      // Exatamente uma origem: projetoId+rev (projeto vivo), orcamentoId (versão emitida, só tipos comerciais) OU
      // ordemId (ordem de produção, só tipos de produção).
      const { tipo } = req.params;
      const { projetoId, rev, orcamentoId, ordemId, agrupar, formato } = req.query;
      const porProjeto = projetoId !== undefined || rev !== undefined;
      const origens = [porProjeto, orcamentoId !== undefined, ordemId !== undefined].filter(Boolean).length;
      let origem: Origem;
      if (origens === 1 && orcamentoId !== undefined) {
        if (!COMERCIAIS.includes(tipo)) return problema(reply, 422, "REQUISICAO_INVALIDA", "Requisição inválida", { detail: `orcamentoId só vale para ${COMERCIAIS.join(" e ")}` });
        origem = { orcamentoId };
      } else if (origens === 1 && ordemId !== undefined) {
        if (!DE_PRODUCAO.includes(tipo)) {
          return problema(reply, 422, "REQUISICAO_INVALIDA", "Requisição inválida", { detail: `ordemId só vale para os arquivos de produção (${DE_PRODUCAO.join(", ")}); a ordem não tem preços nem dados do cliente` });
        }
        origem = { ordemId };
      } else if (origens === 1 && projetoId !== undefined && rev !== undefined) {
        origem = { projetoId, rev };
      } else {
        return problema(reply, 422, "REQUISICAO_INVALIDA", "Requisição inválida", { detail: "Informe uma origem só: projetoId e rev, orcamentoId ou ordemId" });
      }

      let identidade: Identidade | null;
      try { identidade = await autenticar(req.headers.authorization); }
      catch (e) { if (!(e instanceof TokenInvalido)) throw e; identidade = null; }
      if (!identidade) {
        reply.header("www-authenticate", 'Bearer realm="esquadro"');
        return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar");
      }

      const r: Resultado = await gerar({ ...origem, tipo, agrupar, formato, identidade, authorization: req.headers.authorization!, log: req.log });
      if (!r.ok) {
        switch (r.erro) {
          case "nao-autenticado":   // o projeto-svc recusou a credencial (ex.: sessão revogada entre as duas verificações)
            reply.header("www-authenticate", 'Bearer realm="esquadro"');
            return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar");
          case "sem-permissao": return problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite gerar este arquivo");
          case "nao-encontrado": return problema(reply, 404, "PROJETO_NAO_ENCONTRADO", "Projeto não encontrado");
          case "orcamento-nao-encontrado": return problema(reply, 404, "ORCAMENTO_NAO_ENCONTRADO", "Orçamento não encontrado");
          case "orcamento-integridade":
            req.log.error({ orcamentoId }, "ORC_INTEGRIDADE: foto do orçamento não confere; nenhum arquivo gerado");
            return problema(reply, 502, "ORC_INTEGRIDADE", "Este orçamento não passou na verificação de integridade");
          case "ordem-nao-encontrada": return problema(reply, 404, "ORDEM_NAO_ENCONTRADA", "Ordem de produção não encontrada");
          case "revisao-diferente": return problema(reply, 409, "PROJETO_REVISAO_DIFERENTE", "O projeto mudou. Aguarde salvar na nuvem e tente de novo.", { revAtual: r.revAtual });
          case "plano-com-sobra": return problema(reply, 422, "PRODUCAO_PLANO_COM_SOBRA", "Há peças maiores que a chapa. Ajuste as medidas antes de gerar arquivos de produção.", { pecas: r.pecas });
        }
      }
      req.log.info({ tipo, projetoId, orcamentoId, ordemId, ordem: r.ordem, versao: r.versao, rev: r.rev, bytes: r.arquivo.conteudo.length }, "exportacao.gerar");
      reply.type(r.arquivo.tipoMime);
      reply.header("content-disposition", `${r.arquivo.inline ? "inline" : "attachment"}; filename="${r.nome}"`);
      reply.header("x-projeto-rev", String(r.rev));
      if (r.versao !== undefined) reply.header("x-orcamento-versao", String(r.versao));
      if (r.ordem !== undefined) reply.header("x-ordem-codigo", r.ordem);
      if (r.arquivo.tipoMime.startsWith("text/html")) reply.header("content-security-policy", CSP_ARQUIVO);
      // Arquivo gerado no servidor: todo texto do usuário passa por esc()/ascii()/texto() nos exportadores (testes de XSS e
      // injeção de CSV), e o HTML sai com CSP default-src 'none' + sandbox, sem scripts. Não é HTML montado com entrada crua.
      const corpo = typeof r.arquivo.conteudo === "string" ? r.arquivo.conteudo : Buffer.from(r.arquivo.conteudo);   // ZIP (dxf-pecas): bytes
      return reply.send(corpo);   // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
    },
  );

  app.setNotFoundHandler((_req, reply) => problema(reply, 404, "RECURSO_NAO_ENCONTRADO", "Recurso não encontrado"));
  app.setErrorHandler((err: { statusCode?: number; message: string; validation?: unknown }, req, reply) => {
    if (err.validation) return problema(reply, 422, "REQUISICAO_INVALIDA", "Requisição inválida", { detail: err.message });
    req.log.error({ err }, "erro inesperado");
    return problema(reply, 502, "SERVICO_INDISPONIVEL", "Não foi possível gerar o arquivo agora");
  });
  return app;
}
