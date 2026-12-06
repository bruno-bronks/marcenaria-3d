// Rotas de projetos — contrato OpenAPI 1.1.0 (docs/contracts/openapi/esquadro-api.yaml).
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { normalizarProjeto, type Projeto } from "@esquadro/core";
import type { Comando } from "@esquadro/editor-estado";
import type { RepositorioProjetos } from "../../../application/projetos";
import { TokenInvalido, podeEscreverProjetos, podeLerProjetos, type Autenticador, type Identidade } from "@esquadro/identidade";

const ID = "^[A-Za-z0-9_.-]{1,64}$";
const COMANDOS = ["projeto.renomear", "ambiente.alterar", "cliente.alterar", "config.alterar", "modulo.adicionar", "modulo.remover", "modulo.alterar", "peca.override"];

const esquemaDocumento = {
  type: "object", required: ["id", "name", "modules"], additionalProperties: true,
  properties: {
    id: { type: "string", pattern: ID },
    name: { type: "string", minLength: 1, maxLength: 120 },
    modules: { type: "array", maxItems: 200, items: { type: "object", required: ["id", "type"], properties: { id: { type: "string", pattern: ID }, type: { type: "string" } } } },
    // medidasEstimadas (SPEC-006 R27, Z44): só booleano; a emissão e a exportação conferem a marca.
    room: { type: "object", properties: { medidasEstimadas: { type: "boolean" } } }, settings: { type: "object" }, client: { type: "object" },
  },
} as const;
const corpoProjeto = { type: "object", required: ["projeto"], properties: { projeto: esquemaDocumento } } as const;
const paramId = { type: "object", required: ["id"], properties: { id: { type: "string", pattern: ID } } } as const;
const corpoOperacoes = {
  type: "object", required: ["dispositivoId", "operacoes"],
  properties: {
    dispositivoId: { type: "string", pattern: ID },
    operacoes: { type: "array", minItems: 1, maxItems: 500, items: {
      type: "object", required: ["seq", "comando"],
      properties: { seq: { type: "integer", minimum: 1 }, comando: { type: "object", required: ["t"], properties: { t: { type: "string", enum: COMANDOS } } } },
    } },
  },
} as const;

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const etag = (rev: number) => `"${rev}"`;

const IDENTIDADE = Symbol("identidade");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };
const ESCRITA = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Limite de projetos ativos do plano efetivo da empresa (R9c); ausente = sem limite (testes e desenvolvimento). */
export type LimiteDeProjetos = (tenant: string) => Promise<{ plano: string; limite: number | null }>;

/** 402 do contrato (LimiteDoPlano): nada foi alterado. */
export function limiteDoPlano(reply: FastifyReply, codigo: "PLANO_LIMITE_PROJETOS" | "PLANO_LIMITE_USUARIOS", plano: string, limite: number, emUso: number) {
  const title = codigo === "PLANO_LIMITE_PROJETOS" ? "O plano atual não permite mais projetos ativos" : "O plano atual não permite mais pessoas na equipe";
  const detail = codigo === "PLANO_LIMITE_PROJETOS"
    ? `O plano permite ${limite} ${limite === 1 ? "projeto ativo" : "projetos ativos"}. Arquive um projeto ou mude de plano.`
    : `O plano permite ${limite} ${limite === 1 ? "pessoa" : "pessoas"}. Remova alguém ou mude de plano.`;
  return reply.code(402).type("application/problem+json")
    .send({ type: `https://esquadro.app/erros/${codigo}`, title, status: 402, codigo, detail, limite, emUso, plano, instance: reply.request.url.split("?")[0] });
}

export function registrarRotasProjetos(raiz: FastifyInstance, deps: { repo: RepositorioProjetos; autenticar: Autenticador; problema: Problema; limiteDeProjetos?: LimiteDeProjetos }) {
  const { repo, autenticar, problema, limiteDeProjetos } = deps;
  const limiteDe = async (tenant: string) => (limiteDeProjetos ? limiteDeProjetos(tenant) : { plano: "", limite: null });
  const quem = (req: FastifyRequest) => (req as ComIdentidade)[IDENTIDADE]!;

  raiz.register(async (app) => {
  // SPEC-007 R4/R5: autenticação e papel ANTES de qualquer acesso ao banco.
  app.addHook("onRequest", async (req, reply) => {   // antes de ler o corpo: sem login, nem parsing
    let id: Identidade | null;
    try {
      id = await autenticar(req.headers.authorization);
    } catch (e) {
      if (!(e instanceof TokenInvalido)) throw e;
      req.log.info({ motivo: e.message }, "token recusado");
      id = null;
    }
    if (!id) {
      reply.header("www-authenticate", 'Bearer realm="esquadro"');
      return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar");
    }
    const permitido = ESCRITA.has(req.method) ? podeEscreverProjetos(id) : podeLerProjetos(id);
    if (!permitido) return problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite esta ação");
    (req as ComIdentidade)[IDENTIDADE] = id;
  });
  const naoEncontrado = (r: FastifyReply) => problema(r, 404, "PROJETO_NAO_ENCONTRADO", "Projeto não encontrado");
  const normalizar = (doc: unknown) => normalizarProjeto(doc as Projeto, randomUUID);

  app.get<{ Querystring: { limite?: number; arquivados?: string } }>("/v1/projetos", {
    schema: { querystring: { type: "object", properties: { limite: { type: "integer", minimum: 1, maximum: 100 }, arquivados: { type: "string", enum: ["true", "false"] } } } },
  }, async (req) => ({ itens: await repo.listar(quem(req).tenant, req.query.limite ?? 100, req.query.arquivados === "true"), proximoCursor: null }));

  app.post<{ Body: { projeto: unknown } }>("/v1/projetos", { schema: { body: corpoProjeto } }, async (req, reply) => {
    const { plano, limite } = await limiteDe(quem(req).tenant);
    const r = await repo.criar(quem(req).tenant, normalizar(req.body.projeto), quem(req).sujeito, limite);
    if (!r.ok && r.motivo === "limite") return limiteDoPlano(reply, "PLANO_LIMITE_PROJETOS", plano, limite!, r.emUso);
    if (!r.ok) return problema(reply, 409, "PROJETO_JA_EXISTE", "Já existe um projeto com este identificador");
    return reply.code(201).header("etag", etag(r.registro.rev)).send(r.registro);
  });

  // R9c: arquivar libera a vaga do plano; o projeto continua legível. Desarquivar respeita o limite.
  for (const [acao, arquivado] of [["arquivar", true], ["desarquivar", false]] as const) {
    app.post<{ Params: { id: string } }>(`/v1/projetos/:id/${acao}`, { schema: { params: paramId } }, async (req, reply) => {
      const { plano, limite } = arquivado ? { plano: "", limite: null } : await limiteDe(quem(req).tenant);
      const r = await repo.arquivar(quem(req).tenant, req.params.id, arquivado, limite);
      if (r.ok) return reply.code(204).send();
      if (r.motivo === "limite") return limiteDoPlano(reply, "PLANO_LIMITE_PROJETOS", plano, limite!, r.emUso);
      return naoEncontrado(reply);
    });
  }

  app.get<{ Params: { id: string } }>("/v1/projetos/:id", { schema: { params: paramId } }, async (req, reply) => {
    const r = await repo.obter(quem(req).tenant, req.params.id);
    return r ? reply.header("etag", etag(r.rev)).send(r) : naoEncontrado(reply);
  });

  app.put<{ Params: { id: string }; Body: { projeto: unknown } }>("/v1/projetos/:id", { schema: { params: paramId, body: corpoProjeto } }, async (req, reply) => {
    const ifMatch = req.headers["if-match"];
    const revEsperada = typeof ifMatch === "string" ? Number(ifMatch.replace(/^W\//, "").replace(/"/g, "")) : NaN;
    if (!Number.isInteger(revEsperada)) return problema(reply, 428, "PRECONDICAO_OBRIGATORIA", "Informe a revisão atual no cabeçalho If-Match");
    const r = await repo.salvar(quem(req).tenant, req.params.id, normalizar(req.body.projeto), revEsperada, quem(req).sujeito);
    if (r.ok) return reply.header("etag", etag(r.registro.rev)).send(r.registro);
    if (r.motivo === "nao-encontrado") return naoEncontrado(reply);
    return problema(reply, 409, "PROJETO_CONFLITO", "Este projeto foi alterado em outro lugar. Recarregue para continuar.", `Revisão atual: ${r.revAtual}`);
  });

  app.get<{ Params: { id: string }; Querystring: { limite?: number } }>("/v1/projetos/:id/revisoes", { schema: { params: paramId } }, async (req, reply) => {
    const r = await repo.revisoes(quem(req).tenant, req.params.id, req.query.limite ?? 50);
    return r ? { itens: r, proximoCursor: null } : naoEncontrado(reply);
  });

  app.post<{ Params: { id: string }; Body: { dispositivoId: string; operacoes: { seq: number; comando: Comando }[] } }>(
    "/v1/projetos/:id/operacoes", { schema: { params: paramId, body: corpoOperacoes } }, async (req, reply) => {
      const r = await repo.aplicarOperacoes(quem(req).tenant, req.params.id, req.body.dispositivoId, req.body.operacoes, quem(req).sujeito);
      return r ? reply.header("etag", etag(r.rev)).send(r) : naoEncontrado(reply);
    });
  });
}
