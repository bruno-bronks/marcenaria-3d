// Item avulso do catálogo da empresa (SPEC-004 R11, v1.2; ADR-0027). O corpo chega em centavos e passa pela MESMA
// normalização da importação (normalizarItem do core, R2): uma chamada por espessura, juntadas com mesclarItem.
// O que se devolve é exatamente o que se grava.
import { itemParaCentavos, mesclarItem, normalizarItem, type ItemCatalogo, type ItemCatalogoCentavos } from "@esquadro/core";

/** Origens aceitas no cadastro avulso: manual ou sugestão da IA conferida pelo usuário. `base` e conectores, nunca. */
export const ORIGENS_ITEM_AVULSO = ["tabela", "ia-nao-verificado"] as const;
const TIPOS = ["chapa", "fundo", "dobradica", "corredica", "puxador", "acessorio"] as const;
const centavos = { type: "integer", minimum: 0 } as const;

/**
 * Forma do corpo (contrato ItemCatalogo). Conferida com `attachValidation`: a falha vira CATALOGO_ITEM_INVALIDO, como
 * as regras cruzadas abaixo. Campos desconhecidos são ignorados (o item é remontado só com os campos do contrato).
 */
export const ESQUEMA_ITEM_AVULSO = {
  type: "object",
  required: ["ref", "fab", "nome", "tipo", "cor", "tex", "source"],
  properties: {
    ref: { type: "string", minLength: 1, maxLength: 64 },
    fab: { type: "string", maxLength: 200 },
    nome: { type: "string", maxLength: 300 },
    tipo: { type: "string", enum: [...TIPOS] },
    cor: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    tex: { type: "string", enum: ["liso", "madeira"] },
    precos: { type: "object", minProperties: 1, maxProperties: 8, propertyNames: { pattern: "^[0-9]{1,2}$" }, additionalProperties: centavos },
    preco: centavos,
    fita: centavos,
    source: { type: "string", enum: [...ORIGENS_ITEM_AVULSO] },
  },
} as const;

export interface CorpoItemAvulso {
  ref: string; fab: string; nome: string; tipo: (typeof TIPOS)[number]; cor: string; tex: "liso" | "madeira";
  precos?: Record<string, number>; preco?: number; fita?: number; source: (typeof ORIGENS_ITEM_AVULSO)[number];
}

export type ResultadoItemAvulso = { ok: true; item: ItemCatalogoCentavos } | { ok: false; motivo: string };

/** Regras que o esquema não expressa (cruzadas entre campos) e a normalização da importação. Puro. */
export function prepararItemAvulso(refCaminho: string, corpo: CorpoItemAvulso): ResultadoItemAvulso {
  const ref = corpo.ref.trim().toUpperCase();
  if (ref !== refCaminho) return { ok: false, motivo: "a referência do corpo é diferente da do endereço" };
  if (!(ORIGENS_ITEM_AVULSO as readonly string[]).includes(corpo.source)) return { ok: false, motivo: "origem não aceita (use tabela ou ia-nao-verificado)" };
  const ehChapa = corpo.tipo === "chapa" || corpo.tipo === "fundo";
  if (ehChapa) {
    if (!corpo.precos || !Object.keys(corpo.precos).length) return { ok: false, motivo: "chapa e fundo precisam de preço por espessura (precos)" };
    if (corpo.preco != null) return { ok: false, motivo: "chapa e fundo usam preço por espessura (precos), não preço unitário" };
  } else {
    if (corpo.preco == null) return { ok: false, motivo: "preço ausente, zero ou inválido" };
    if (corpo.precos != null) return { ok: false, motivo: "preço por espessura só vale para chapa e fundo" };
    if (corpo.fita != null) return { ok: false, motivo: "fita de borda só vale para chapa e fundo" };
  }
  const valores = [...Object.values(corpo.precos ?? {}), corpo.preco, corpo.fita].filter((v): v is number => v != null);
  if (valores.some((v) => !Number.isSafeInteger(v) || v < 0)) return { ok: false, motivo: "valores em centavos inteiros" };
  if (corpo.fita != null && corpo.fita > 100_000_000) return { ok: false, motivo: "fita acima de R$ 1.000.000 por metro" };

  const comum = { ref, fab: corpo.fab, nome: corpo.nome, tipo: corpo.tipo, cor: corpo.cor, tex: corpo.tex };
  const linhas = ehChapa
    ? Object.entries(corpo.precos!).map(([esp, c]) => ({ ...comum, esp, preco: c / 100, ...(corpo.fita != null ? { fita: corpo.fita / 100 } : {}) }))
    : [{ ...comum, preco: corpo.preco! / 100 }];
  let item: ItemCatalogo | undefined;
  const espessuras = new Set<string>();
  for (const linha of linhas) {
    const r = normalizarItem(linha, corpo.source);
    if (!r.ok) return { ok: false, motivo: r.motivo };
    // "06" e "6" viram a mesma espessura: ambíguo, recusa em vez de escolher um dos preços.
    for (const esp of Object.keys(r.item.precos ?? {})) {
      if (espessuras.has(esp)) return { ok: false, motivo: `espessura ${esp} mm repetida` };
      espessuras.add(esp);
    }
    item = mesclarItem(item, r.item);
  }
  return { ok: true, item: itemParaCentavos(item!) };
}
