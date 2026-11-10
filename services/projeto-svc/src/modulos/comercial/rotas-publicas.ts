// Rotas do link público (ADR-0018). Criar o link exige login (dono/projetista); ver e decidir são ANÔNIMOS,
// pelo token. Token inválido ou revogado: sempre o mesmo 404, sem distinguir os casos (anti-enumeração).
import type { FastifyInstance, FastifyReply } from "fastify";
import { TokenInvalido, podeExportarComercial, type Autenticador, type Identidade } from "@esquadro/identidade";
import type { Decisao, RepositorioLinkPublico } from "./link-publico";
import { permitirCacheDaLogo, responderLogo } from "../empresa/http-logo";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const TOKEN = "^[A-Za-z0-9_-]{43}$";
const MENSAGEM_STATUS: Record<string, string> = {
  substituido: "Há uma versão mais nova desta proposta. Peça o link atualizado.",
  expirado: "Esta proposta passou da validade. Peça uma proposta atualizada.",
  cancelado: "Esta proposta foi cancelada.",
};

export function registrarRotasPublicas(raiz: FastifyInstance, deps: { repo: RepositorioLinkPublico; autenticar: Autenticador; problema: Problema; agora?: () => number }) {
  const { repo, autenticar, problema } = deps;
  const agora = deps.agora ?? Date.now;
  const naoEncontrado = (r: FastifyReply) => problema(r, 404, "PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada. Confira o link recebido.");

  // ---- autenticado: gerar o link (marca a versão como "enviado") ----
  raiz.register(async (app) => {
    app.addHook("onRequest", async (req, reply) => {
      let id: Identidade | null;
      try { id = await autenticar(req.headers.authorization); }
      catch (e) { if (!(e instanceof TokenInvalido)) throw e; id = null; }
      if (!id) { reply.header("www-authenticate", 'Bearer realm="esquadro"'); return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar"); }
      if (!podeExportarComercial(id)) return problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite enviar propostas");
      (req as unknown as { identidade: Identidade }).identidade = id;
    });
    app.post<{ Params: { id: string } }>("/v1/orcamentos/:id/link", {
      schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", pattern: UUID } } } },
    }, async (req, reply) => {
      const id = (req as unknown as { identidade: Identidade }).identidade;
      const r = await repo.criar(id.tenant, req.params.id, id.sujeito, agora());
      if (r.ok) return reply.code(201).send({ token: r.token, caminho: `/p/o/${r.token}` });
      if (r.erro === "nao-encontrado") return problema(reply, 404, "ORCAMENTO_NAO_ENCONTRADO", "Orçamento não encontrado");
      return problema(reply, 409, "ORCAMENTO_INDISPONIVEL", MENSAGEM_STATUS[r.status ?? ""] ?? `Esta versão está "${r.status}" e não pode mais ser enviada.`);
    });
  });

  // ---- anônimo: o cliente vê e decide ----
  raiz.get<{ Params: { token: string } }>("/v1/publico/propostas/:token", {
    schema: { params: { type: "object", required: ["token"], properties: { token: { type: "string", pattern: TOKEN } } } },
  }, async (req, reply) => {
    const v = await repo.ver(req.params.token, agora());
    return v ?? naoEncontrado(reply);
  });

  // Logo da empresa na página pública (R26): o escopo é o token, como nas outras rotas anônimas.
  raiz.register(async (pub) => {
    permitirCacheDaLogo(pub);
    pub.get<{ Params: { token: string } }>("/v1/publico/propostas/:token/logo", {
      schema: { params: { type: "object", required: ["token"], properties: { token: { type: "string", pattern: TOKEN } } } },
    }, async (req, reply) => {
      const l = await repo.logo(req.params.token);
      return l ? responderLogo(req, reply, l) : naoEncontrado(reply);
    });
  });

  raiz.post<{ Params: { token: string }; Body: { decisao: Decisao; nome?: string; comentario?: string } }>("/v1/publico/propostas/:token/decisao", {
    bodyLimit: 8 * 1024,
    schema: {
      params: { type: "object", required: ["token"], properties: { token: { type: "string", pattern: TOKEN } } },
      body: { type: "object", required: ["decisao"], additionalProperties: false, properties: {
        decisao: { type: "string", enum: ["aprovar", "ajuste"] },
        nome: { type: "string", maxLength: 80 },
        comentario: { type: "string", maxLength: 1000 },
      } },
    },
  }, async (req, reply) => {
    const ip = typeof req.headers["x-cliente-ip"] === "string" ? req.headers["x-cliente-ip"].slice(0, 64) : undefined;   // definido pelo BFF
    const r = await repo.decidir(req.params.token, req.body.decisao, { nome: req.body.nome, comentario: req.body.comentario, ip }, agora());
    if (r.ok) {
      req.log.info({ status: r.status, repetida: r.repetida }, "orcamento.decisao.cliente");   // sem nome, comentário nem IP no log
      return { status: r.status };
    }
    if (r.erro === "nao-encontrado") return naoEncontrado(reply);
    if (r.erro === "ja-decidido") return problema(reply, 409, "PROPOSTA_JA_DECIDIDA", r.status === "aprovado" ? "Esta proposta já foi aprovada." : "O ajuste desta proposta já foi pedido.");
    return problema(reply, 409, "PROPOSTA_INDISPONIVEL", MENSAGEM_STATUS[r.status] ?? "Esta proposta não aceita mais decisões.");
  });
}
