// Consultas de IA (contrato 1.28.0; SPEC-006 R6 v1.8, R17; ADR-0023 §6–7). A empresa vem SEMPRE do token.
// O caminho e os campos continuam "créditos" no contrato (compatibilidade); na tela, "consultas de IA".
// - GET /v1/creditos-ia: todos os papéis leem o saldo do mês.
// - /interno/creditos-ia/*: só o ia-svc chama (o BFF só repassa /v1/*; NetworkPolicy), com o token do usuário.
//   Débito e estorno: dono e projetista (qualquer uso); produção só perguntas (SPEC-006 R20, v1.3).
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { TokenInvalido, podeEscreverProjetos, podeLerProjetos, type Autenticador, type Identidade } from "@esquadro/identidade";
import { TIPOS_USO_IA, type TipoUsoIa } from "@esquadro/core";
import type { SaldoIa, ServicoCreditosIa } from "./creditos-ia";
import { dataBrasilia, planoExpirado } from "./erros";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const IDENTIDADE = Symbol("identidade-creditos-ia");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };
const UUID = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

/** Décimos → consultas com uma casa (o histórico de antes da v1.8 tem débitos de 0,2). */
const creditos = (decimos: number) => decimos / 10;

export const corpoCreditosIa = (s: SaldoIa) => ({
  plano: s.plano, limite: creditos(s.limite), usados: creditos(s.usados), restantes: creditos(s.restantes), renovaEm: new Date(s.renovaEm).toISOString(),
});

export function registrarRotasCreditosIa(raiz: FastifyInstance, deps: { servico: ServicoCreditosIa; autenticar: Autenticador; problema: Problema }) {
  const { servico, autenticar, problema } = deps;
  raiz.register(async (app) => {
    app.addHook("onRequest", async (req, reply) => {
      let id: Identidade | null;
      try { id = await autenticar(req.headers.authorization); }
      catch (e) { if (!(e instanceof TokenInvalido)) throw e; req.log.info({ motivo: e.message }, "token recusado"); id = null; }
      if (!id) { reply.header("www-authenticate", 'Bearer realm="esquadro"'); return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar"); }
      if (!podeLerProjetos(id)) return problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite esta ação");
      (req as ComIdentidade)[IDENTIDADE] = id;
    });
    const quem = (req: FastifyRequest) => (req as ComIdentidade)[IDENTIDADE]!;
    const semPermissao = (reply: FastifyReply) => problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite este uso da IA");
    const soPerguntas = (id: Identidade) => !podeEscreverProjetos(id) && id.papeis.includes("producao");

    app.get("/v1/creditos-ia", async (req) => corpoCreditosIa(await servico.saldo(quem(req).tenant, quem(req).organizacao)));

    app.post<{ Body: { execucaoId: string; tipo: TipoUsoIa } }>("/interno/creditos-ia/consumos", {
      bodyLimit: 4 * 1024,
      schema: { body: { type: "object", additionalProperties: false, required: ["execucaoId", "tipo"], properties: {
        execucaoId: { type: "string", pattern: UUID }, tipo: { type: "string", enum: [...TIPOS_USO_IA] } } } },
    }, async (req, reply) => {
      const id = quem(req);
      if (!podeEscreverProjetos(id) && !(soPerguntas(id) && req.body.tipo === "pergunta")) return semPermissao(reply);
      const r = await servico.debitar(id.tenant, req.body.execucaoId.toLowerCase(), req.body.tipo, id.organizacao);
      req.log.info({ execucao: req.body.execucaoId, tipo: req.body.tipo, resultado: r.resultado, restantes: r.saldo.restantes }, "ia.creditos.debito");
      if (r.resultado === "expirado") return planoExpirado(reply, "ia", r.saldo.jaPagou);
      if (r.resultado === "sem_saldo") {
        return problema(reply, 429, "IA_LIMITE_PLANO", "As consultas de IA deste mês acabaram",
          `As consultas renovam em ${dataBrasilia(r.saldo.renovaEm)}. Para ter mais consultas, mude de plano.`);
      }
      return reply.code(r.resultado === "debitado" ? 201 : 200).send({ restantes: creditos(r.saldo.restantes) });
    });

    app.delete<{ Params: { execucaoId: string } }>("/interno/creditos-ia/consumos/:execucaoId", {
      schema: { params: { type: "object", required: ["execucaoId"], properties: { execucaoId: { type: "string", pattern: UUID } } } },
    }, async (req, reply) => {
      const id = quem(req);
      if (!podeEscreverProjetos(id) && !soPerguntas(id)) return semPermissao(reply);
      await servico.estornar(id.tenant, req.params.execucaoId.toLowerCase(), soPerguntas(id) ? "pergunta" : undefined);
      req.log.info({ execucao: req.params.execucaoId }, "ia.creditos.estorno");
      return reply.code(204).send();
    });
  });
}
