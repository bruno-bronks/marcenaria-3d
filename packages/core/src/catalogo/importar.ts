// Catálogo da empresa (SPEC-004 v1.1): normalização de itens (R2), leitura de planilha (R3) e catálogo efetivo.
// Puro: sem rede, sem data/hora, sem aleatoriedade — a mesma planilha gera sempre os mesmos itens.
import type { ItemCatalogo, TipoItem } from "../tipos";
import { CATALOGO_BASE } from "./base";

/** Campos como chegam de uma planilha/JSON (nomes já casados pelo cabeçalho). */
export interface ItemBruto {
  ref?: unknown; fab?: unknown; nome?: unknown; tipo?: unknown; esp?: unknown; espessura?: unknown;
  preco?: unknown; cor?: unknown; tex?: unknown; fita?: unknown;
}

export const LIMITES_IMPORTACAO = { linhas: 5000, bytes: 2 * 1024 * 1024, precoMaximo: 1_000_000 } as const;

const semAcento = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Número em formato brasileiro ou internacional: "1.234,56", "1234,56", "1234.56", "R$ 89,90".
 * (O protótipo lia "1.234,56" como 1,234 — corrigido aqui.)
 */
export function paraNumero(v: unknown, padrao: number): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : padrao;
  let s = String(v ?? "").replace(/r\$|\s/gi, "");
  if (!s) return padrao;
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = s.replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");   // "1.234" = mil duzentos e trinta e quatro
  const x = Number(s);
  return Number.isFinite(x) ? x : padrao;
}

/** SPEC-004 R2: tipo por palavras-chave (ordem importa: "dobradiça" antes de "chapa" etc.). */
export function tipoDoTexto(texto: unknown): TipoItem {
  const t = semAcento(texto);
  if (/dobra/.test(t)) return "dobradica";
  if (/corre|gaveta/.test(t)) return "corredica";
  if (/pux/.test(t)) return "puxador";
  if (/fundo|hdf|3mm|6mm/.test(t)) return "fundo";
  if (/chapa|mdf|mdp|painel/.test(t)) return "chapa";
  return (["chapa", "fundo", "dobradica", "corredica", "puxador", "acessorio"] as const).find((k) => k === t) ?? "acessorio";
}

/** Referência estável quando a planilha não traz código: reimportar a mesma linha atualiza em vez de duplicar. */
export function refDerivada(fab: string, nome: string, esp: number): string {
  const base = `${semAcento(fab)}|${semAcento(nome)}|${esp}`;
  let h = 2166136261;
  for (let i = 0; i < base.length; i++) { h ^= base.charCodeAt(i); h = Math.imul(h, 16777619); }
  return "TAB-" + (h >>> 0).toString(36).toUpperCase().padStart(7, "0");
}

/** Cor do contrato (#RRGGBB). Aceita #RGB (expande) — o próprio catálogo base usa "#333". */
export function corHex(v: unknown): string {
  const s = String(v ?? "").trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ("#" + [...s.slice(1)].map((c) => c + c).join("")).toUpperCase();
  return "#B9BDB8";
}

const REF_VALIDA = /^[A-Z0-9][A-Z0-9 ._/-]{0,39}$/;

export type ResultadoNormalizacao = { ok: true; item: ItemCatalogo } | { ok: false; motivo: string };

/** SPEC-004 R2, com validação para importação (preço > 0, limites de texto e de valor). */
export function normalizarItem(o: ItemBruto, origem = "tabela"): ResultadoNormalizacao {
  const nome = String(o.nome ?? "").trim().slice(0, 120);
  const fab = String(o.fab ?? "").trim().slice(0, 60) || "Fornecedor";
  const tipo = tipoDoTexto(o.tipo || nome);
  const esp = Math.round(paraNumero(o.esp ?? o.espessura, tipo === "fundo" ? 6 : 18));
  const preco = paraNumero(o.preco, NaN);
  let ref = String(o.ref ?? "").trim().toUpperCase();

  if (!ref && !nome) return { ok: false, motivo: "sem referência nem nome" };
  const reais = Math.round(preco * 100) / 100;   // valida o que será gravado: 0,001 vira 0,00
  if (!Number.isFinite(reais) || reais <= 0) return { ok: false, motivo: "preço ausente, zero ou inválido" };
  if (preco > LIMITES_IMPORTACAO.precoMaximo) return { ok: false, motivo: "preço acima de R$ 1.000.000" };
  if ((tipo === "chapa" || tipo === "fundo") && (esp < 2 || esp > 60)) return { ok: false, motivo: "espessura fora de 2–60 mm" };
  if (!ref) ref = refDerivada(fab, nome, esp);
  if (!REF_VALIDA.test(ref)) return { ok: false, motivo: "referência com caracteres inválidos (use letras, números, espaço, . _ / -)" };

  const cor = corHex(o.cor);
  const tex = /madeira|amadeirad|wood/i.test(`${o.tex ?? ""} ${nome}`) ? "madeira" : "liso";
  const item: ItemCatalogo = { ref, fab, nome: nome || ref, tipo, cor, tex, source: origem };
  if (tipo === "chapa" || tipo === "fundo") {
    item.precos = { [esp]: reais };
    item.fita = Math.round(paraNumero(o.fita, tipo === "chapa" ? 2.2 : 0) * 100) / 100;
  } else {
    item.preco = reais;
  }
  return { ok: true, item };
}

/** Mesmo item em várias linhas (uma por espessura): junta os preços por espessura. */
export function mesclarItem(atual: ItemCatalogo | undefined, novo: ItemCatalogo): ItemCatalogo {
  if (atual?.precos && novo.precos) return { ...atual, ...novo, precos: { ...atual.precos, ...novo.precos } };
  return novo;
}

// ---------------- leitura de planilha (CSV) e JSON ----------------

const COLUNAS: Record<keyof ItemBruto, string[]> = {
  ref: ["ref", "codigo", "cod", "sku"], fab: ["fab", "marca", "fornecedor"], nome: ["nome", "desc", "produto"],
  tipo: ["tipo", "categoria"], esp: ["esp"], espessura: [], preco: ["prec", "valor", "custo"],
  cor: ["cor"], tex: ["tex"], fita: ["fita"],
};

/** CSV estilo planilha: aspas protegem separador e quebra de linha; "" dentro de aspas = aspas.
 *  Cada registro guarda a linha física (1 = cabeçalho) em que começa, para o relatório apontar a linha certa. */
function lerCsv(texto: string): { linha: number; campos: string[] }[] {
  const primeira = texto.split(/\r?\n/, 1)[0] ?? "";
  const sep = (primeira.match(/;/g) || []).length >= (primeira.match(/,/g) || []).length ? ";" : ",";
  const registros: { linha: number; campos: string[] }[] = [];
  let campo = "", campos: string[] = [], aspas = false, linhaFisica = 1, inicio = 1;
  const fechar = () => {
    campos.push(campo.trim()); campo = "";
    if (campos.some((x) => x !== "")) registros.push({ linha: inicio, campos });
    campos = [];
  };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    if (c === "\n" || (c === "\r" && texto[i + 1] !== "\n")) linhaFisica++;
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { campos.push(campo.trim()); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") { i++; linhaFisica++; }
      fechar();
      inicio = linhaFisica;
    } else campo += c;
  }
  fechar();
  return registros;
}

function bytesUtf8(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }   // par substituto = 4 bytes
    else n += 3;
  }
  return n;
}

export interface LinhaTabela { linha: number; bruto: ItemBruto }
export type LeituraTabela = { ok: true; linhas: LinhaTabela[] } | { ok: false; erro: string };

export function lerTabela(texto: string): LeituraTabela {
  const t = texto.replace(/^﻿/, "");
  if (bytesUtf8(t) > LIMITES_IMPORTACAO.bytes) return { ok: false, erro: "arquivo maior que 2 MB" };
  if (/^\s*[[{]/.test(t)) {
    let j: unknown;
    try { j = JSON.parse(t); } catch { return { ok: false, erro: "JSON inválido" }; }
    const arr = Array.isArray(j) ? j : (j as { itens?: unknown; items?: unknown })?.itens ?? (j as { items?: unknown })?.items;
    if (!Array.isArray(arr)) return { ok: false, erro: "JSON sem lista de itens" };
    if (arr.length > LIMITES_IMPORTACAO.linhas) return { ok: false, erro: `mais de ${LIMITES_IMPORTACAO.linhas} itens` };
    return { ok: true, linhas: arr.map((o, i) => ({ linha: i + 1, bruto: (o && typeof o === "object" ? o : {}) as ItemBruto })) };
  }
  const linhas = lerCsv(t);
  if (linhas.length < 2) return { ok: false, erro: "planilha sem cabeçalho ou sem linhas" };
  if (linhas.length - 1 > LIMITES_IMPORTACAO.linhas) return { ok: false, erro: `mais de ${LIMITES_IMPORTACAO.linhas} linhas` };
  const cab = linhas[0]!.campos.map(semAcento);
  const indice = (chaves: string[]) => {
    for (const k of chaves) { const i = cab.findIndex((h) => h === k); if (i >= 0) return i; }
    for (const k of chaves) { const i = cab.findIndex((h) => h.startsWith(k)); if (i >= 0) return i; }
    return -1;
  };
  const mapa = Object.entries(COLUNAS).map(([campo, chaves]) => [campo, indice(chaves)] as const).filter(([, i]) => i >= 0);
  if (!mapa.some(([c]) => c === "preco")) return { ok: false, erro: "a planilha precisa de uma coluna de preço (preço, valor ou custo)" };
  if (!mapa.some(([c]) => c === "ref" || c === "nome")) return { ok: false, erro: "a planilha precisa de uma coluna de referência ou de nome" };
  return {
    ok: true,
    linhas: linhas.slice(1).map(({ linha, campos }) => ({ linha, bruto: Object.fromEntries(mapa.map(([c, idx]) => [c, campos[idx] ?? ""])) as ItemBruto })),
  };
}

export interface RelatorioImportacao {
  /** Itens finais a gravar (já mesclados com os atuais por espessura). */
  itens: ItemCatalogo[];
  novos: string[];
  atualizados: string[];
  rejeitadas: { linha: number; motivo: string }[];
}

/** SPEC-004 R3: pré-visualização e aplicação usam a MESMA função — o que se vê é o que se grava. */
export function prepararImportacao(texto: string, atuais: readonly ItemCatalogo[]): { ok: true; relatorio: RelatorioImportacao } | { ok: false; erro: string } {
  const leitura = lerTabela(texto);
  if (!leitura.ok) return leitura;
  const porRef = new Map(atuais.map((i) => [i.ref, i]));
  const resultado = new Map<string, ItemCatalogo>();
  const rejeitadas: RelatorioImportacao["rejeitadas"] = [];
  for (const { linha, bruto } of leitura.linhas) {
    const r = normalizarItem(bruto);
    if (!r.ok) { rejeitadas.push({ linha, motivo: r.motivo }); continue; }
    const anterior = resultado.get(r.item.ref) ?? porRef.get(r.item.ref);
    resultado.set(r.item.ref, mesclarItem(anterior, r.item));
  }
  const itens = [...resultado.values()];
  return {
    ok: true,
    relatorio: {
      itens,
      novos: itens.filter((i) => !porRef.has(i.ref)).map((i) => i.ref),
      atualizados: itens.filter((i) => porRef.has(i.ref)).map((i) => i.ref),
      rejeitadas,
    },
  };
}

/** Catálogo efetivo: itens da empresa primeiro (corrigem os do base com a mesma ref), depois o base. */
export function catalogoEfetivo(daEmpresa: readonly ItemCatalogo[], base: readonly ItemCatalogo[] = CATALOGO_BASE): ItemCatalogo[] {
  const proprias = new Set(daEmpresa.map((i) => i.ref));
  return [...daEmpresa, ...base.filter((i) => !proprias.has(i.ref))];
}

// ---------------- fronteira com a API/banco (contrato: valores em centavos inteiros) ----------------

/** Item como o contrato OpenAPI o define: preços em centavos inteiros (SPEC-003 R11). */
export type ItemCatalogoCentavos = Omit<ItemCatalogo, "precos" | "preco" | "fita"> & { precos?: Record<string, number>; preco?: number; fita?: number };

const paraCentavos = (reais: number) => Math.round(reais * 100);

export function itemParaCentavos(i: ItemCatalogo): ItemCatalogoCentavos {
  const { precos, preco, fita, ...resto } = i;
  return {
    ...resto,
    ...(precos ? { precos: Object.fromEntries(Object.entries(precos).map(([k, v]) => [k, paraCentavos(+v)])) } : {}),
    ...(preco != null ? { preco: paraCentavos(preco) } : {}),
    ...(fita != null ? { fita: paraCentavos(fita) } : {}),
  };
}

export function itemDeCentavos(i: ItemCatalogoCentavos): ItemCatalogo {
  const { precos, preco, fita, ...resto } = i;
  return {
    ...resto,
    ...(precos ? { precos: Object.fromEntries(Object.entries(precos).map(([k, v]) => [k, v / 100])) } : {}),
    ...(preco != null ? { preco: preco / 100 } : {}),
    ...(fita != null ? { fita: fita / 100 } : {}),
  };
}

/** Itens canônicos → linhas de planilha (uma por espessura), para reimportar pelo mesmo caminho validado. */
export function itensParaBrutos(itens: readonly ItemCatalogo[]): ItemBruto[] {
  return itens.flatMap((i) => {
    const comum = { ref: i.ref, fab: i.fab, nome: i.nome, tipo: i.tipo, cor: i.cor, tex: i.tex };
    if (i.precos) return Object.entries(i.precos).map(([esp, preco]) => ({ ...comum, esp, preco, fita: i.fita }));
    return [{ ...comum, preco: i.preco }];
  });
}
