import type { ItemCatalogo, Ref } from "../tipos";

/** Busca por referência; primeira ocorrência vence (catálogo base antes do customizado). */
export function buscarItem(catalogo: readonly ItemCatalogo[], ref: Ref): ItemCatalogo | null {
  return catalogo.find((i) => i.ref === ref) || null;
}

/**
 * Preço da chapa na espessura `t` (protótipo: chapaPreco). SPEC-003 R1.
 * Espessura cadastrada → preço direto. Sem a espessura → toma a cadastrada mais próxima
 * (empate: a primeira na ordem das chaves) e ESCALA proporcionalmente: preço[k] × t / k.
 * Itens sem `precos` usam `preco` unitário.
 */
export function precoChapa(item: ItemCatalogo | null, t: number): number {
  if (!item) return 0;
  const precos = item.precos;
  if (precos) {
    if (precos[t] != null) return +precos[t]!;
    const ks = Object.keys(precos).map(Number);
    if (!ks.length) return 0;
    const k = ks.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
    return (precos[k]! * t) / k;
  }
  return +(item.preco ?? 0) || 0;
}
