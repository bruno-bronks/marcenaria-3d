// GET /v1/assinatura (contrato 1.28.0; SPEC-007 R9–R11a v1.5, F8.2). Todos os papéis leem; a tabela de preços só vai para o dono.
// A empresa vem SEMPRE do token. O cadastro-svc também chama esta rota, com o token do dono, para o limite de usuários.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { TokenInvalido, podeLerProjetos, type Autenticador, type Identidade } from "@esquadro/identidade";
import { IDS_PLANO, mesDeReferenciaIa } from "@esquadro/core";
import { ErroCobranca, type ResultadoConfirmacao, type ServicoAssinatura } from "./servico";
import { InfinitePayIndisponivel } from "./infinitepay";
import type { Cobranca } from "./repositorio";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const IDENTIDADE = Symbol("identidade-assinatura");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
const semCreditada = ({ creditada: _c, ...k }: Cobranca) => k;
const TEXTO = { type: "string", minLength: 1, maxLength: 200, pattern: "^[\x21-\x7e]+$" } as const;
const UUID = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

/** Limite simples em memória (uma réplica) para o webhook público: 60 por minuto por IP. */
function limitePorIp(maximo: number, janelaMs: number, agora: () => number) {
  const vistos = new Map<string, number[]>();
  return (ip: string) => {
    const t = agora();
    const lista = (vistos.get(ip) ?? []).filter((x) => x > t - janelaMs);
    if (lista.length >= maximo) { vistos.set(ip, lista); return false; }
    lista.push(t); vistos.set(ip, lista);
    if (vistos.size > 10_000) vistos.clear();   // memória limitada; o pior caso é afrouxar o limite por um minuto
    return true;
  };
}

export function registrarRotasAssinatura(raiz: FastifyInstance, deps: {
  servico: ServicoAssinatura; autenticar: Autenticador; problema: Problema; agora?: () => number;
  /** Projetos criados em [desdeMs, ateMs) — Z48. */
  contarProjetosNoMes: (tenant: string, desdeMs: number, ateMs: number) => Promise<number>;
  /** Consultas de IA usadas no mês (SPEC-006 R6); ausente = módulo de IA desligado (uso null). */
  consultasIaUsadas?: (tenant: string) => Promise<number>;
}) {
  const { servico, contarProjetosNoMes, consultasIaUsadas, autenticar, problema } = deps;
  const indisponivel = (reply: FastifyReply, e: unknown) => {
    reply.request.log.error({ erro: e instanceof InfinitePayIndisponivel ? e.message : e instanceof Error ? e.name : typeof e }, "cobranca.infinitepay_indisponivel");
    return problema(reply, 503, "SERVICO_INDISPONIVEL", "O provedor de pagamento não respondeu agora. Tente de novo em alguns minutos.");
  };
  const registrarResultado = (req: FastifyRequest, cobranca: string, origem: string, r: ResultadoConfirmacao) =>
    req.log[r === "transacao_reutilizada" ? "warn" : "info"]({ cobranca, origem, resultado: r }, "cobranca.confirmacao");

  // Webhook da InfinitePay (ADR-0021 §6): público, sem assinatura. O corpo só DISPARA a confirmação no servidor.
  const permitir = limitePorIp(60, 60_000, deps.agora ?? Date.now);
  raiz.post<{ Body: { order_nsu: string; invoice_slug?: string; transaction_nsu?: string } }>("/v1/cobrancas/webhook", {
    bodyLimit: 8 * 1024,
    schema: { body: { type: "object", required: ["order_nsu"], properties: { order_nsu: { type: "string", maxLength: 200 }, invoice_slug: { type: "string", maxLength: 200 }, transaction_nsu: { type: "string", maxLength: 200 } } } },
  }, async (req, reply) => {
    const ip = typeof req.headers["x-cliente-ip"] === "string" ? req.headers["x-cliente-ip"] : req.ip;
    if (!permitir(ip)) { reply.header("retry-after", "60"); return problema(reply, 429, "LIMITE_EXCEDIDO", "Muitas requisições"); }
    const { order_nsu: id, invoice_slug: slug, transaction_nsu: transacao } = req.body;
    // Sem os três dados não há como confirmar; resposta igual para cobrança existente ou não (não revela nada).
    if (!new RegExp(UUID).test(id) || !slug || !transacao) return { ok: true };
    try {
      const r = await servico.confirmar(id.toLowerCase(), transacao, slug, "webhook");
      if (r !== "desconhecida") registrarResultado(req, id, "webhook", r);
      return { ok: true };
    } catch (e) { return indisponivel(reply, e); }   // 503: a InfinitePay reenvia
  });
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
      const e = await servico.estado(id.tenant, id.organizacao);
      const mes = mesDeReferenciaIa(e.instante);
      const [noMes, consultas] = await Promise.all([
        contarProjetosNoMes(id.tenant, mes.inicioMs, mes.renovaEmMs), consultasIaUsadas ? consultasIaUsadas(id.tenant) : Promise.resolve(null),
      ]);
      const dono = id.papeis.includes("dono");
      return {
        // null = situação expirada (sem plano): limites zerados, só leitura (R9c).
        plano: e.efetivo.plano,
        situacao: e.efetivo.situacao,
        planoPago: e.fatos.planoPago,
        fimTeste: iso(e.fatos.fimTeste),
        fimPago: iso(e.fatos.fimPago),
        fimCarencia: iso(e.efetivo.fimCarencia),
        limites: e.plano
          ? { usuarios: e.plano.usuarios, projetosNoMes: e.plano.projetosNoMes, consultasIa: e.plano.creditosIa }
          : { usuarios: 0, projetosNoMes: 0, consultasIa: 0 },
        uso: { projetosNoMes: noMes, consultasIa: consultas, renovaEm: iso(mes.renovaEmMs) },
        // Avisos de cobrança são para quem paga (R11); cortesia não tem aviso.
        aviso: dono && e.aviso ? { tipo: e.aviso.tipo, ate: iso(e.aviso.ate) } : null,
        // R11a (F8.2): todos os papéis recebem, para a faixa das últimas 24 h (o dono assina; os outros falam com ele).
        exclusaoEm: iso(e.exclusaoEm),
        ...(dono ? { planos: servico.config.planos } : {}),
        cobrancaHabilitada: servico.config.cobrancaHabilitada,
        ...(dono ? { cobrancaPendente: await servico.repo.cobrancaPendente(id.tenant, (deps.agora ?? Date.now)()).then((k) => (k ? semCreditada(k) : null)) } : {}),
      };
    });

    app.post<{ Body: { plano: (typeof IDS_PLANO)[number]; ciclo: "mensal" | "anual" } }>("/v1/assinatura/cobrancas", {
      schema: { body: { type: "object", additionalProperties: false, required: ["plano", "ciclo"], properties: {
        plano: { type: "string", enum: [...IDS_PLANO] }, ciclo: { type: "string", enum: ["mensal", "anual"] } } } },
    }, async (req, reply) => {
      const id = (req as ComIdentidade)[IDENTIDADE]!;
      if (!id.papeis.includes("dono")) return problema(reply, 403, "SEM_PERMISSAO", "Só o dono da empresa assina um plano");
      try {
        const k = await servico.pedirCobranca(id.tenant, req.body.plano, req.body.ciclo, id.organizacao);
        req.log.info({ cobranca: k.id, plano: k.plano, ciclo: k.ciclo }, "cobranca.link");
        return reply.code(201).send(semCreditada(k));
      } catch (e) {
        if (e instanceof ErroCobranca) return problema(reply, e.status, e.codigo, e.titulo);
        return indisponivel(reply, e);
      }
    });

    app.post<{ Params: { cobrancaId: string }; Body: { slug: string; transactionNsu: string } }>("/v1/assinatura/cobrancas/:cobrancaId/confirmar", {
      schema: {
        params: { type: "object", required: ["cobrancaId"], properties: { cobrancaId: { type: "string", pattern: UUID } } },
        body: { type: "object", additionalProperties: false, required: ["slug", "transactionNsu"], properties: { slug: TEXTO, transactionNsu: TEXTO } },
      },
    }, async (req, reply) => {
      const id = (req as ComIdentidade)[IDENTIDADE]!;
      let r: ResultadoConfirmacao;
      try { r = await servico.confirmar(req.params.cobrancaId.toLowerCase(), req.body.transactionNsu, req.body.slug, "retorno", id.tenant); }
      catch (e) { return indisponivel(reply, e); }
      if (r === "desconhecida") return problema(reply, 404, "COBRANCA_NAO_ENCONTRADA", "Cobrança não encontrada");
      registrarResultado(req, req.params.cobrancaId, "retorno", r);
      return { resultado: r };
    });
  });
}
