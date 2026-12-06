// Módulo comercial (F3.1): emissão de orçamentos imutáveis. Esquema `comercial`, RLS por tenant.
// A emissão roda numa transação só: trava por projeto (versões sem buraco), confere a revisão, lê o catálogo
// da empresa, congela com o @esquadro/core e grava a foto + o evento "emitido". Projeto com medidas estimadas por
// fotos não é emitido (SPEC-003 R13 v1.3, Z44).
import { randomUUID } from "node:crypto";
import type pg from "pg";
import {
  catalogoEfetivo, congelarOrcamento, hashOrcamento, itemDeCentavos,
  type ItemCatalogoCentavos, type ProjetoNormalizado, type SnapshotOrcamento,
} from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";

export type StatusOrcamento = "emitido" | "enviado" | "aprovado" | "ajuste_pedido" | "cancelado" | "expirado" | "substituido";

export interface ResumoOrcamento {
  id: string; projetoId: string; versao: number; projetoRev: number; status: StatusOrcamento;
  total: number; emitidoEm: string; validoAte: string; emitidoPor: string;
}
export interface OrcamentoCompleto extends ResumoOrcamento {
  hash: string; snapshot: SnapshotOrcamento; eventos: { tipo: string; em: string; autor: string }[];
}

export type ResultadoEmissao =
  | { ok: true; orcamento: ResumoOrcamento }
  | { ok: false; erro: "projeto-nao-encontrado" }
  | { ok: false; erro: "revisao-diferente"; revAtual: number }
  | { ok: false; erro: "medidas-estimadas" }
  | { ok: false; erro: "item-sem-preco"; refs: string[] }
  | { ok: false; erro: "plano-com-sobra"; pecas: string[] };

export interface RepositorioComercial {
  emitir(tenant: string, projetoId: string, rev: number, autor: string, agoraMs: number): Promise<ResultadoEmissao>;
  listarDoProjeto(tenant: string, projetoId: string, agoraMs: number): Promise<ResumoOrcamento[]>;
  obter(tenant: string, id: string, agoraMs: number): Promise<OrcamentoCompleto | "adulterado" | null>;
}

interface Linha {
  id: string; projeto_id: string; versao: number; projeto_rev: number; total_centavos: string;
  emitido_em: Date; valido_ate: Date; emitido_por: string; ultimo_evento: string; versao_mais_nova: number;
}

/** Status atual: último evento; sem decisão do cliente, vira "substituído" (há versão nova) ou "expirado" (validade). */
function status(l: Linha, agoraMs: number): StatusOrcamento {
  const ev = l.ultimo_evento as StatusOrcamento;
  if (ev === "aprovado" || ev === "ajuste_pedido" || ev === "cancelado") return ev;
  if (l.versao < l.versao_mais_nova) return "substituido";
  if (l.valido_ate.getTime() < agoraMs) return "expirado";
  return ev;
}

const resumo = (l: Linha, agoraMs: number): ResumoOrcamento => ({
  id: l.id, projetoId: l.projeto_id, versao: l.versao, projetoRev: l.projeto_rev, status: status(l, agoraMs),
  total: Number(l.total_centavos), emitidoEm: l.emitido_em.toISOString(), validoAte: l.valido_ate.toISOString(), emitidoPor: l.emitido_por,
});

const SELECAO = `
  SELECT o.id, o.projeto_id, o.versao, o.projeto_rev, o.total_centavos, o.emitido_em, o.valido_ate, o.emitido_por,
         (SELECT e.tipo FROM comercial.orcamento_evento e WHERE e.orcamento_id = o.id ORDER BY e.id DESC LIMIT 1) AS ultimo_evento,
         (SELECT max(x.versao) FROM comercial.orcamento x WHERE x.projeto_id = o.projeto_id) AS versao_mais_nova
  FROM comercial.orcamento o`;

export function criarRepositorioComercial(pool: pg.Pool): RepositorioComercial {
  return {
    emitir: (tenant, projetoId, rev, autor, agoraMs) => comTenant(pool, tenant, async (c): Promise<ResultadoEmissao> => {
      // Uma emissão por projeto de cada vez: versões sequenciais sem buraco mesmo com cliques simultâneos.
      await c.query("SELECT pg_advisory_xact_lock(hashtext('orcamento:' || $1 || ':' || $2))", [tenant, projetoId]);
      const p = await c.query<{ rev: number; documento: ProjetoNormalizado }>("SELECT rev, documento FROM projeto WHERE id = $1", [projetoId]);
      const proj = p.rows[0];
      if (!proj) return { ok: false, erro: "projeto-nao-encontrado" };
      if (proj.rev !== rev) return { ok: false, erro: "revisao-diferente", revAtual: proj.rev };
      // Z44: medidas estimadas por fotos e não conferidas na obra não viram orçamento (nada é gravado).
      if (proj.documento.room?.medidasEstimadas === true) return { ok: false, erro: "medidas-estimadas" };

      const itens = (await c.query<{ item: ItemCatalogoCentavos }>("SELECT item FROM catalogo.item")).rows.map((x) => itemDeCentavos(x.item));
      const r = congelarOrcamento({ ...proj.documento, id: projetoId }, rev, catalogoEfetivo(itens), agoraMs);
      if (!r.ok) return r.erro === "ORC_ITEM_SEM_PRECO" ? { ok: false, erro: "item-sem-preco", refs: r.refs } : { ok: false, erro: "plano-com-sobra", pecas: r.pecas };

      const versao = (await c.query<{ v: number }>("SELECT coalesce(max(versao), 0) + 1 AS v FROM comercial.orcamento WHERE projeto_id = $1", [projetoId])).rows[0]!.v;
      const id = randomUUID();
      await c.query(
        `INSERT INTO comercial.orcamento (tenant_id, id, projeto_id, versao, projeto_rev, snapshot, hash, total_centavos, emitido_em, valido_ate, emitido_por)
         VALUES (public.tenant_atual(), $1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0), to_timestamp($9 / 1000.0), $10)`,
        [id, projetoId, versao, rev, r.snapshot, r.hash, r.snapshot.resultado.total, r.snapshot.emitidoEmMs, r.snapshot.validoAteMs, autor]);
      await c.query("INSERT INTO comercial.orcamento_evento (tenant_id, orcamento_id, tipo, autor) VALUES (public.tenant_atual(), $1, 'emitido', $2)", [id, autor]);
      const l = (await c.query<Linha>(`${SELECAO} WHERE o.id = $1`, [id])).rows[0]!;
      return { ok: true, orcamento: resumo(l, agoraMs) };
    }),

    listarDoProjeto: (tenant, projetoId, agoraMs) => comTenant(pool, tenant, async (c) =>
      (await c.query<Linha>(`${SELECAO} WHERE o.projeto_id = $1 ORDER BY o.versao DESC`, [projetoId])).rows.map((l) => resumo(l, agoraMs))),

    obter: (tenant, id, agoraMs) => comTenant(pool, tenant, async (c) => {
      const l = (await c.query<Linha & { hash: string; snapshot: SnapshotOrcamento }>(
        `SELECT q.*, o.hash, o.snapshot FROM (${SELECAO} WHERE o.id = $1) q JOIN comercial.orcamento o ON o.id = q.id`, [id])).rows[0];
      if (!l) return null;
      // Integridade a cada leitura: foto alterada no banco não é servida (o recálculo completo roda nos testes).
      if (hashOrcamento(l.snapshot) !== l.hash) return "adulterado";
      const eventos = (await c.query<{ tipo: string; em: Date; autor: string }>(
        "SELECT tipo, em, autor FROM comercial.orcamento_evento WHERE orcamento_id = $1 ORDER BY id", [id])).rows
        .map((e) => ({ tipo: e.tipo, em: e.em.toISOString(), autor: e.autor }));
      return { ...resumo(l, agoraMs), hash: l.hash, snapshot: l.snapshot, eventos };
    }),
  };
}
