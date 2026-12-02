// Catálogo efetivo como fonte da pergunta (SPEC-006 R7.3; ADR-0024 §2): pontuação em memória pelos mesmos termos
// da busca full-text. Pura e determinística.
import { TIPOS_ITEM, buscarItem, type ItemCatalogo, type NovaAresta, type RequisitoFerragem } from "@esquadro/core";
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

/** Arestas do mapa de compatibilidade da empresa (já validadas contra o catálogo efetivo) e o catálogo para os nomes. */
export interface MapaDaBusca { arestas: readonly NovaAresta[]; catalogo: readonly ItemCatalogo[] }

/** Itens por lista no texto da fonte: o bastante para responder, sem que um item muito ligado ocupe o texto todo. */
export const ITENS_POR_LISTA = 10;

const juntar = (itens: readonly string[]) => (itens.length <= 1 ? itens.join("") : `${itens.slice(0, -1).join(", ")} e ${itens.at(-1)}`);

/** Requisito da ferragem em linguagem clara (SPEC-006 R24). */
export function descreverRequisito(r: RequisitoFerragem): string {
  if (r.tipo === "espessura_porta") return r.min === r.max ? `exige espessura de porta de ${r.min} mm` : `exige espessura de porta de ${r.min} a ${r.max} mm`;
  return `existe ${r.valores.length === 1 ? "no comprimento" : "nos comprimentos"} ${juntar(r.valores.map(String))} mm`;
}

/**
 * Arestas do item em linguagem clara (SPEC-006 R24): substitutos cadastrados, incompatibilidades e exigências, com a nota
 * de cada uma. Vazio se o item não tem aresta. Listas longas param em 10 itens ("e mais N").
 */
export function descreverArestas(item: ItemCatalogo, mapa: MapaDaBusca): string {
  const nome = (ref: string) => `${buscarItem(mapa.catalogo, ref)?.nome?.trim() || ref} (ref. ${ref})`;
  const comNota = (texto: string, a: NovaAresta) => (a.nota ? `${texto} (nota: ${a.nota})` : texto);
  const lista = (rotulo: string, itens: string[]) => {
    if (!itens.length) return null;
    const mostrados = itens.slice(0, ITENS_POR_LISTA);
    const resto = itens.length - mostrados.length;
    return `${rotulo}: ${mostrados.join("; ")}${resto > 0 ? `; e mais ${resto}` : ""}.`;
  };
  const doItem = mapa.arestas.filter((a) => a.de === item.ref || a.para === item.ref);
  const partes = [
    lista("Substitutos cadastrados", doItem.filter((a) => a.tipo === "substitui" && a.de === item.ref).map((a) => comNota(nome(a.para!), a))),
    lista("Incompatível com", doItem.filter((a) => a.tipo === "incompativel_com").map((a) => comNota(nome(a.de === item.ref ? a.para! : a.de), a))),
    ...doItem.filter((a) => a.tipo === "exige" && a.de === item.ref).map((a) => {
      const texto = descreverRequisito(a.requisito!);
      return `${comNota(texto.charAt(0).toUpperCase() + texto.slice(1), a)}.`;
    }),
  ];
  return partes.filter((p): p is string => !!p).join(" ");
}

/** Limites de cada lista de `compatibilidade` na busca do MCP (a resposta fica pequena mesmo com um item muito ligado). */
export const LIMITES_COMPATIBILIDADE_BUSCA = { substitutos: 20, incompativelCom: 50 } as const;

/** Mapa de compatibilidade de um item, estruturado, para a ferramenta `buscar_catalogo` do MCP (SPEC-006 R24, R25). */
export interface CompatibilidadeDoItem {
  substitutos: { ref: string; nome: string }[];
  incompativelCom: { ref: string; nome: string }[];
  exige: RequisitoFerragem[];
}

/**
 * As mesmas arestas de `descreverArestas`, em forma de dados (sem as notas, que são texto livre da empresa): substitutos
 * cadastrados com `de = item`, incompatibilidades em qualquer lado e uma exigência por tipo de requisito, na ordem de cadastro.
 */
export function compatibilidadeDoItem(item: ItemCatalogo, mapa: MapaDaBusca): CompatibilidadeDoItem {
  const L = LIMITES_COMPATIBILIDADE_BUSCA;
  const nome = (ref: string) => buscarItem(mapa.catalogo, ref)?.nome?.trim() || ref;
  const doItem = mapa.arestas.filter((a) => a.de === item.ref || a.para === item.ref);
  const exige: RequisitoFerragem[] = [];
  for (const a of doItem) if (a.tipo === "exige" && a.de === item.ref && !exige.some((e) => e.tipo === a.requisito!.tipo)) exige.push(a.requisito!);
  return {
    substitutos: doItem.filter((a) => a.tipo === "substitui" && a.de === item.ref).slice(0, L.substitutos).map((a) => ({ ref: a.para!, nome: nome(a.para!) })),
    incompativelCom: doItem.filter((a) => a.tipo === "incompativel_com").slice(0, L.incompativelCom).map((a) => {
      const outra = a.de === item.ref ? a.para! : a.de;
      return { ref: outra, nome: nome(outra) };
    }),
    exige,
  };
}

/**
 * Descrição curta do item, que vira o texto da fonte citada (preços em reais, como no catálogo efetivo do core). Com o
 * mapa, acrescenta as arestas do item (R24).
 */
export function descreverItem(item: ItemCatalogo, mapa?: MapaDaBusca): string {
  const tipo = (TIPOS_ITEM as Record<string, string>)[item.tipo] ?? item.tipo;
  const partes = [`${item.nome} (ref. ${item.ref}), ${item.fab}, tipo ${tipo}.`];
  const precos = Object.entries(item.precos ?? {}).filter(([, v]) => Number.isFinite(+v)).sort(([a], [b]) => +a - +b);
  if (precos.length) partes.push(`Preço da chapa: ${precos.map(([t, v]) => `${t} mm ${reais(+v)}`).join("; ")}.`);
  else if (item.preco != null && Number.isFinite(item.preco)) partes.push(`Preço: ${reais(item.preco)}.`);
  if (item.fita != null && Number.isFinite(item.fita) && item.fita > 0) partes.push(`Fita de borda: ${reais(item.fita)} por metro.`);
  if (mapa) {
    const arestas = descreverArestas(item, mapa);
    if (arestas) partes.push(arestas);
  }
  return partes.join(" ");
}
