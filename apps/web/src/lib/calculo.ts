// Cálculo de engenharia/orçamento fora da thread da UI (RNF-002/003). O resumo é serializável
// (sem referências circulares) para atravessar o postMessage do Web Worker.
import { wrap } from "comlink";
import { consolidar, revisarProjeto, type AchadoRevisao, type AvisoEstrutural, type ConfigProjeto, type ItemCatalogo, type NovaAresta, type PecaConsolidada, type Projeto } from "@esquadro/core";

export interface ColocacaoResumo { code: string; x: number; y: number; w: number; h: number; rot: boolean }
export interface GrupoResumo {
  mat: string; nome: string; cor: string; t: number; madeira: boolean;
  SW: number; SH: number; trim: number;
  chapas: { aproveitamento: number; colocacoes: ColocacaoResumo[] }[];
  sobra: string[];
  /** Com a estratégia otimizada: chapas e área da última chapa que a rápida usaria (SPEC-002 R16). */
  referencia: { chapas: number; area: number } | null;
  /** Sobras reaproveitáveis da última chapa (SPEC-002 R12), na área útil. */
  retalhos: { x: number; y: number; w: number; h: number }[];
}
export interface LinhaChapaResumo { ref: string; nome: string; fab: string; t: number; qty: number; unit: number; cost: number; area: number; fitaM: number; fitaCost: number; sheets: number }
export interface LinhaFerragemResumo { ref: string; nome: string; fab: string; q: number; unit: number; cost: number }

export interface Resumo {
  config: ConfigProjeto;
  pecas: PecaConsolidada[];
  grupos: GrupoResumo[];
  linhas: LinhaChapaResumo[];
  ferragens: LinhaFerragemResumo[];
  matCost: number; fitaCost: number; hwCost: number; mo: number; custo: number;
  comMargem: number; total: number; vista: number;
  perMod: { moduloId: string; value: number }[];
  areaPecas: number; frontArea: number; temSobra: boolean;
  /** Avisos de envergamento de prateleira (RF-014); só informam, não alteram peças nem preço. */
  estrutura: AvisoEstrutural[];
  /** Revisão técnica determinística (SPEC-006 R18): achados de regra, sem IA e sem custo; calculados junto com o resto. */
  revisao: AchadoRevisao[];
}

/**
 * `catalogo`: catálogo efetivo (empresa + base). Sem ele, só o base — o que fazia itens próprios ficarem sem preço (F2.4).
 * `compatibilidade`: arestas do mapa da empresa (F5.4); entram só na revisão técnica (R22), não no orçamento.
 */
export function calcularResumo(p: Projeto, catalogo?: readonly ItemCatalogo[], compatibilidade?: readonly NovaAresta[]): Resumo {
  const R = consolidar(p, catalogo ? { catalogo } : {});
  const S = R.config;
  const SW = S.sheetL - 2 * S.trim, SH = S.sheetW - 2 * S.trim;
  return {
    config: S,
    pecas: R.parts,
    grupos: R.cut.map((g) => ({
      mat: g.mat, nome: g.item?.nome ?? g.mat, cor: g.item?.cor ?? "#cccccc", t: g.t, madeira: g.wood, SW, SH, trim: S.trim,
      chapas: g.resultado.sheets.map((s) => ({
        aproveitamento: s.area / (SW * SH),
        colocacoes: s.used.map((u) => ({ code: u.p.part.code, x: u.x, y: u.y, w: u.w, h: u.h, rot: u.rot })),
      })),
      sobra: g.resultado.over.map((o) => o.part.code),
      referencia: g.resultado.referencia ? { chapas: g.resultado.referencia.chapas, area: g.resultado.referencia.area } : null,
      retalhos: g.retalhos.map(({ x, y, w, h }) => ({ x, y, w, h })),
    })),
    linhas: R.lines.map((l) => ({ ref: l.ref, nome: l.item?.nome ?? l.ref, fab: l.item?.fab ?? "—", t: l.t, qty: l.qty, unit: l.unit, cost: l.cost, area: l.area, fitaM: l.fitaM, fitaCost: l.fitaCost, sheets: l.sheets })),
    ferragens: R.hwLines.map((h) => ({ ref: h.ref, nome: h.item?.nome ?? h.ref, fab: h.item?.fab ?? "—", q: h.q, unit: h.unit, cost: h.cost })),
    matCost: R.matCost, fitaCost: R.fitaCost, hwCost: R.hwCost, mo: R.mo, custo: R.custo,
    comMargem: R.comMargem, total: R.total, vista: R.vista,
    perMod: R.perMod, areaPecas: R.areaPecas, frontArea: R.frontArea, temSobra: R.temSobra, estrutura: R.estrutura,
    revisao: revisarProjeto(p, R, { ...(catalogo ? { catalogo } : {}), ...(compatibilidade?.length ? { compatibilidade } : {}) }),
  };
}

/**
 * Totais do plano de corte para o painel: chapas e aproveitamento (área das peças ÷ área útil das chapas) e,
 * com a estratégia otimizada, os mesmos números da rápida — o ganho que o editor mostra (RF-025).
 */
export function resumoDoCorte(grupos: readonly GrupoResumo[]): { chapas: number; aproveitamento: number; rapida: { chapas: number; aproveitamento: number } | null } {
  let chapas = 0, pecas = 0, util = 0, chapasR = 0, utilR = 0, comReferencia = false;
  for (const g of grupos) {
    const area = g.SW * g.SH;
    const ocupada = g.chapas.reduce((s, c) => s + c.aproveitamento * area, 0);
    chapas += g.chapas.length; pecas += ocupada; util += g.chapas.length * area;
    const nR = g.referencia ? g.referencia.chapas : g.chapas.length;
    if (g.referencia) comReferencia = true;
    chapasR += nR; utilR += nR * area;
  }
  return {
    chapas,
    aproveitamento: util ? pecas / util : 0,
    rapida: comReferencia ? { chapas: chapasR, aproveitamento: utilR ? pecas / utilR : 0 } : null,
  };
}

/** Debounce + descarte de resultados obsoletos (só o pedido mais recente é entregue). */
export function criarAgendador<E, S>(calcular: (e: E) => Promise<S>, entregar: (s: S) => void, atrasoMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let versao = 0;
  return {
    pedir(entrada: E) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const minha = ++versao;
        void calcular(entrada).then((s) => { if (minha === versao) entregar(s); });
      }, atrasoMs);
    },
  };
}

/** Calculadora real do navegador: o core roda num Web Worker (Comlink). Coberta pelo E2E. */
/* v8 ignore next 6 */
export async function criarCalculadoraWorker(): Promise<(p: Projeto, catalogo?: readonly ItemCatalogo[], compatibilidade?: readonly NovaAresta[]) => Promise<Resumo>> {
  const worker = new Worker(new URL("./calculo.worker.ts", import.meta.url), { type: "module" });
  const api = wrap<{ calcularResumo: (p: Projeto, catalogo?: readonly ItemCatalogo[], compatibilidade?: readonly NovaAresta[]) => Resumo }>(worker);
  return (p, catalogo, compatibilidade) => api.calcularResumo(p, catalogo, compatibilidade);
}
