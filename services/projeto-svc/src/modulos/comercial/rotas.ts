// Rotas de orçamentos (contrato 1.5.0, SPEC-003 R13–R14). Orçamento tem dados do cliente e preços:
// só dono e projetista emitem e leem (mesma regra da proposta — SPEC-005 R4a).
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { TokenInvalido, podeExportarComercial, type Autenticador, type Identidade } from "@esquadro/identidade";
import type { RepositorioComercial } from "./repositorio";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const IDENTIDADE = Symbol("identidade-comercial");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };
const ID = "^[A-Za-z0-9_.-]{1,64}$";
const UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

export function registrarRotasComercial(raiz: FastifyInstance, deps: { repo: RepositorioComercial; autenticar: Autenticador; problema: Problema; agora?: () => number }) {
  const { repo, autenticar, problema } = deps;
  const agora = deps.agora ?? Date.now;
  const quem = (req: FastifyRequest) => (req as ComIdentidade)[IDENTIDADE]!;

  raiz.register(async (app) => {
    app.addHook("onRequest", async (req, reply) => {   // antes de ler o corpo: sem login, nem parsing
      let id: Identidade | null;
      try { id = await autenticar(req.headers.authorization); }
      catch (e) { if (!(e instanceof TokenInvalido)) throw e; id = null; }
      if (!id) {
        reply.header("www-authenticate", 'Bearer realm="esquadro"');
        return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar");
      }
      if (!podeExportarComercial(id)) return problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite ver ou emitir orçamentos");
      (req as ComIdentidade)[IDENTIDADE] = id;
    });

    // criarOrcamento: emite direto a próxima versão, já congelada (não há rascunho persistido — F3-plano §3).
    app.post<{ Body: { projetoId: string; rev: number } }>("/v1/orcamentos", {
      schema: { body: { type: "object", required: ["projetoId", "rev"], additionalProperties: false,
        properties: { projetoId: { type: "string", pattern: ID }, rev: { type: "integer", minimum: 1 } } } },
    }, async (req, reply) => {
      const r = await repo.emitir(quem(req).tenant, req.body.projetoId, req.body.rev, quem(req).sujeito, agora());
      if (r.ok) {
        req.log.info({ projetoId: r.orcamento.projetoId, versao: r.orcamento.versao, total: r.orcamento.total }, "orcamento.emitido");
        return reply.code(201).header("location", `/v1/orcamentos/${r.orcamento.id}`).send(r.orcamento);
      }
      if (r.erro === "projeto-nao-encontrado") return problema(reply, 404, "PROJETO_NAO_ENCONTRADO", "Projeto não encontrado");
      if (r.erro === "revisao-diferente") {
        return reply.code(409).type("application/problem+json").send({ type: "https://esquadro.app/erros/PROJETO_REVISAO_DIFERENTE",
          title: "O projeto mudou. Aguarde salvar na nuvem e emita de novo.", status: 409, codigo: "PROJETO_REVISAO_DIFERENTE", revAtual: r.revAtual, instance: req.url });
      }
      if (r.erro === "medidas-estimadas") {
        req.log.info({ projetoId: req.body.projetoId, rev: req.body.rev }, "orcamento.recusado.medidas_estimadas");
        return problema(reply, 422, "PROJETO_MEDIDAS_ESTIMADAS", "As medidas do ambiente foram estimadas por fotos. Confira na obra antes de emitir.");
      }
      if (r.erro === "plano-com-sobra") {
        return reply.code(422).type("application/problem+json").send({ type: "https://esquadro.app/erros/ORC_PLANO_COM_SOBRA",
          title: "Há peças maiores que a chapa. Ajuste as medidas antes de emitir.", status: 422, codigo: "ORC_PLANO_COM_SOBRA", pecas: r.pecas, instance: req.url });
      }
      return reply.code(422).type("application/problem+json").send({ type: "https://esquadro.app/erros/ORC_ITEM_SEM_PRECO",
        title: "Há itens sem preço no catálogo. Cadastre os preços antes de emitir.", status: 422, codigo: "ORC_ITEM_SEM_PRECO", refs: r.refs, instance: req.url });
    });

    app.get<{ Params: { id: string } }>("/v1/projetos/:id/orcamentos", {
      schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", pattern: ID } } } },
    }, async (req) => ({ itens: await repo.listarDoProjeto(quem(req).tenant, req.params.id, agora()) }));

    app.get<{ Params: { id: string } }>("/v1/orcamentos/:id", {
      schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", pattern: UUID } } } },
    }, async (req, reply) => {
      const o = await repo.obter(quem(req).tenant, req.params.id, agora());
      if (o === "adulterado") {
        req.log.error({ orcamentoId: req.params.id }, "ORC_INTEGRIDADE: hash do orçamento não confere");
        return problema(reply, 500, "ORC_INTEGRIDADE", "Este orçamento não passou na verificação de integridade");
      }
      return o ? reply.header("etag", `"${o.hash}"`).send(o) : problema(reply, 404, "ORCAMENTO_NAO_ENCONTRADO", "Orçamento não encontrado");
    });
  });
}
