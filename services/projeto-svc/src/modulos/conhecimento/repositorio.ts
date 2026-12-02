// Módulo de conhecimento (F5.3; SPEC-006 R7, R21; Z40; ADR-0024): porta + adaptador Postgres.
// Esquema `conhecimento`: documentos e trechos da empresa sob RLS; trechos globais só para leitura.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { comTenant } from "../../adapters/out/db/pool";
import { LIMITES_CONHECIMENTO, type DocumentoPreparado } from "./texto";

export interface DocumentoConhecimento {
  id: string; titulo: string; nomeArquivo: string; paginas: number; trechos: number; caracteres: number; criadoEm: string; criadoPor: string;
}

/** Trecho achado na busca: da empresa (ficha técnica) ou global (boas práticas). */
export type TrechoAchado =
  | { tipo: "ficha-tecnica"; documentoId: string; ordem: number; pagina: number; titulo: string; texto: string }
  | { tipo: "boas-praticas"; arquivo: string; ordem: number; titulo: string; texto: string };

export interface RepositorioConhecimento {
  listar(tenant: string): Promise<DocumentoConhecimento[]>;
  /** Grava o documento e os trechos numa transação; `limite` quando a empresa já tem o máximo de documentos. */
  inserir(tenant: string, autor: string, doc: DocumentoPreparado): Promise<{ ok: true; documento: DocumentoConhecimento } | { ok: false; motivo: "limite" }>;
  /** Apaga o documento e (em CASCADE) os trechos. false = não existe nesta empresa. */
  remover(tenant: string, id: string): Promise<boolean>;
  /** Até 12 trechos (empresa + globais) por `ts_rank_cd`, sob RLS. `consulta` já é a tsquery montada dos termos. */
  buscar(tenant: string, consulta: string): Promise<TrechoAchado[]>;
}

interface LinhaDocumento { id: string; titulo: string; nome_arquivo: string; paginas: number; trechos: number; caracteres: number; criado_em: Date; criado_por: string }
const paraDocumento = (r: LinhaDocumento): DocumentoConhecimento => ({
  id: r.id, titulo: r.titulo, nomeArquivo: r.nome_arquivo, paginas: r.paginas, trechos: r.trechos, caracteres: r.caracteres,
  criadoEm: r.criado_em.toISOString(), criadoPor: r.criado_por,
});
const COLUNAS = "id::text AS id, titulo, nome_arquivo, paginas, trechos, caracteres, criado_em, criado_por";
/** Linhas por INSERT: 5 parâmetros por trecho, bem abaixo do limite de 65 535 do protocolo. */
const LOTE = 500;

export function criarRepositorioConhecimento(pool: pg.Pool): RepositorioConhecimento {
  return {
    listar: (tenant) => comTenant(pool, tenant, async (c) => (await c.query<LinhaDocumento>(
      `SELECT ${COLUNAS} FROM conhecimento.documento ORDER BY criado_em DESC, id LIMIT $1`, [LIMITES_CONHECIMENTO.documentosPorEmpresa])).rows.map(paraDocumento)),

    inserir: (tenant, autor, doc) => comTenant(pool, tenant, async (c) => {
      // Trava por empresa: contar e inserir na mesma transação, sem que dois envios simultâneos passem do limite.
      await c.query("SELECT pg_advisory_xact_lock(hashtext('conhecimento:' || $1))", [tenant]);
      const { n } = (await c.query<{ n: number }>("SELECT count(*)::int AS n FROM conhecimento.documento")).rows[0]!;
      if (n >= LIMITES_CONHECIMENTO.documentosPorEmpresa) return { ok: false as const, motivo: "limite" as const };
      const id = randomUUID();
      const r = (await c.query<LinhaDocumento>(
        `INSERT INTO conhecimento.documento (tenant_id, id, titulo, nome_arquivo, paginas, caracteres, trechos, criado_por)
         VALUES (public.tenant_atual(), $1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUNAS}`,
        [id, doc.titulo, doc.nomeArquivo, doc.paginas, doc.caracteres, doc.trechos.length, autor])).rows[0]!;
      for (let i = 0; i < doc.trechos.length; i += LOTE) {
        const lote = doc.trechos.slice(i, i + LOTE);
        const valores: unknown[] = [id];
        const linhas = lote.map((t, k) => {
          valores.push(t.ordem, t.pagina, t.texto, t.textoBusca);
          const b = 2 + 4 * k;
          return `(public.tenant_atual(), $1, $${b}, $${b + 1}, $${b + 2}, $${b + 3})`;
        });
        await c.query(`INSERT INTO conhecimento.trecho (tenant_id, documento_id, ordem, pagina, texto, texto_busca) VALUES ${linhas.join(", ")}`, valores);
      }
      return { ok: true as const, documento: paraDocumento(r) };
    }),

    remover: (tenant, id) => comTenant(pool, tenant, async (c) =>
      ((await c.query("DELETE FROM conhecimento.documento WHERE id = $1", [id])).rowCount ?? 0) > 0),

    buscar: (tenant, consulta) => comTenant(pool, tenant, async (c) => {
      // RLS: `trecho` e `documento` só têm linhas da empresa; `trecho_global` vale para todas. A consulta é parâmetro.
      const { rows } = await c.query<{ tipo: "ficha-tecnica" | "boas-praticas"; documento_id: string | null; arquivo: string | null; ordem: number; pagina: number | null; titulo: string; texto: string }>(
        `WITH q AS (SELECT to_tsquery('portuguese', $1) AS q)
         SELECT tipo, documento_id, arquivo, ordem, pagina, titulo, texto FROM (
           SELECT 'ficha-tecnica' AS tipo, t.documento_id::text AS documento_id, NULL::text AS arquivo, t.ordem, t.pagina, d.titulo, t.texto,
                  ts_rank_cd(t.busca, q.q) AS nota
             FROM conhecimento.trecho t
             JOIN conhecimento.documento d ON d.tenant_id = t.tenant_id AND d.id = t.documento_id
             CROSS JOIN q
            WHERE t.busca @@ q.q
           UNION ALL
           SELECT 'boas-praticas', NULL, g.arquivo, g.ordem, NULL, g.titulo, g.texto, ts_rank_cd(g.busca, q.q)
             FROM conhecimento.trecho_global g CROSS JOIN q
            WHERE g.busca @@ q.q
         ) x
         ORDER BY nota DESC, tipo DESC, documento_id, arquivo, ordem
         LIMIT $2`,
        [consulta, LIMITES_CONHECIMENTO.trechosPorBusca]);
      return rows.map((r): TrechoAchado => r.tipo === "ficha-tecnica"
        ? { tipo: r.tipo, documentoId: r.documento_id!, ordem: r.ordem, pagina: r.pagina!, titulo: r.titulo, texto: r.texto }
        : { tipo: r.tipo, arquivo: r.arquivo!, ordem: r.ordem, titulo: r.titulo, texto: r.texto });
    }),
  };
}
