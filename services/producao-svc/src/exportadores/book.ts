// Book técnico (SPEC-005 v1.5 §7, RF-055): HTML A4 para imprimir (ADR-0017), com capa, índice, croqui por módulo,
// peças, ferragens e planos de corte. Vai para a fábrica: sem preço, sem dado do cliente e sem data (R5).
import { calcularFerragens, croquiDoModulo, croquiSvg, type GrupoCorte, type Modulo, type PecaConsolidada } from "@esquadro/core";
import { config, esc, fitasDaPeca, mm, veio, type ArquivoTexto, type Contexto } from "./comum";

const pct = (v: number) => `${String(Math.round(v * 1000) / 10).replace(".", ",")} %`;
const n = (v: number) => { const r = Math.round(v * 100) / 100; return String(Object.is(r, -0) ? 0 : r); };

function nomeItem(ctx: Contexto, ref: string): string { return ctx.item(ref)?.nome ?? ref; }

function tabelaPecas(ctx: Contexto, pecas: readonly PecaConsolidada[]): string {
  const linhas = pecas.map((p) => `<tr><td><b>${esc(p.code)}</b></td><td>${esc(p.nome)}</td><td class="num">${mm(p.L)} × ${mm(p.W)} × ${mm(p.t)}</td>`
    + `<td>${esc(nomeItem(ctx, p.mat))}</td><td>${fitasDaPeca(p).join(" ") || "—"}</td><td>${veio(ctx, p) === "comprimento" ? "↔ comprimento" : "livre"}</td>`
    + `<td class="num">${p.ops.length || "—"}</td></tr>`).join("");
  return `<table><thead><tr><th>Código</th><th>Peça</th><th>L × W × t (mm)</th><th>Material</th><th>Fita</th><th>Veio</th><th>Usinagens</th></tr></thead><tbody>${linhas}</tbody></table>`;
}

function tabelaFerragens(ctx: Contexto, hw: Record<string, number>): string {
  const refs = Object.keys(hw).sort();
  if (!refs.length) return `<p class="vazio">Sem ferragens.</p>`;
  return `<table class="estreita"><thead><tr><th>Referência</th><th>Item</th><th>Qtd.</th></tr></thead><tbody>`
    + refs.map((r) => `<tr><td>${esc(r)}</td><td>${esc(nomeItem(ctx, r))}</td><td class="num">${hw[r]}</td></tr>`).join("")
    + `</tbody></table>`;
}

function secaoModulo(ctx: Contexto, m: Modulo, i: number): string {
  const pecas = ctx.resultado.parts.filter((p) => p.mod === m.id);
  const caixa = !m.panel && !m.top;
  const extras = [
    caixa && m.doors ? `${m.doors} porta${m.doors > 1 ? "s" : ""}` : "", caixa && m.drawers ? `${m.drawers} gaveta${m.drawers > 1 ? "s" : ""}` : "",
    caixa && m.shelves ? `${m.shelves} prateleira${m.shelves > 1 ? "s" : ""}` : "", caixa && m.div ? `${m.div} divisória${m.div > 1 ? "s" : ""}` : "",
    caixa && m.s32 ? "Sistema 32" : "", caixa && m.minifix ? "minifix" : "",
  ].filter(Boolean).join(" · ");
  return `<section class="modulo" id="m${i + 1}"><h2>${i + 1}. ${esc(m.nome)}</h2>`
    + `<p class="ficha"><b>${mm(m.w)} × ${mm(m.h)} × ${mm(m.d)} mm</b> (L × A × P) · chapa ${mm(m.t)} mm · corpo: ${esc(nomeItem(ctx, m.mat))}`
    + `${caixa ? ` · frentes: ${esc(nomeItem(ctx, m.matF))} · fundo: ${esc(nomeItem(ctx, m.matB))}` : ""}${extras ? `<br>${extras}` : ""}</p>`
    + `<figure class="croqui">${croquiSvg(croquiDoModulo(m, pecas))}</figure>`
    + `<h3>Peças (${pecas.length})</h3>${tabelaPecas(ctx, pecas)}`
    + `<h3>Ferragens do módulo</h3>${tabelaFerragens(ctx, calcularFerragens(m, pecas))}</section>`;
}

function planoSvg(ctx: Contexto, g: GrupoCorte, i: number): string {
  const S = config(ctx), chapa = g.resultado.sheets[i]!;
  const ultima = i === g.resultado.sheets.length - 1;
  const fonte = Math.max(S.sheetW / 40, 20);
  const partes: string[] = [
    `<rect x="0" y="0" width="${n(S.sheetL)}" height="${n(S.sheetW)}" fill="#f4f4f4" stroke="#000"/>`,
    `<rect x="${n(S.trim)}" y="${n(S.trim)}" width="${n(S.sheetL - 2 * S.trim)}" height="${n(S.sheetW - 2 * S.trim)}" fill="none" stroke="#999" stroke-dasharray="12 8"/>`,
  ];
  for (const u of chapa.used) {
    const x = S.trim + u.x, y = S.trim + u.y, p = u.p.part as PecaConsolidada;
    partes.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(u.w)}" height="${n(u.h)}" fill="#fff" stroke="#000"/>`);
    const f = Math.min(fonte, u.w / 5, u.h / 2.5);
    if (f >= 8) partes.push(`<text x="${n(x + u.w / 2)}" y="${n(y + u.h / 2 + f / 3)}" font-size="${n(f)}" text-anchor="middle">${esc(p.code)}</text>`);
  }
  if (ultima) for (const r of g.retalhos) {
    const x = S.trim + r.x, y = S.trim + r.y;
    partes.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(r.w)}" height="${n(r.h)}" fill="url(#hachura)" stroke="#2a7" stroke-dasharray="10 6"/>`);
    partes.push(`<text x="${n(x + r.w / 2)}" y="${n(y + r.h / 2)}" font-size="${n(Math.min(fonte, r.w / 8))}" text-anchor="middle" fill="#185">retalho ${r.w} × ${r.h}</text>`);
  }
  const util = (S.sheetL - 2 * S.trim) * (S.sheetW - 2 * S.trim);
  const ocupado = chapa.used.reduce((a, u) => a + u.w * u.h, 0);
  return `<figure class="chapa"><svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n(S.sheetL + 4)} ${n(S.sheetW + 4)}" role="img" aria-label="Chapa ${i + 1}" font-family="Arial, Helvetica, sans-serif" stroke-width="3">`
    + partes.join("") + `</svg><figcaption>Chapa ${i + 1} de ${g.resultado.sheets.length} · ${chapa.used.length} peças · aproveitamento ${pct(ocupado / util)}`
    + `${ultima && g.retalhos.length ? ` · ${g.retalhos.length} retalho${g.retalhos.length > 1 ? "s" : ""}` : ""}</figcaption></figure>`;
}

export function exportarBook(ctx: Contexto): ArquivoTexto {
  const S = config(ctx), r = ctx.resultado, modulos = ctx.projeto.modules;
  const chapas = r.cut.reduce((a, g) => a + g.resultado.sheets.length, 0);
  const ferragens = Object.values(r.hw).reduce((a, q) => a + q, 0);
  const ordem = ctx.ordem ? esc(ctx.ordem.codigo) : "";
  const titulo = `${ordem ? `${ordem} · ` : ""}${esc(ctx.projeto.name)} (r${ctx.rev})`;

  const indice = [
    ...modulos.map((m, i) => `<li><a href="#m${i + 1}">${i + 1}. ${esc(m.nome)}</a></li>`),
    `<li><a href="#ferragens">Ferragens do projeto</a></li>`, `<li><a href="#corte">Planos de corte</a></li>`,
  ].join("");

  const corte = r.cut.map((g) => {
    const util = (S.sheetL - 2 * S.trim) * (S.sheetW - 2 * S.trim) * g.resultado.sheets.length;
    return `<section class="grupo"><h3>${esc(g.item?.nome ?? g.mat)} · ${mm(g.t)} mm</h3>`
      + `<p>${g.resultado.sheets.length} chapa${g.resultado.sheets.length > 1 ? "s" : ""} de ${S.sheetL} × ${S.sheetW} mm · refilo ${mm(S.trim)} mm · serra ${mm(S.kerf)} mm · `
      + `${g.pecas.length} peças · aproveitamento ${pct(util ? (g.area * 1e6) / util : 0)}</p>`
      + g.resultado.sheets.map((_, i) => planoSvg(ctx, g, i)).join("") + `</section>`;
  }).join("");

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<title>Book técnico — ${titulo}</title><style>`
    + `@page{size:A4;margin:12mm}*{box-sizing:border-box}body{margin:0;font:10pt/1.35 Arial,Helvetica,sans-serif;color:#000;background:#fff}`
    + `h1{font-size:22pt;margin:0 0 4mm}h2{font-size:15pt;margin:0 0 2mm;border-bottom:0.4mm solid #000}h3{font-size:11pt;margin:5mm 0 2mm}`
    + `.capa{min-height:250mm;display:flex;flex-direction:column;justify-content:center}.capa dl{display:grid;grid-template-columns:45mm 1fr;gap:1.5mm 4mm;font-size:12pt}.capa dt{color:#444}.capa dd{margin:0;font-weight:700}`
    + `section.modulo,section#ferragens,section#corte,nav{break-before:page}.ficha{margin:0 0 3mm}`
    + `figure{margin:0 0 3mm}figure.croqui svg{width:100%;max-height:150mm}figure.chapa{break-inside:avoid}figure.chapa svg{width:100%}figcaption{font-size:9pt;color:#333}`
    + `table{width:100%;border-collapse:collapse;font-size:8.5pt}table.estreita{width:auto;min-width:50%}th,td{border:0.2mm solid #999;padding:0.8mm 1.5mm;text-align:left;vertical-align:top}`
    + `th{background:#eee}tr{break-inside:avoid}.num{text-align:right;white-space:nowrap}.vazio{color:#555}`
    + `@media screen{body{background:#ddd;padding:8mm}main{background:#fff;max-width:210mm;margin:auto;padding:12mm}.aviso{max-width:210mm;margin:0 auto 6mm;font-size:11pt}}`
    + `@media print{.aviso{display:none}}`
    + `</style></head><body>`
    + `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><pattern id="hachura" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="24" stroke="#2a7" stroke-width="4"/></pattern></defs></svg>`
    + `<p class="aviso">Book técnico · ${titulo}. Para PDF: Imprimir (Ctrl+P) → Salvar como PDF, papel A4.</p><main>`
    + `<section class="capa"><h1>Book técnico</h1><dl>`
    + `<dt>Projeto</dt><dd>${esc(ctx.projeto.name)}</dd><dt>Revisão</dt><dd>${ctx.rev}</dd>${ordem ? `<dt>Ordem de produção</dt><dd>${ordem}</dd>` : ""}`
    + `<dt>Módulos</dt><dd>${modulos.length}</dd><dt>Peças</dt><dd>${r.parts.length}</dd><dt>Chapas</dt><dd>${chapas}</dd><dt>Ferragens</dt><dd>${ferragens} itens</dd>`
    + `</dl></section>`
    + `<nav><h2>Índice</h2><ol class="indice">${indice}</ol></nav>`
    + modulos.map((m, i) => secaoModulo(ctx, m, i)).join("")
    + `<section id="ferragens"><h2>Ferragens do projeto</h2>${tabelaFerragens(ctx, r.hw)}</section>`
    + `<section id="corte"><h2>Planos de corte</h2>${corte}</section>`
    + `</main></body></html>`;
  return { conteudo: html, tipoMime: "text/html; charset=utf-8", extensao: "html", inline: true };
}
