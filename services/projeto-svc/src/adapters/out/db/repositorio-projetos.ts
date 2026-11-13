// Adaptador Postgres da porta RepositorioProjetos. Toda operação passa por comTenant (RLS).
import type pg from "pg";
import { aplicar, type ProjetoEditor } from "@esquadro/editor-estado";
import type { OperacaoRecebida, RegistroProjeto, RepositorioProjetos, ResultadoOperacoes } from "../../../application/projetos";

/** Serializa, por empresa, "contar ativos e então criar/desarquivar" (dois pedidos simultâneos não furam o limite, R9c). */
async function travarAtivos(c: pg.PoolClient, tenant: string) {
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`projetos-ativos:${tenant}`]);
}
async function contar(c: pg.PoolClient): Promise<number> {
  return (await c.query<{ n: number }>("SELECT count(*)::int AS n FROM projeto WHERE NOT arquivado")).rows[0]!.n;
}
import { comTenant } from "./pool";

interface Linha { id: string; rev: number; documento: ProjetoEditor; criado_em: Date; atualizado_em: Date }
const registro = (l: Linha): RegistroProjeto =>
  ({ id: l.id, rev: l.rev, projeto: l.documento, criadoEm: l.criado_em.toISOString(), atualizadoEm: l.atualizado_em.toISOString() });

const COLUNAS = "id, rev, documento, criado_em, atualizado_em";

export function criarRepositorioProjetos(pool: pg.Pool): RepositorioProjetos {
  async function gravarRevisao(c: pg.PoolClient, tenant: string, id: string, rev: number, doc: ProjetoEditor, autor: string) {
    await c.query("INSERT INTO projeto_revisao (tenant_id, projeto_id, rev, documento, autor) VALUES ($1, $2, $3, $4, $5)", [tenant, id, rev, doc, autor]);
  }

  return {
    listar: (tenant, limite, arquivados = false) => comTenant(pool, tenant, async (c) => {
      const { rows } = await c.query(
        "SELECT id, nome, rev, qtd_modulos, atualizado_em FROM projeto WHERE arquivado = $2 ORDER BY atualizado_em DESC, id LIMIT $1", [limite, arquivados]);
      return rows.map((r) => ({ id: r.id, nome: r.nome, rev: r.rev, qtdModulos: r.qtd_modulos, atualizadoEm: r.atualizado_em.toISOString() }));
    }),

    obter: (tenant, id) => comTenant(pool, tenant, async (c) => {
      const { rows } = await c.query<Linha>(`SELECT ${COLUNAS} FROM projeto WHERE id = $1`, [id]);
      return rows[0] ? registro(rows[0]) : null;
    }),

    criar: (tenant, projeto, autor, limiteAtivos = null) => comTenant(pool, tenant, async (c) => {
      if (limiteAtivos !== null) {
        await travarAtivos(c, tenant);
        const emUso = await contar(c);
        // Projeto que já existe continua respondendo "já existe" (o editor trata como sincronizado), mesmo sem vaga.
        const existe = (await c.query("SELECT 1 FROM projeto WHERE id = $1", [projeto.id])).rowCount;
        if (!existe && emUso >= limiteAtivos) return { ok: false as const, motivo: "limite" as const, emUso };
      }
      const { rows } = await c.query<Linha>(
        `INSERT INTO projeto (tenant_id, id, nome, rev, documento, qtd_modulos) VALUES ($1, $2, $3, 1, $4, $5)
         ON CONFLICT (tenant_id, id) DO NOTHING RETURNING ${COLUNAS}`,
        [tenant, projeto.id, projeto.name, projeto, projeto.modules.length]);
      if (!rows[0]) return { ok: false as const, motivo: "ja-existe" as const };
      await gravarRevisao(c, tenant, projeto.id, 1, projeto, autor);
      return { ok: true as const, registro: registro(rows[0]) };
    }),

    salvar: (tenant, id, projeto, revEsperada, autor) => comTenant(pool, tenant, async (c) => {
      const atual = await c.query<{ rev: number }>("SELECT rev FROM projeto WHERE id = $1 FOR UPDATE", [id]);
      if (!atual.rows[0]) return { ok: false as const, motivo: "nao-encontrado" as const };
      if (atual.rows[0].rev !== revEsperada) return { ok: false as const, motivo: "conflito" as const, revAtual: atual.rows[0].rev };
      const doc = { ...projeto, id };
      const { rows } = await c.query<Linha>(
        `UPDATE projeto SET documento = $2, nome = $3, qtd_modulos = $4, rev = rev + 1, atualizado_em = now()
         WHERE id = $1 RETURNING ${COLUNAS}`, [id, doc, doc.name, doc.modules.length]);
      await gravarRevisao(c, tenant, id, rows[0]!.rev, doc, autor);
      return { ok: true as const, registro: registro(rows[0]!) };
    }),

    arquivar: (tenant, id, arquivado, limiteAtivos = null) => comTenant(pool, tenant, async (c) => {
      if (!arquivado && limiteAtivos !== null) await travarAtivos(c, tenant);
      const atual = await c.query<{ arquivado: boolean }>("SELECT arquivado FROM projeto WHERE id = $1 FOR UPDATE", [id]);
      if (!atual.rows[0]) return { ok: false as const, motivo: "nao-encontrado" as const };
      if (atual.rows[0].arquivado === arquivado) return { ok: true as const };   // idempotente
      if (!arquivado && limiteAtivos !== null) {
        const emUso = await contar(c);
        if (emUso >= limiteAtivos) return { ok: false as const, motivo: "limite" as const, emUso };
      }
      await c.query("UPDATE projeto SET arquivado = $2 WHERE id = $1", [id, arquivado]);
      return { ok: true as const };
    }),

    contarAtivos: (tenant) => comTenant(pool, tenant, contar),

    revisoes: (tenant, id, limite) => comTenant(pool, tenant, async (c) => {
      const existe = await c.query("SELECT 1 FROM projeto WHERE id = $1", [id]);
      if (!existe.rowCount) return null;
      const { rows } = await c.query(
        "SELECT rev, autor, criado_em FROM projeto_revisao WHERE projeto_id = $1 ORDER BY rev DESC LIMIT $2", [id, limite]);
      return rows.map((r) => ({ rev: r.rev, autor: r.autor, criadoEm: r.criado_em.toISOString() }));
    }),

    aplicarOperacoes: (tenant, id, dispositivoId, ops, autor) => comTenant(pool, tenant, async (c): Promise<ResultadoOperacoes | null> => {
      const atual = await c.query<Linha>(`SELECT ${COLUNAS} FROM projeto WHERE id = $1 FOR UPDATE`, [id]);
      if (!atual.rows[0]) return null;
      let { rev, documento: projeto } = atual.rows[0];
      const ja = await c.query<{ seq: number }>(
        "SELECT seq FROM op_log_recebido WHERE projeto_id = $1 AND dispositivo_id = $2 AND seq = ANY($3)",
        [id, dispositivoId, ops.map((o) => o.seq)]);
      const recebidas = new Set(ja.rows.map((r) => r.seq));
      const resultado: ResultadoOperacoes = { rev, aplicadas: 0, ignoradas: 0, rejeitadas: [] };
      const vistos = new Set<number>();
      const novas: { op: OperacaoRecebida; ok: boolean }[] = [];

      for (const op of [...ops].sort((a, b) => a.seq - b.seq)) {
        if (recebidas.has(op.seq) || vistos.has(op.seq)) { resultado.ignoradas++; continue; }
        vistos.add(op.seq);
        const r = aplicar(projeto, op.comando);
        if (r.ok) { projeto = { ...r.projeto, id }; resultado.aplicadas++; novas.push({ op, ok: true }); }
        else { resultado.rejeitadas.push({ seq: op.seq, violacoes: r.violacoes }); novas.push({ op, ok: false }); }
      }

      if (resultado.aplicadas > 0) {
        const up = await c.query<{ rev: number }>(
          "UPDATE projeto SET documento = $2, nome = $3, qtd_modulos = $4, rev = rev + 1, atualizado_em = now() WHERE id = $1 RETURNING rev",
          [id, projeto, projeto.name, projeto.modules.length]);
        rev = up.rows[0]!.rev;
        await gravarRevisao(c, tenant, id, rev, projeto, autor);
      }
      for (const { op, ok } of novas) {
        await c.query(
          "INSERT INTO op_log_recebido (tenant_id, projeto_id, dispositivo_id, seq, comando, resultado, rev_resultante) VALUES ($1, $2, $3, $4, $5, $6, $7)",
          [tenant, id, dispositivoId, op.seq, op.comando, ok ? "aplicada" : "rejeitada", rev]);
      }
      resultado.rev = rev;
      return resultado;
    }),

    async verificar() { await pool.query("SELECT 1"); },
  };
}
