// Catálogo efetivo como fonte da pergunta (SPEC-006 R7.3; ADR-0024 §2): pontuação em memória pelos mesmos termos
// da busca full-text. Pura e determinística.
import { TIPOS_ITEM, type ItemCatalogo } from "@esquadro/core";
import { LIMITES_CONHECIMENTO, normalizarBusca } from "./texto";

/**
 * Palavras vazias que não distinguem item nenhum ("qual a dobradiça da porta" não deve casar todo item com "da").
 * Só vale para o catálogo: no full-text, o dicionário portuguese do Postgres já descarta as dele.
 */
const VAZIAS = new Set([
  "de", "da", "do", "das", "dos", "em", "no", "na", "nos", "nas", "um", "uma", "uns", "umas", "os", "as", "ao", "aos",
  "para", "pra", "por", "com", "sem", "que", "qual", "quais", "como", "onde", "quando", "se", "ou", "eu", "me", "meu",
  "minha", "voce", "ser", "ter", "tem", "sao", "esta", "este", "essa", "esse", "isso", "isto", "mais", "menos", "muito",
]);

/** Pesos por campo: a referência identifica o item; nome vem depois; fabricante, tipo e cor só aproximam. */
const PESOS = { ref: 3, nome: 2, fab: 1, tipo: 1, cor: 1 } as const;

const tokens = (s: string) => normalizarBusca(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Termo casa com a palavra se for igual, ou se a menor (≥ 4 letras) for prefixo da maior ("corredicas" × "corredica"). */
function casa(termo: string, palavra: string): boolean {
  if (termo === palavra) return true;
  const [menor, maior] = termo.length <= palavra.length ? [termo, palavra] : [palavra, termo];
  return menor.length >= 4 && maior.startsWith(menor);
}

/** Pontuação do item: para cada termo, o maior peso entre os campos em que ele aparece. */
export function pontuarItem(item: ItemCatalogo, termos: readonly string[]): number {
  const ref = tokens(item.ref);
  const campos: [number, string[]][] = [
    [PESOS.ref, [...ref, ref.join("")]],
    [PESOS.nome, tokens(item.nome)],
    [PESOS.fab, tokens(item.fab)],
    [PESOS.tipo, [...tokens(item.tipo), ...tokens((TIPOS_ITEM as Record<string, string>)[item.tipo] ?? "")]],
    [PESOS.cor, tokens(item.cor)],
  ];
  let total = 0;
  for (const t of termos) {
    if (VAZIAS.has(t)) continue;
    let melhor = 0;
    for (const [peso, palavras] of campos) if (peso > melhor && palavras.some((p) => casa(t, p))) melhor = peso;
    total += melhor;
  }
  return total;
}

/** Até `limite` itens com pontuação > 0, da maior para a menor; empate na ordem do catálogo efetivo (empresa primeiro). */
export function melhoresItens(itens: readonly ItemCatalogo[], termos: readonly string[], limite: number = LIMITES_CONHECIMENTO.catalogoPorBusca): ItemCatalogo[] {
  return itens
    .map((item, i) => ({ item, i, p: pontuarItem(item, termos) }))
    .filter((x) => x.p > 0)
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .slice(0, limite)
    .map((x) => x.item);
}

const reais = (v: number) => `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Descrição curta do item, que vira o texto da fonte citada (preços em reais, como no catálogo efetivo do core). */
export function descreverItem(item: ItemCatalogo): string {
  const tipo = (TIPOS_ITEM as Record<string, string>)[item.tipo] ?? item.tipo;
  const partes = [`${item.nome} (ref. ${item.ref}), ${item.fab}, tipo ${tipo}.`];
  const precos = Object.entries(item.precos ?? {}).filter(([, v]) => Number.isFinite(+v)).sort(([a], [b]) => +a - +b);
  if (precos.length) partes.push(`Preço da chapa: ${precos.map(([t, v]) => `${t} mm ${reais(+v)}`).join("; ")}.`);
  else if (item.preco != null && Number.isFinite(item.preco)) partes.push(`Preço: ${reais(item.preco)}.`);
  if (item.fita != null && Number.isFinite(item.fita) && item.fita > 0) partes.push(`Fita de borda: ${reais(item.fita)} por metro.`);
  return partes.join(" ");
}
