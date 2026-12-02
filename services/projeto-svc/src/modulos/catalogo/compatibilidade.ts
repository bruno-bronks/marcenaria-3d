// Mapa de compatibilidade da empresa (F5.4; SPEC-006 R8, R22–R24; Z41; ADR-0025): porta + adaptador Postgres.
// Tabela `catalogo.compatibilidade` sob RLS. A validação é a do core (validarAresta) contra o catálogo EFETIVO da empresa,
// feita dentro da mesma transação que conta e grava, sob a trava consultiva da empresa.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import {
  LIMITES_COMPATIBILIDADE, catalogoEfetivo, itemDeCentavos, validarAresta,
  type Aresta, type ItemCatalogoCentavos, type NovaAresta, type RequisitoFerragem,
} from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";

export type ResultadoInsercaoAresta =
  | { ok: true; aresta: Aresta }
  | { ok: false; motivo: "invalida"; detalhe: string }
  | { ok: false; motivo: "duplicada" }
  | { ok: false; motivo: "limite" };

export interface RepositorioCompatibilidade {
  /** Todas as arestas da empresa (inclusive as que o catálogo de agora não valida mais), em ordem de cadastro. */
  listar(tenant: string): Promise<Aresta[]>;
  /** Valida contra o catálogo efetivo, confere duplicata e limite e grava, tudo numa transação com trava por empresa. */
  inserir(tenant: string, autor: string, nova: unknown): Promise<ResultadoInsercaoAresta>;
  /** Remove de verdade. false = não existe nesta empresa. */
  remover(tenant: string, id: string): Promise<boolean>;
}

interface LinhaAresta {
  id: string; tipo: Aresta["tipo"]; de: string; para: string | null; requisito: RequisitoFerragem | null; nota: string | null;
  criado_em: Date; criado_por: string;
}
const COLUNAS = "id::text AS id, tipo, de, para, requisito, nota, criado_em, criado_por";

/** Linha do banco → schema `ArestaCompatibilidade` (campos ausentes ficam fora do JSON, não `null`). */
export function paraAresta(r: LinhaAresta): Aresta {
  return {
    id: r.id, tipo: r.tipo, de: r.de,
    ...(r.para !== null ? { para: r.para } : {}),
    ...(r.requisito !== null ? { requisito: r.requisito } : {}),
    ...(r.nota !== null ? { nota: r.nota } : {}),
    criadoEm: r.criado_em.toISOString(), criadoPor: r.criado_por,
  };
}

export function criarRepositorioCompatibilidade(pool: pg.Pool): RepositorioCompatibilidade {
  return {
    listar: (tenant) => comTenant(pool, tenant, async (c) => (await c.query<LinhaAresta>(
      `SELECT ${COLUNAS} FROM catalogo.compatibilidade ORDER BY ordem LIMIT $1`, [LIMITES_COMPATIBILIDADE.arestasPorEmpresa])).rows.map(paraAresta)),

    inserir: (tenant, autor, nova) => comTenant(pool, tenant, async (c): Promise<ResultadoInsercaoAresta> => {
      // Trava por empresa: validar, contar e inserir sem que dois cadastros simultâneos passem do limite ou se dupliquem.
      await c.query("SELECT pg_advisory_xact_lock(hashtext('compatibilidade:' || $1))", [tenant]);
      const daEmpresa = (await c.query<{ item: ItemCatalogoCentavos }>("SELECT item FROM catalogo.item ORDER BY ref")).rows
        .map((x) => itemDeCentavos(x.item));
      const v = validarAresta(nova, catalogoEfetivo(daEmpresa));
      if (!v.ok) return { ok: false, motivo: "invalida", detalhe: v.motivo };
      const a: NovaAresta = v.aresta;
      const chave = [a.tipo, a.de, a.para ?? null, a.requisito?.tipo ?? null];
      const { existe } = (await c.query<{ existe: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM catalogo.compatibilidade WHERE tipo = $1 AND de = $2
           AND coalesce(para, '') = coalesce($3, '') AND coalesce(requisito->>'tipo', '') = coalesce($4, '')) AS existe`, chave)).rows[0]!;
      if (existe) return { ok: false, motivo: "duplicada" };
      const { n } = (await c.query<{ n: number }>("SELECT count(*)::int AS n FROM catalogo.compatibilidade")).rows[0]!;
      if (n >= LIMITES_COMPATIBILIDADE.arestasPorEmpresa) return { ok: false, motivo: "limite" };
      const r = (await c.query<LinhaAresta>(
        `INSERT INTO catalogo.compatibilidade (tenant_id, id, tipo, de, para, requisito, nota, criado_por)
         VALUES (public.tenant_atual(), $1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUNAS}`,
        [randomUUID(), a.tipo, a.de, a.para ?? null, a.requisito ? JSON.stringify(a.requisito) : null, a.nota ?? null, autor])).rows[0]!;
      return { ok: true, aresta: paraAresta(r) };
    }),

    remover: (tenant, id) => comTenant(pool, tenant, async (c) =>
      ((await c.query("DELETE FROM catalogo.compatibilidade WHERE id = $1", [id])).rowCount ?? 0) > 0),
  };
}
