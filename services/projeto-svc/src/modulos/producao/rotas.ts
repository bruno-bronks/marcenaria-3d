// Rotas de ordens de produção (ADR-0019, contrato 1.7.0). Ver: dono, projetista, produção. Mudar status: dono, produção.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { TokenInvalido, podeAtualizarOrdem, podeVerOrdens, type Autenticador, type Identidade } from "@esquadro/identidade";
import { STATUS_ORDEM, type RepositorioProducao, type StatusOrdem } from "./repositorio";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const IDENTIDADE = Symbol("identidade-producao");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };
const UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const paramId = { type: "object", required: ["id"], properties: { id: { type: "string", pattern: UUID } } } as const;
const ROTULO: Record<StatusOrdem, string> = { a_fazer: "a fazer", em_producao: "em produção", pronta: "pronta", entregue: "entregue", cancelada: "cancelada" };

export function registrarRotasProducao(raiz: FastifyInstance, deps: { repo: RepositorioProducao; autenticar: Autenticador; problema: Problema }) {
  const { repo, autenticar, problema } = deps;
  const quem = (req: FastifyRequest) => (req as ComIdentidade)[IDENTIDADE]!;

  raiz.register(async (app) => {
    app.addHook("onRequest", async (req, reply) => {   // antes de ler o corpo: sem login, nem parsing
      let id: Identidade | null;
      try { id = await autenticar(req.headers.authorization); }
      catch (e) { if (!(e instanceof TokenInvalido)) throw e; id = null; }
      if (!id) { reply.header("www-authenticate", 'Bearer realm="esquadro"'); return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar"); }
      if (!podeVerOrdens(id)) return problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite ver ordens de produção");
      (req as ComIdentidade)[IDENTIDADE] = id;
    });

    app.get<{ Querystring: { status?: StatusOrdem } }>("/v1/ordens", {
      schema: { querystring: { type: "object", additionalProperties: false, properties: { status: { type: "string", enum: [...STATUS_ORDEM] } } } },
    }, async (req) => ({ itens: await repo.listar(quem(req).tenant, req.query.status) }));

    app.get<{ Params: { id: string } }>("/v1/ordens/:id", { schema: { params: paramId } }, async (req, reply) => {
      const o = await repo.obter(quem(req).tenant, req.params.id);
      return o ?? problema(reply, 404, "ORDEM_NAO_ENCONTRADA", "Ordem de produção não encontrada");
    });

    app.post<{ Params: { id: string }; Body: { status: StatusOrdem } }>("/v1/ordens/:id/status", {
      schema: { params: paramId, body: { type: "object", required: ["status"], additionalProperties: false, properties: { status: { type: "string", enum: [...STATUS_ORDEM] } } } },
    }, async (req, reply) => {
      if (!podeAtualizarOrdem(quem(req))) return problema(reply, 403, "SEM_PERMISSAO", "Só o dono e a produção mudam o status da ordem");
      const r = await repo.mudarStatus(quem(req).tenant, req.params.id, req.body.status, quem(req).sujeito);
      if (r.ok) return r.ordem;
      if (r.erro === "nao-encontrada") return problema(reply, 404, "ORDEM_NAO_ENCONTRADA", "Ordem de produção não encontrada");
      return problema(reply, 409, "ORDEM_TRANSICAO_INVALIDA", `Uma ordem ${ROTULO[r.de]} não pode passar para ${ROTULO[req.body.status]}.`,
        r.permitidas.length ? `Próximos passos possíveis: ${r.permitidas.map((s) => ROTULO[s]).join(", ")}.` : "Esta ordem está encerrada.");
    });

    // Base técnica para os arquivos de produção (producao-svc): projeto congelado da versão aprovada, sem preços.
    app.get<{ Params: { id: string } }>("/v1/ordens/:id/base-producao", { schema: { params: paramId } }, async (req, reply) => {
      const b = await repo.baseProducao(quem(req).tenant, req.params.id);
      return b ?? problema(reply, 404, "ORDEM_NAO_ENCONTRADA", "Ordem de produção não encontrada");
    });
  });
}
