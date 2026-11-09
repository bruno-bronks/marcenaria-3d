// Módulo de catálogo (F2.4): porta + adaptador Postgres. Esquema `catalogo`, RLS por tenant, valores em centavos.
import type pg from "pg";
import { jsonCanonico, type ItemCatalogoCentavos } from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";

export interface ResultadoGravacao { novos: string[]; atualizados: string[]; inalterados: number }

export interface RepositorioCatalogo {
  listar(tenant: string): Promise<{ itens: ItemCatalogoCentavos[]; versao: string }>;
  /** Grava numa transação; `fn` recebe os itens atuais (dentro da mesma transação, com trava) e devolve os novos. */
  substituirItens(tenant: string, autor: string, fn: (atuais: ItemCatalogoCentavos[]) => ItemCatalogoCentavos[] | null): Promise<ResultadoGravacao | null>;
  remover(tenant: string, ref: string, autor: string): Promise<boolean>;
}

export function criarRepositorioCatalogo(pool: pg.Pool): RepositorioCatalogo {
  return {
    listar: (tenant) => comTenant(pool, tenant, async (c) => {
      const itens = (await c.query<{ item: ItemCatalogoCentavos }>("SELECT item FROM catalogo.item ORDER BY ref")).rows.map((x) => x.item);
      // Versão = última mudança no histórico desta empresa (RLS): muda a cada gravação ou remoção → ETag.
      const versao = (await c.query<{ v: string }>("SELECT coalesce(max(id), 0)::text AS v FROM catalogo.item_historico")).rows[0]!.v;
      return { itens, versao };
    }),

    substituirItens: (tenant, autor, fn) => comTenant(pool, tenant, async (c) => {
      // Trava o catálogo da empresa durante a importação: duas importações simultâneas não se atropelam.
      await c.query("SELECT pg_advisory_xact_lock(hashtext('catalogo:' || $1))", [tenant]);
      const atuais = (await c.query<{ item: ItemCatalogoCentavos }>("SELECT item FROM catalogo.item ORDER BY ref")).rows.map((x) => x.item);
      const novos = fn(atuais);
      if (!novos) return null;
      // Comparação canônica: o jsonb do Postgres reordena as chaves, então JSON.stringify acusaria "mudança" falsa.
      const porRef = new Map(atuais.map((i) => [i.ref, jsonCanonico(i)]));
      const res: ResultadoGravacao = { novos: [], atualizados: [], inalterados: 0 };
      for (const item of novos) {
        const antes = porRef.get(item.ref);
        if (antes === jsonCanonico(item)) { res.inalterados++; continue; }
        await c.query(
          `INSERT INTO catalogo.item (tenant_id, ref, item, atualizado_por) VALUES (public.tenant_atual(), $1, $2, $3)
           ON CONFLICT (tenant_id, ref) DO UPDATE SET item = EXCLUDED.item, atualizado_em = now(), atualizado_por = EXCLUDED.atualizado_por`,
          [item.ref, item, autor]);
        await c.query("INSERT INTO catalogo.item_historico (tenant_id, ref, item, autor) VALUES (public.tenant_atual(), $1, $2, $3)", [item.ref, item, autor]);
        (antes ? res.atualizados : res.novos).push(item.ref);
      }
      return res;
    }),

    remover: (tenant, ref, autor) => comTenant(pool, tenant, async (c) => {
      const r = await c.query("DELETE FROM catalogo.item WHERE ref = $1", [ref]);
      if (!r.rowCount) return false;
      await c.query("INSERT INTO catalogo.item_historico (tenant_id, ref, item, autor) VALUES (public.tenant_atual(), $1, NULL, $2)", [ref, autor]);
      return true;
    }),
  };
}
