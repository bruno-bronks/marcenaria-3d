// GET /v1/assinatura (contrato 1.12.0; SPEC-007 R9–R11). Todos os papéis leem; a tabela de preços só vai para o dono.
// A empresa vem SEMPRE do token. O cadastro-svc também chama esta rota, com o token do dono, para o limite de usuários.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { TokenInvalido, podeLerProjetos, type Autenticador, type Identidade } from "@esquadro/identidade";
import type { ServicoAssinatura } from "./servico";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const IDENTIDADE = Symbol("identidade-assinatura");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());

export function registrarRotasAssinatura(raiz: FastifyInstance, deps: {
  servico: ServicoAssinatura; contarProjetosAtivos: (tenant: string) => Promise<number>; autenticar: Autenticador; problema: Problema;
}) {
  const { servico, contarProjetosAtivos, autenticar, problema } = deps;
  raiz.register(async (app) => {
    app.addHook("onRequest", async (req, reply) => {
      let id: Identidade | null;
      try { id = await autenticar(req.headers.authorization); }
      catch (e) { if (!(e instanceof TokenInvalido)) throw e; req.log.info({ motivo: e.message }, "token recusado"); id = null; }
      if (!id) { reply.header("www-authenticate", 'Bearer realm="esquadro"'); return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar"); }
      if (!podeLerProjetos(id)) return problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite esta ação");
      (req as ComIdentidade)[IDENTIDADE] = id;
    });

    app.get("/v1/assinatura", async (req) => {
      const id = (req as ComIdentidade)[IDENTIDADE]!;
      const [e, ativos] = await Promise.all([servico.estado(id.tenant), contarProjetosAtivos(id.tenant)]);
      const dono = id.papeis.includes("dono");
      return {
        plano: e.efetivo.plano,
        situacao: e.efetivo.situacao,
        planoPago: e.fatos.planoPago,
        fimTeste: iso(e.fatos.fimTeste),
        fimPago: iso(e.fatos.fimPago),
        fimCarencia: iso(e.efetivo.fimCarencia),
        limites: { usuarios: e.plano.usuarios, projetosAtivos: e.plano.projetosAtivos },
        uso: { projetosAtivos: ativos },
        // Avisos de cobrança são para quem paga (R11); cortesia não tem aviso.
        aviso: dono && e.aviso ? { tipo: e.aviso.tipo, ate: iso(e.aviso.ate) } : null,
        ...(dono ? { planos: servico.config.planos } : {}),
        cobrancaHabilitada: servico.config.cobrancaHabilitada,
      };
    });
  });
}
