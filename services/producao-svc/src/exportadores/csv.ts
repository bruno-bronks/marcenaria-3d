// Lista de corte em CSV (SPEC-005 §3, RF-050): `;`, UTF-8 com BOM, decimal com vírgula, CRLF, 14 colunas.
import type { PecaConsolidada } from "@esquadro/core";
import { mm, veio, type ArquivoTexto, type Contexto } from "./comum";

export const COLUNAS_CSV = [
  "codigo", "modulo", "peca", "comprimento_mm", "largura_mm", "espessura_mm", "material_ref", "material_nome",
  "fita_C1", "fita_C2", "fita_L1", "fita_L2", "veio", "qtd",
] as const;

/** Texto livre do usuário: aspas quando preciso e neutraliza fórmulas (injeção de CSV em planilhas — OWASP). */
function texto(v: string): string {
  let s = v ?? "";
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function linha(ctx: Contexto, p: PecaConsolidada, codigos: string[], modulos: string[], qtd: number): string {
  const it = ctx.item(p.mat);
  return [
    texto(codigos.join(",")), texto(modulos.join(", ")), texto(p.nome),
    mm(p.L), mm(p.W), mm(p.t), texto(p.mat), texto(it?.nome ?? ""),
    ...p.edges.map((e) => (e ? "1" : "0")), veio(ctx, p), String(qtd),
  ].join(";");
}

/** Peças idênticas = mesmas medidas, material, fita, veio e usinagens. */
const assinatura = (p: PecaConsolidada) => JSON.stringify([p.L, p.W, p.t, p.mat, p.edges, p.grain, p.nome, p.ops]);

export function exportarCsv(ctx: Contexto, opts: { agrupar?: boolean } = {}): ArquivoTexto {
  const linhas = [COLUNAS_CSV.join(";")];
  if (opts.agrupar) {
    const grupos = new Map<string, PecaConsolidada[]>();
    for (const p of ctx.resultado.parts) {
      const k = assinatura(p);
      grupos.set(k, [...(grupos.get(k) ?? []), p]);
    }
    for (const ps of grupos.values()) {
      linhas.push(linha(ctx, ps[0]!, ps.map((p) => p.code), [...new Set(ps.map((p) => p.modName))], ps.length));
    }
  } else {
    for (const p of ctx.resultado.parts) linhas.push(linha(ctx, p, [p.code], [p.modName], 1));
  }
  return { conteudo: "﻿" + linhas.join("\r\n") + "\r\n", tipoMime: "text/csv; charset=utf-8", extensao: "csv" };
}
