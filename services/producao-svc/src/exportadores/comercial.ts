// Proposta comercial (SPEC-005 §6, RF-053) em HTML para imprimir/salvar como PDF, e resumo para WhatsApp (RF-054).
// Contêm dados pessoais do cliente: só papéis dono/projetista (SPEC-005 R4a).
import { brl, config, esc, type Arquivo, type Contexto } from "./comum";

/** Data de emissão no fuso de Brasília (a proposta é o único arquivo com data — SPEC-005 R5). */
const dataBr = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

function itens(ctx: Contexto) {
  const valor = new Map(ctx.resultado.perMod.map((v) => [v.moduloId, v.value]));
  return ctx.projeto.modules.map((m) => ({ m, valor: valor.get(m.id) ?? 0 }));
}

export function exportarProposta(ctx: Contexto, emissao: Date): Arquivo {
  const S = config(ctx), c = ctx.projeto.client ?? {}, r = ctx.resultado;
  // Versão emitida: a validade é a congelada na foto (SPEC-003 R14); senão, emissão + dias de validade da configuração.
  const validade = ctx.orcamento?.validoAte ?? new Date(emissao.getTime() + S.validade * 864e5);
  const versao = ctx.orcamento ? ` · Orçamento v${ctx.orcamento.versao}` : "";
  const ferragens = r.hwLines.filter((h) => h.item && h.item.tipo !== "acessorio").map((h) => `${h.q}× ${esc(h.item!.nome)} (${esc(h.item!.fab)})`).join("; ") || "—";
  const parcela = r.total / Math.max(1, S.parcelas);
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<title>Proposta — ${esc(ctx.projeto.name)}${versao}</title><style>`
    + `@page{size:A4;margin:16mm}*{box-sizing:border-box}body{font:11pt/1.5 Arial,Helvetica,sans-serif;color:#1C2628;max-width:820px;margin:24px auto;padding:0 20px;background:#fff}`
    + `h1{font-size:22pt;margin:0}h2{font-size:13pt;margin:22px 0 6px;border-bottom:2px solid #F2B705;padding-bottom:3px}`
    + `table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;border-bottom:1px solid #D2D8D5;text-align:left;vertical-align:top}td.n,th.n{text-align:right;white-space:nowrap}`
    + `.tot{font-size:22pt;font-weight:700;margin:4px 0}.muted{color:#5D6A6D}.sig{display:flex;gap:40px;margin-top:60px}.sig div{flex:1;border-top:1px solid #1C2628;padding-top:4px;text-align:center}`
    + `@media print{body{margin:0;padding:0;max-width:none}.aviso{display:none}}@media screen{.aviso{background:#FFF6D6;border:1px solid #F2B705;padding:8px 12px;border-radius:6px}}`
    + `</style></head><body>`
    + `<p class="aviso">Para gerar o PDF: Imprimir (Ctrl+P) → Salvar como PDF.</p>`
    + `<h1>Proposta comercial · ${esc(ctx.projeto.name)}</h1>`
    + `<p class="muted">${ctx.orcamento ? `Orçamento v${ctx.orcamento.versao} · ` : ""}Emitida em ${dataBr(emissao)} · válida até ${dataBr(validade)} · revisão ${ctx.rev}</p>`
    + `<p><b>Cliente:</b> ${esc(c.name || "—")} &nbsp; <b>Telefone:</b> ${esc(c.phone || "—")}<br><b>Endereço da obra:</b> ${esc(c.addr || "—")}</p>`
    + `<h2>Itens</h2><table><thead><tr><th>Módulo</th><th>Medidas (mm)</th><th>Acabamento</th><th class="n">Valor</th></tr></thead><tbody>`
    + itens(ctx).map(({ m, valor }) => `<tr><td>${esc(m.nome)}</td><td>${m.w} × ${m.h} × ${m.d}</td><td>Caixa ${esc(ctx.item(m.mat)?.nome ?? m.mat)}; frentes ${esc(ctx.item(m.matF)?.nome ?? m.matF)}</td><td class="n">${brl(valor)}</td></tr>`).join("")
    + `</tbody></table>`
    + `<h2>Ferragens inclusas</h2><p>${ferragens}</p>`
    + `<h2>Valor</h2><p class="tot">${brl(r.total)}</p><p>Em até ${S.parcelas}× de ${brl(parcela)} ou ${brl(r.vista)} à vista (${S.descontoVista}% de desconto). Inclui material, fabricação, frete e instalação.</p>`
    + `<h2>Condições</h2><ol>`
    + `<li>Prazo de entrega e instalação: ${S.prazo} dias corridos após a aprovação do projeto final e a medição no local.</li>`
    + `<li>Pagamento conforme a opção escolhida acima; a produção começa após o primeiro pagamento.</li>`
    + `<li>Garantia de ${S.garantia} meses contra defeitos de fabricação e montagem, sem cobrir mau uso, umidade excessiva ou alterações feitas por terceiros.</li>`
    + `<li>Alterações de medidas, materiais ou módulos após a aprovação geram nova proposta.</li>`
    + `<li>O cliente libera o local limpo e com pontos elétricos e hidráulicos prontos na data combinada.</li>`
    + `<li>Cores e padrões podem ter pequenas variações entre lotes do fabricante das chapas.</li></ol>`
    + `<div class="sig"><div>Marcenaria</div><div>${esc(c.name || "Cliente")}</div></div>`
    + `</body></html>`;
  return { conteudo: html, tipoMime: "text/html; charset=utf-8", extensao: "html", inline: true };
}

export function exportarWhatsapp(ctx: Contexto): Arquivo {
  const S = config(ctx), r = ctx.resultado, cliente = ctx.projeto.client?.name;
  const texto = `*${ctx.projeto.name}*${ctx.orcamento ? ` · Orçamento v${ctx.orcamento.versao}` : ""}${cliente ? `\nCliente: ${cliente}` : ""}\n\n`
    + itens(ctx).map(({ m, valor }) => `• ${m.nome} (${m.w}×${m.h}×${m.d} mm): ${brl(valor)}`).join("\n")
    + `\n\n*Total: ${brl(r.total)}*\nEm até ${S.parcelas}× de ${brl(r.total / Math.max(1, S.parcelas))} ou ${brl(r.vista)} à vista.`
    + `\nPrazo: ${S.prazo} dias · Garantia: ${S.garantia} meses.`
    + (ctx.orcamento ? `\nVálido até ${dataBr(ctx.orcamento.validoAte)}.` : "");
  return { conteudo: texto, tipoMime: "text/plain; charset=utf-8", extensao: "txt" };
}
