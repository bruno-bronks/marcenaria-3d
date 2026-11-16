// Etiquetas das peças (SPEC-005 §5, RF-052): HTML pronto para imprimir (ADR-0017).
// A4 com 3 × 8 etiquetas de 70 × 37,125 mm, ou térmica 100 × 50 mm (uma por página). QR em SVG, gerado aqui.
// Sem dado pessoal do cliente: a etiqueta vai para o chão de fábrica.
import qrcode from "qrcode-generator";
import type { PecaConsolidada } from "@esquadro/core";
import { esc, fitasDaPeca, urlPeca, veio, type ArquivoTexto, type Contexto } from "./comum";

export type FormatoEtiqueta = "a4" | "termica";

/**
 * Matriz do QR → um único <path> (determinístico; sem <script>, sem imagem externa).
 * Módulos escuros consecutivos na mesma linha viram um só retângulo (`h{n}`), o que encolhe bastante o arquivo.
 */
export function qrSvg(texto: string, tamanhoMm: number): string {
  const qr = qrcode(0, "M");
  qr.addData(texto, "Byte");
  qr.make();
  const n = qr.getModuleCount(), margem = 2, total = n + margem * 2;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      let fim = c + 1;
      while (fim < n && qr.isDark(r, fim)) fim++;
      const run = fim - c;
      d += `M${c + margem} ${r + margem}h${run}v1h-${run}z`;
      c = fim - 1;
    }
  }
  return `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${tamanhoMm}mm" height="${tamanhoMm}mm" shape-rendering="crispEdges" role="img" aria-label="QR da peça"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

/** Peça em escala com as bordas com fita em traço grosso (C1/C2 = comprimento, L1/L2 = largura) e seta do veio. */
function desenhoFita(ctx: Contexto, p: PecaConsolidada): string {
  const W = 40, H = Math.max(8, Math.min(24, Math.round((40 * p.W) / Math.max(p.L, 1))));
  const x0 = 4, y0 = 4, x1 = x0 + W, y1 = y0 + H;
  const borda = (on: number | boolean, xa: number, ya: number, xb: number, yb: number) =>
    `<line x1="${xa}" y1="${ya}" x2="${xb}" y2="${yb}" stroke="#000" stroke-width="${on ? 2.4 : 0.5}"${on ? "" : ' stroke-dasharray="1.5 1.5"'}/>`;
  const [c1, c2, l1, l2] = p.edges;
  const seta = veio(ctx, p) === "comprimento"
    ? `<path d="M${x0 + 8} ${(y0 + y1) / 2}h${W - 16}m-3 -2l3 2l-3 2" fill="none" stroke="#000" stroke-width="0.7"/>` : "";
  return `<svg class="fita" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W + 8} ${H + 8}" width="${(W + 8) / 2.2}mm" role="img" aria-label="Fita: ${fitasDaPeca(p).join(" ") || "sem fita"}">`
    + borda(c1, x0, y0, x1, y0) + borda(c2, x0, y1, x1, y1) + borda(l1, x0, y0, x0, y1) + borda(l2, x1, y0, x1, y1) + seta + "</svg>";
}

function etiqueta(ctx: Contexto, p: PecaConsolidada, qrMm: number): string {
  const it = ctx.item(p.mat);
  const fitas = fitasDaPeca(p).join(" ") || "sem fita";
  return `<article class="etq">${qrSvg(urlPeca(ctx, p.code), qrMm)}<div class="info">`
    + `<div class="cod"><b>${esc(p.code)}</b> ${esc(p.nome)}</div>`
    + `<div>${esc(p.modName)}</div>`
    + `<div class="med">${p.L} × ${p.W} × ${p.t} mm</div>`
    + `<div>${esc(it?.nome ?? p.mat)}</div>`
    + `<div class="fx">${desenhoFita(ctx, p)}<span>Fita: ${fitas}${veio(ctx, p) === "comprimento" ? " · veio ↔" : ""}</span></div>`
    + `${p.ops.length ? `<div class="ops">${p.ops.length} usinage${p.ops.length === 1 ? "m" : "ns"}</div>` : ""}`
    + `</div></article>`;
}

export function exportarEtiquetas(ctx: Contexto, formato: FormatoEtiqueta = "a4"): ArquivoTexto {
  const a4 = formato === "a4";
  const css = a4
    ? `@page{size:A4;margin:0}.g{display:grid;grid-template-columns:repeat(3,70mm);grid-auto-rows:37.125mm}.etq{width:70mm;height:37.125mm;padding:2mm;grid-template-columns:22mm 1fr}`
    : `@page{size:100mm 50mm;margin:0}.etq{width:100mm;height:50mm;padding:3mm;grid-template-columns:30mm 1fr;break-after:page}.etq:last-child{break-after:auto}`;
  const qrMm = a4 ? 22 : 30;
  const ordem = ctx.ordem ? `${esc(ctx.ordem.codigo)} · ` : "";
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<title>Etiquetas — ${ordem}${esc(ctx.projeto.name)} (r${ctx.rev})</title><style>`
    + `*{box-sizing:border-box}body{margin:0;font:9pt/1.2 Arial,Helvetica,sans-serif;color:#000;background:#fff}`
    + `.etq{display:grid;gap:2mm;overflow:hidden;break-inside:avoid;border:0.2mm dashed #999}`
    + `.info{display:grid;align-content:start;gap:0.4mm;min-width:0}.info div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`
    + `.cod b{font-size:12pt}.med{font-weight:700}.fx{display:flex;align-items:center;gap:1.5mm}.ops{font-size:8pt}`
    + `@media screen{body{background:#eee;padding:8mm}.g,.etq{background:#fff}.aviso{font:11pt Arial;margin:0 0 6mm}}@media print{.aviso{display:none}.etq{border-color:#ccc}}`
    + css + `</style></head><body>`
    + `<p class="aviso">${ordem}${ctx.resultado.parts.length} etiquetas · ${esc(ctx.projeto.name)} · revisão ${ctx.rev}. Use Imprimir (Ctrl+P), papel ${a4 ? "A4, margens nenhuma" : "100 × 50 mm"}, escala 100%.</p>`
    + `<main class="g">${ctx.resultado.parts.map((p) => etiqueta(ctx, p, qrMm)).join("")}</main></body></html>`;
  return { conteudo: html, tipoMime: "text/html; charset=utf-8", extensao: "html", inline: true };
}
