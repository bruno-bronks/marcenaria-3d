// Rotas de projetos — contrato OpenAPI 1.1.0 (docs/contracts/openapi/esquadro-api.yaml).
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { normalizarProjeto, type Projeto } from "@esquadro/core";
import type { Comando } from "@esquadro/editor-estado";
import type { RepositorioProjetos } from "../../../application/projetos";

const ID = "^[A-Za-z0-9_.-]{1,64}$";
const COMANDOS = ["projeto.renomear", "ambiente.alterar", "cliente.alterar", "config.alterar", "modulo.adicionar", "modulo.remover", "modulo.alterar", "peca.override"];

const esquemaDocumento = {
  type: "object", required: ["id", "name", "modules"], additionalProperties: true,
  properties: {
    id: { type: "string", pattern: ID },
    name: { type: "string", minLength: 1, maxLength: 120 },
    modules: { type: "array", maxItems: 200, items: { type: "object", required: ["id", "type"], properties: { id: { type: "string", pattern: ID }, type: { type: "string" } } } },
    room: { type: "object" }, settings: { type: "object" }, client: { type: "object" },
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

export function registrarRotasProjetos(app: FastifyInstance, deps: { repo: RepositorioProjetos; tenant: string; problema: Problema }) {
  const { repo, tenant, problema } = deps;
  const AUTOR = "dono";   // até a F2.3: usuário único
  const naoEncontrado = (r: FastifyReply) => problema(r, 404, "PROJETO_NAO_ENCONTRADO", "Projeto não encontrado");
  const normalizar = (doc: unknown) => normalizarProjeto(doc as Projeto, randomUUID);

  app.get<{ Querystring: { limite?: number } }>("/v1/projetos", {
    schema: { querystring: { type: "object", properties: { limite: { type: "integer", minimum: 1, maximum: 100 } } } },
  }, async (req) => ({ itens: await repo.listar(tenant, req.query.limite ?? 100), proximoCursor: null }));

  app.post<{ Body: { projeto: unknown } }>("/v1/projetos", { schema: { body: corpoProjeto } }, async (req, reply) => {
    const r = await repo.criar(tenant, normalizar(req.body.projeto), AUTOR);
    if (!r.ok) return problema(reply, 409, "PROJETO_JA_EXISTE", "Já existe um projeto com este identificador");
    return reply.code(201).header("etag", etag(r.registro.rev)).send(r.registro);
  });

  app.get<{ Params: { id: string } }>("/v1/projetos/:id", { schema: { params: paramId } }, async (req, reply) => {
    const r = await repo.obter(tenant, req.params.id);
    return r ? reply.header("etag", etag(r.rev)).send(r) : naoEncontrado(reply);
  });

  app.put<{ Params: { id: string }; Body: { projeto: unknown } }>("/v1/projetos/:id", { schema: { params: paramId, body: corpoProjeto } }, async (req, reply) => {
    const ifMatch = req.headers["if-match"];
    const revEsperada = typeof ifMatch === "string" ? Number(ifMatch.replace(/^W\//, "").replace(/"/g, "")) : NaN;
    if (!Number.isInteger(revEsperada)) return problema(reply, 428, "PRECONDICAO_OBRIGATORIA", "Informe a revisão atual no cabeçalho If-Match");
    const r = await repo.salvar(tenant, req.params.id, normalizar(req.body.projeto), revEsperada, AUTOR);
    if (r.ok) return reply.header("etag", etag(r.registro.rev)).send(r.registro);
    if (r.motivo === "nao-encontrado") return naoEncontrado(reply);
    return problema(reply, 409, "PROJETO_CONFLITO", "Este projeto foi alterado em outro lugar. Recarregue para continuar.", `Revisão atual: ${r.revAtual}`);
  });

  app.get<{ Params: { id: string }; Querystring: { limite?: number } }>("/v1/projetos/:id/revisoes", { schema: { params: paramId } }, async (req, reply) => {
    const r = await repo.revisoes(tenant, req.params.id, req.query.limite ?? 50);
    return r ? { itens: r, proximoCursor: null } : naoEncontrado(reply);
  });

  app.post<{ Params: { id: string }; Body: { dispositivoId: string; operacoes: { seq: number; comando: Comando }[] } }>(
    "/v1/projetos/:id/operacoes", { schema: { params: paramId, body: corpoOperacoes } }, async (req, reply) => {
      const r = await repo.aplicarOperacoes(tenant, req.params.id, req.body.dispositivoId, req.body.operacoes, AUTOR);
      return r ? reply.header("etag", etag(r.rev)).send(r) : naoEncontrado(reply);
    });
}
