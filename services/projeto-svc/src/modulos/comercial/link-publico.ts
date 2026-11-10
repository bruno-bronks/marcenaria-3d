// Link público da proposta (ADR-0018). O token só existe em claro na criação; o banco guarda o SHA-256.
// Acesso anônimo: `comercial.resolver_link` (SECURITY DEFINER) devolve só (tenant, orçamento); o resto é lido SOB RLS.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { visaoDoCliente, type SnapshotOrcamento, type VisaoCliente } from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";
import { empresaNaProposta, lerLogoDaEmpresa, type ArquivoLogo } from "../empresa/repositorio";

export type Decisao = "aprovar" | "ajuste";
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Status como o cliente vê (mesma regra do resumo interno). */
const STATUS_SQL = `
  SELECT o.id, o.projeto_id, o.versao, o.projeto_rev, o.total_centavos, o.valido_ate, o.snapshot,
    (SELECT e.tipo FROM comercial.orcamento_evento e WHERE e.orcamento_id = o.id ORDER BY e.id DESC LIMIT 1) AS ultimo,
    (SELECT max(x.versao) FROM comercial.orcamento x WHERE x.projeto_id = o.projeto_id) AS mais_nova
  FROM comercial.orcamento o WHERE o.id = $1`;
interface LinhaStatus { id: string; projeto_id: string; versao: number; projeto_rev: number; total_centavos: string; valido_ate: Date; snapshot: SnapshotOrcamento; ultimo: string; mais_nova: number }

function statusAtual(l: LinhaStatus, agoraMs: number): string {
  if (["aprovado", "ajuste_pedido", "cancelado"].includes(l.ultimo)) return l.ultimo;
  if (l.versao < l.mais_nova) return "substituido";
  if (l.valido_ate.getTime() < agoraMs) return "expirado";
  return l.ultimo;
}

export type ResultadoDecisao =
  | { ok: true; status: "aprovado" | "ajuste_pedido"; repetida: boolean }
  | { ok: false; erro: "nao-encontrado" }
  | { ok: false; erro: "ja-decidido"; status: string }
  | { ok: false; erro: "indisponivel"; status: string };

export interface RepositorioLinkPublico {
  /** Gera um link novo (revoga os anteriores) e marca a versão como "enviado". Devolve o token em claro UMA vez. */
  criar(tenant: string, orcamentoId: string, autor: string, agoraMs: number): Promise<{ ok: true; token: string } | { ok: false; erro: "nao-encontrado" | "indisponivel"; status?: string }>;
  /** Visão do cliente com a identidade ATUAL da empresa dona do orçamento (SPEC-007 R26). */
  ver(token: string, agoraMs: number): Promise<VisaoCliente | null>;
  /** Logo da empresa dona do orçamento do link; null se o link não vale ou se não há logo. */
  logo(token: string): Promise<ArquivoLogo | null>;
  decidir(token: string, decisao: Decisao, quem: { nome?: string; comentario?: string; ip?: string }, agoraMs: number): Promise<ResultadoDecisao>;
}

export function criarRepositorioLinkPublico(pool: pg.Pool): RepositorioLinkPublico {
  /** Sem empresa definida: só o resolvedor (SECURITY DEFINER) enxerga a tabela de links. */
  async function resolver(token: string): Promise<{ tenant: string; orcamentoId: string } | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const r = await pool.query<{ tenant_id: string; orcamento_id: string }>("SELECT tenant_id, orcamento_id FROM comercial.resolver_link($1)", [hashToken(token)]);
    const l = r.rows[0];
    return l ? { tenant: l.tenant_id, orcamentoId: l.orcamento_id } : null;
  }

  return {
    criar: (tenant, orcamentoId, autor, agoraMs) => comTenant(pool, tenant, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('orcamento-decisao:' || $1))", [orcamentoId]);
      const l = (await c.query<LinhaStatus>(STATUS_SQL, [orcamentoId])).rows[0];
      if (!l) return { ok: false as const, erro: "nao-encontrado" as const };
      const status = statusAtual(l, agoraMs);
      if (status !== "emitido" && status !== "enviado") return { ok: false as const, erro: "indisponivel" as const, status };
      await c.query("UPDATE comercial.link_publico SET revogado_em = now() WHERE orcamento_id = $1 AND revogado_em IS NULL", [orcamentoId]);
      const token = randomBytes(32).toString("base64url");
      await c.query("INSERT INTO comercial.link_publico (tenant_id, id, orcamento_id, token_hash, criado_por) VALUES (public.tenant_atual(), $1, $2, $3, $4)",
        [randomUUID(), orcamentoId, hashToken(token), autor]);
      if (status === "emitido") await c.query("INSERT INTO comercial.orcamento_evento (tenant_id, orcamento_id, tipo, autor) VALUES (public.tenant_atual(), $1, 'enviado', $2)", [orcamentoId, autor]);
      return { ok: true as const, token };
    }),

    async ver(token, agoraMs) {
      const alvo = await resolver(token);
      if (!alvo) return null;
      return comTenant(pool, alvo.tenant, async (c) => {
        const l = (await c.query<LinhaStatus>(STATUS_SQL, [alvo.orcamentoId])).rows[0];
        return l ? visaoDoCliente(l.snapshot, l.versao, statusAtual(l, agoraMs), await empresaNaProposta(c)) : null;
      });
    },

    async logo(token) {
      const alvo = await resolver(token);
      return alvo ? comTenant(pool, alvo.tenant, lerLogoDaEmpresa) : null;
    },

    async decidir(token, decisao, quem, agoraMs) {
      const alvo = await resolver(token);
      if (!alvo) return { ok: false, erro: "nao-encontrado" };
      return comTenant(pool, alvo.tenant, async (c): Promise<ResultadoDecisao> => {
        // uma decisão por vez por orçamento: dois cliques simultâneos não geram dois eventos
        await c.query("SELECT pg_advisory_xact_lock(hashtext('orcamento-decisao:' || $1))", [alvo.orcamentoId]);
        const l = (await c.query<LinhaStatus>(STATUS_SQL, [alvo.orcamentoId])).rows[0];
        if (!l) return { ok: false, erro: "nao-encontrado" };
        const desejado = decisao === "aprovar" ? "aprovado" : "ajuste_pedido";
        const status = statusAtual(l, agoraMs);
        if (status === desejado) return { ok: true, status: desejado, repetida: true };               // idempotente
        if (status === "aprovado" || status === "ajuste_pedido") return { ok: false, erro: "ja-decidido", status };
        if (status !== "emitido" && status !== "enviado") return { ok: false, erro: "indisponivel", status };
        const detalhe = { nome: quem.nome?.trim().slice(0, 80) || null, comentario: quem.comentario?.trim().slice(0, 1000) || null, ip: quem.ip ?? null };
        await c.query("INSERT INTO comercial.orcamento_evento (tenant_id, orcamento_id, tipo, autor, detalhe) VALUES (public.tenant_atual(), $1, $2, 'cliente', $3)",
          [alvo.orcamentoId, desejado, detalhe]);
        if (desejado === "aprovado") {
          // ADR-0012: evento na MESMA transação da aprovação (alimenta a ordem de produção, F3.3).
          // Payload = contrato AsyncAPI OrcamentoAprovado (docs/contracts/asyncapi/esquadro-events.yaml).
          const assunto = "esquadro.comercial.orcamento.aprovado.v1";
          await c.query("INSERT INTO public.outbox (tenant_id, tipo, assunto, dados) VALUES (public.tenant_atual(), $1, $1, $2)",
            [assunto, { orcamentoId: l.id, projetoId: l.projeto_id, projetoRev: l.projeto_rev, versao: l.versao,
              totalCentavos: Number(l.total_centavos), aprovadoEm: new Date(agoraMs).toISOString() }]);
        }
        return { ok: true, status: desejado, repetida: false };
      });
    },
  };
}
