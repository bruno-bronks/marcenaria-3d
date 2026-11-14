// Módulo de produção (F3.3, ADR-0019): ordens criadas a partir da aprovação; base de produção SEM preços.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { ItemCatalogoCentavos, SnapshotOrcamento } from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";

export const STATUS_ORDEM = ["a_fazer", "em_producao", "pronta", "entregue", "cancelada"] as const;
export type StatusOrdem = (typeof STATUS_ORDEM)[number];

/** Máquina de estados da ordem: só avança; cancela de qualquer ponto, menos depois de entregue. */
export const TRANSICOES: Record<StatusOrdem, StatusOrdem[]> = {
  a_fazer: ["em_producao", "cancelada"],
  em_producao: ["pronta", "cancelada"],
  pronta: ["entregue", "cancelada"],
  entregue: [],
  cancelada: [],
};

export interface ResumoOrdem {
  id: string; numero: number; codigo: string; status: StatusOrdem; projetoId: string; projeto: string;
  versao: number; projetoRev: number; criadaEm: string; atualizadaEm: string;
}

/** Só o técnico: o que a produção precisa para cortar e montar. Nada de preço, margem ou dado do cliente. */
export interface BaseProducao {
  ordemId: string; codigo: string; projetoRev: number;
  projeto: Omit<SnapshotOrcamento["projeto"], "client" | "settings"> & { settings: Pick<SnapshotOrcamento["config"], "sheetL" | "sheetW" | "kerf" | "trim" | "chargeMode" | "perdaFita" | "corte"> };
  itens: Pick<ItemCatalogoCentavos, "ref" | "nome" | "fab" | "tipo" | "cor" | "tex">[];
}

export type ResultadoStatus =
  | { ok: true; ordem: ResumoOrdem }
  | { ok: false; erro: "nao-encontrada" }
  | { ok: false; erro: "transicao-invalida"; de: StatusOrdem; permitidas: StatusOrdem[] };

export interface RepositorioProducao {
  /** Consumidor da outbox: cria a ordem da versão aprovada (idempotente). `t` já está sob o RLS da empresa. */
  criarDaAprovacao(t: pg.PoolClient, dados: { orcamentoId: string; projetoId: string; projetoRev: number; versao: number }): Promise<boolean>;
  listar(tenant: string, status?: StatusOrdem): Promise<ResumoOrdem[]>;
  obter(tenant: string, id: string): Promise<(ResumoOrdem & { eventos: { de: string | null; para: string; em: string; autor: string }[] }) | null>;
  mudarStatus(tenant: string, id: string, para: StatusOrdem, autor: string): Promise<ResultadoStatus>;
  baseProducao(tenant: string, id: string): Promise<BaseProducao | null>;
}

interface Linha { id: string; numero: number; status: StatusOrdem; projeto_id: string; projeto: string; versao: number; projeto_rev: number; criada_em: Date; atualizada_em: Date }
const SELECAO = `
  SELECT o.id, o.numero, o.status, o.projeto_id, (q.snapshot->'projeto'->>'name') AS projeto, o.versao, o.projeto_rev, o.criada_em, o.atualizada_em
  FROM producao.ordem o JOIN comercial.orcamento q ON q.id = o.orcamento_id`;
export const codigoOrdem = (n: number) => `OP-${String(n).padStart(4, "0")}`;
const resumo = (l: Linha): ResumoOrdem => ({
  id: l.id, numero: l.numero, codigo: codigoOrdem(l.numero), status: l.status, projetoId: l.projeto_id, projeto: l.projeto ?? "",
  versao: l.versao, projetoRev: l.projeto_rev, criadaEm: l.criada_em.toISOString(), atualizadaEm: l.atualizada_em.toISOString(),
});

export function criarRepositorioProducao(pool: pg.Pool): RepositorioProducao {
  return {
    async criarDaAprovacao(t, d) {
      await t.query("SELECT pg_advisory_xact_lock(hashtext('ordem-numero:' || public.tenant_atual()::text))");
      const r = await t.query<{ id: string }>(
        `INSERT INTO producao.ordem (tenant_id, id, numero, orcamento_id, projeto_id, projeto_rev, versao, status)
         SELECT public.tenant_atual(), $1, coalesce(max(numero), 0) + 1, $2, $3, $4, $5, 'a_fazer' FROM producao.ordem
         ON CONFLICT (tenant_id, orcamento_id) DO NOTHING RETURNING id`,
        [randomUUID(), d.orcamentoId, d.projetoId, d.projetoRev, d.versao]);
      if (!r.rows[0]) return false;   // já existia: reprocessamento não duplica
      await t.query("INSERT INTO producao.ordem_evento (tenant_id, ordem_id, de, para, autor) VALUES (public.tenant_atual(), $1, NULL, 'a_fazer', 'sistema')", [r.rows[0].id]);
      return true;
    },

    listar: (tenant, status) => comTenant(pool, tenant, async (c) =>
      (await c.query<Linha>(`${SELECAO} ${status ? "WHERE o.status = $1" : ""} ORDER BY o.numero DESC LIMIT 200`, status ? [status] : [])).rows.map(resumo)),

    obter: (tenant, id) => comTenant(pool, tenant, async (c) => {
      const l = (await c.query<Linha>(`${SELECAO} WHERE o.id = $1`, [id])).rows[0];
      if (!l) return null;
      const eventos = (await c.query<{ de: string | null; para: string; em: Date; autor: string }>(
        "SELECT de, para, em, autor FROM producao.ordem_evento WHERE ordem_id = $1 ORDER BY id", [id])).rows.map((e) => ({ ...e, em: e.em.toISOString() }));
      return { ...resumo(l), eventos };
    }),

    mudarStatus: (tenant, id, para, autor) => comTenant(pool, tenant, async (c): Promise<ResultadoStatus> => {
      const atual = (await c.query<{ status: StatusOrdem }>("SELECT status FROM producao.ordem WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (!atual) return { ok: false, erro: "nao-encontrada" };
      const permitidas = TRANSICOES[atual.status];
      if (!permitidas.includes(para)) return { ok: false, erro: "transicao-invalida", de: atual.status, permitidas };
      await c.query("UPDATE producao.ordem SET status = $2, atualizada_em = now() WHERE id = $1", [id, para]);
      await c.query("INSERT INTO producao.ordem_evento (tenant_id, ordem_id, de, para, autor) VALUES (public.tenant_atual(), $1, $2, $3, $4)", [id, atual.status, para, autor]);
      return { ok: true, ordem: resumo((await c.query<Linha>(`${SELECAO} WHERE o.id = $1`, [id])).rows[0]!) };
    }),

    baseProducao: (tenant, id) => comTenant(pool, tenant, async (c) => {
      const l = (await c.query<{ numero: number; projeto_rev: number; snapshot: SnapshotOrcamento }>(
        "SELECT o.numero, o.projeto_rev, q.snapshot FROM producao.ordem o JOIN comercial.orcamento q ON q.id = o.orcamento_id WHERE o.id = $1", [id])).rows[0];
      if (!l) return null;
      const { client: _cliente, settings: _s, ...tecnico } = l.snapshot.projeto;
      const cfg = l.snapshot.config;
      return {
        ordemId: id, codigo: codigoOrdem(l.numero), projetoRev: l.projeto_rev,
        // corte só quando o orçamento o tinha (SPEC-002 R14): ausente = rápida, como foi orçado
        projeto: { ...tecnico, settings: { sheetL: cfg.sheetL, sheetW: cfg.sheetW, kerf: cfg.kerf, trim: cfg.trim, chargeMode: cfg.chargeMode, perdaFita: cfg.perdaFita, ...(cfg.corte ? { corte: cfg.corte } : {}) } },
        itens: l.snapshot.itens.map(({ ref, nome, fab, tipo, cor, tex }) => ({ ref, nome, fab, tipo, cor, tex })),
      };
    }),
  };
}
