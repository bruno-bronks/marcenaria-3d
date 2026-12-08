// Conversor Markdown → HTML mínimo para as páginas legais (Termos de Uso e Política de Privacidade).
// Cobre só o subconjunto de docs/legal: títulos, parágrafos, listas (com e sem número), tabelas, negrito, itálico,
// links e código inline. TODO texto é escapado; HTML cru no Markdown nunca chega à saída como marcação.
// Módulo puro (sem Node): roda no build (plugin do Vite) e nos testes.

export function escaparHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export interface OpcoesMarkdown {
  /** Reescreve o destino de links relativos (ex.: "politica-de-privacidade.md" → "/privacidade"). */
  resolverLink?: (destino: string) => string;
}

/** Destinos aceitos num link: http(s), mailto, caminho absoluto do site, âncora ou relativo simples. Nada de "javascript:", "data:" etc. */
function destinoSeguro(destino: string): boolean {
  if (/^(https?:\/\/|mailto:)/i.test(destino)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(destino)) return false;   // qualquer outro esquema
  if (destino.startsWith("//")) return false;
  return /^[\w\-./#?=&%@~]+$/.test(destino);
}

const TOKEN = new RegExp([
  "`([^`]+)`",                                              // 1 código
  "\\[([^\\]]+)\\]\\(([^)\\s]+)\\)",                        // 2 texto, 3 destino
  "\\*\\*(.+?)\\*\\*",                                      // 4 negrito
  "(?<![*\\w])\\*([^*\\s](?:[^*]*[^*\\s])?)\\*(?![*\\w])",  // 5 itálico
  "(https?:\\/\\/[^\\s<>()]*[^\\s<>().,;:!?])",             // 6 URL solta
  "([\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)*\\.[a-z]{2,})",         // 7 e-mail solto
].join("|"), "gi");

function inline(texto: string, op: OpcoesMarkdown, dentroDeLink = false): string {
  let saida = "";
  let ultimo = 0;
  for (const m of texto.matchAll(TOKEN)) {
    const i = m.index ?? 0;
    saida += escaparHtml(texto.slice(ultimo, i));
    ultimo = i + m[0].length;
    if (m[1] !== undefined) saida += `<code>${escaparHtml(m[1])}</code>`;
    else if (m[2] !== undefined) {
      const bruto = m[3]!;
      const destino = op.resolverLink ? op.resolverLink(bruto) : bruto;
      if (dentroDeLink || !destinoSeguro(destino)) saida += inline(m[2], op, true);
      else saida += `<a href="${escaparHtml(destino)}">${inline(m[2], op, true)}</a>`;
    } else if (m[4] !== undefined) saida += `<strong>${inline(m[4], op, dentroDeLink)}</strong>`;
    else if (m[5] !== undefined) saida += `<em>${inline(m[5], op, dentroDeLink)}</em>`;
    else if (m[6] !== undefined) saida += dentroDeLink ? escaparHtml(m[6]) : `<a href="${escaparHtml(m[6])}">${escaparHtml(m[6])}</a>`;
    else if (m[7] !== undefined) saida += dentroDeLink ? escaparHtml(m[7]) : `<a href="mailto:${escaparHtml(m[7])}">${escaparHtml(m[7])}</a>`;
  }
  return saida + escaparHtml(texto.slice(ultimo));
}

/** "1. Quem somos" → "1-quem-somos" (id estável para âncoras). */
export function slug(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

const RE_TITULO = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const RE_LISTA = /^\s{0,3}[-*+]\s+(.*)$/;
const RE_NUMERADA = /^\s{0,3}\d+[.)]\s+(.*)$/;
const RE_SEP_TABELA = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

const linhaTabela = (l: string) => l.trim().startsWith("|") || (l.includes("|") && l.trim().length > 0);

function celulas(linha: string): string[] {
  let l = linha.trim();
  if (l.startsWith("|")) l = l.slice(1);
  if (l.endsWith("|") && !l.endsWith("\\|")) l = l.slice(0, -1);
  return l.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** Remove comentários HTML (inclusive o rascunho do topo) antes de converter. */
export function semComentarios(md: string): string {
  return md.replace(/<!--[\s\S]*?-->/g, "");
}

/** Primeiro título de nível 1 (texto puro), ou null. */
export function tituloDoDocumento(md: string): string | null {
  for (const linha of semComentarios(md).split(/\r?\n/)) {
    const m = /^#\s+(.+?)\s*#*\s*$/.exec(linha);
    if (m) return m[1]!.replace(/[*`]/g, "");
  }
  return null;
}

export function markdownParaHtml(md: string, op: OpcoesMarkdown = {}): string {
  const linhas = semComentarios(md).split(/\r?\n/);
  const html: string[] = [];
  let ultimoTitulo = "";
  let i = 0;

  const iniciaBloco = (l: string, seguinte?: string) =>
    RE_TITULO.test(l) || RE_LISTA.test(l) || RE_NUMERADA.test(l) || (l.includes("|") && seguinte !== undefined && RE_SEP_TABELA.test(seguinte) && seguinte.includes("-"));

  while (i < linhas.length) {
    const linha = linhas[i]!;
    if (!linha.trim()) { i++; continue; }

    const titulo = RE_TITULO.exec(linha);
    if (titulo) {
      const nivel = titulo[1]!.length;
      const texto = titulo[2]!;
      ultimoTitulo = texto.replace(/[*`]/g, "");
      const id = slug(ultimoTitulo);
      html.push(`<h${nivel}${id ? ` id="${id}"` : ""}>${inline(texto, op)}</h${nivel}>`);
      i++;
      continue;
    }

    if (linha.includes("|") && linhas[i + 1] !== undefined && RE_SEP_TABELA.test(linhas[i + 1]!) && linhas[i + 1]!.includes("-")) {
      const cab = celulas(linha);
      i += 2;
      const corpo: string[][] = [];
      while (i < linhas.length && linhas[i]!.trim() && linhaTabela(linhas[i]!)) { corpo.push(celulas(linhas[i]!)); i++; }
      const rotulo = ultimoTitulo ? `Tabela: ${ultimoTitulo}` : "Tabela";
      html.push(
        `<div class="tabela" role="region" aria-label="${escaparHtml(rotulo)}" tabindex="0"><table>`
        + `<thead><tr>${cab.map((c) => `<th scope="col">${inline(c, op)}</th>`).join("")}</tr></thead>`
        + `<tbody>${corpo.map((l) => `<tr>${cab.map((_, k) => `<td>${inline(l[k] ?? "", op)}</td>`).join("")}</tr>`).join("")}</tbody>`
        + `</table></div>`,
      );
      continue;
    }

    const lista = RE_LISTA.test(linha) ? RE_LISTA : RE_NUMERADA.test(linha) ? RE_NUMERADA : null;
    if (lista) {
      const tag = lista === RE_LISTA ? "ul" : "ol";
      // A sublista ou a tabela parte a numeração em várias listas: cada uma continua do número escrito (contratos citam "item 2").
      const inicio = tag === "ol" ? Number(/\d+/.exec(linha)![0]) : 1;
      const itens: string[] = [];
      while (i < linhas.length && linhas[i]!.trim()) {
        const l = linhas[i]!;
        const m = lista.exec(l);
        if (m) itens.push(m[1]!);
        else if (RE_TITULO.test(l) || RE_LISTA.test(l) || RE_NUMERADA.test(l)) break;   // outro tipo de bloco encerra a lista
        else if (itens.length) itens[itens.length - 1] += ` ${l.trim()}`;               // continuação do item
        i++;
      }
      html.push(`<${tag}${inicio > 1 ? ` start="${inicio}"` : ""}>${itens.map((t) => `<li>${inline(t, op)}</li>`).join("")}</${tag}>`);
      continue;
    }

    const par: string[] = [];
    while (i < linhas.length && linhas[i]!.trim() && (par.length === 0 || !iniciaBloco(linhas[i]!, linhas[i + 1]))) { par.push(linhas[i]!.trim()); i++; }
    html.push(`<p>${inline(par.join(" "), op)}</p>`);
  }
  return html.join("\n");
}

/** Põe "Nesta página" (links para os títulos de nível 2) logo abaixo do título. Com menos de três, a página é curta: fica como está. */
export function comSumario(html: string): string {
  const itens = [...html.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)].map((m) => `<li><a href="#${m[1]}">${m[2]!.replace(/<[^>]+>/g, "")}</a></li>`);
  if (itens.length < 3) return html;
  return html.replace("</h1>", () => `</h1>
<details class="sumario"><summary>Nesta página</summary><ul>${itens.join("")}</ul></details>`);
}
