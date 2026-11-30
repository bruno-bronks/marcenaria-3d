// CorteCloud (SPEC-005 v1.6 §4, RF-056): texto para colar em "Importar peças" → "Colar dados da planilha ou Excel".
// 11 colunas na ordem do modelo oficial (importar_do_excel.xls), separadas por TAB, SEM cabeçalho, uma linha por peça.
import type { PecaConsolidada } from "@esquadro/core";
import { veio, type ArquivoTexto, type Contexto } from "./comum";

/** Ordem do modelo oficial do CorteCloud (conferido em 2026-11-29). O cabeçalho NÃO vai no texto colado. */
export const COLUNAS_CORTECLOUD = [
  "Quantidade", "Comprimento", "Largura", "Função", "Fita C1", "Fita C2", "Fita L1", "Fita L2", "Material", "Complemento", "Girar",
] as const;

/** Célula de texto: sem TAB, quebra ou aspas (quebram a colagem) e sem fórmula no início (injeção, como no CSV). */
export function celula(v: string): string {
  const s = (v ?? "").replace(/[\t\r\n"]+/g, " ").trim();
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

export function linhaCortecloud(ctx: Contexto, p: PecaConsolidada): string[] {
  const nomeMat = ctx.item(p.mat)?.nome ?? p.mat;
  const fita = `Fita ${nomeMat}`;
  return [
    "1", String(p.L), String(p.W), celula(p.nome),
    ...[0, 1, 2, 3].map((i) => (p.edges[i] ? celula(fita) : "")),
    // Sem repetir a espessura quando o nome do material já traz uma medida em mm (ex.: "MDF Branco 6 mm (fundo)").
    celula(/\d\s*mm/i.test(nomeMat) ? nomeMat : `${nomeMat} ${String(p.t).replace(".", ",")}mm`),
    celula(`${p.code} ${p.modName}`),
    veio(ctx, p) === "livre" ? "S" : "",
  ];
}

export function exportarCortecloud(ctx: Contexto): ArquivoTexto {
  const linhas = ctx.resultado.parts.map((p) => linhaCortecloud(ctx, p).join("\t"));
  return { conteudo: linhas.join("\r\n") + "\r\n", tipoMime: "text/plain; charset=utf-8", extensao: "txt" };
}
