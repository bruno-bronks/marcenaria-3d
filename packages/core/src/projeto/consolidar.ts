import { validarEstrutura, type AvisoEstrutural } from "../estrutura/flecha";
import type { ConfigProjeto, ItemCatalogo, PecaConsolidada, Projeto, Ref } from "../tipos";
import { CATALOGO_BASE } from "../catalogo/base";
import { buscarItem, precoChapa } from "../catalogo/precos";
import { CONFIG_PADRAO } from "../modulo/tipos-modulo";
import { gerarPecas } from "../pecas/gerador";
import { calcularFerragens } from "../ferragens/calcular";
import { estrategiaPorNome } from "../corte/otimizada";
import { retalhos } from "../corte/retalhos";
import type { EstrategiaCorte, PecaCorte, Retangulo, ResultadoCorte } from "../corte/estrategia";
import { metrosDeFita, paraCentavos, precoVenda, ratearCentavos } from "../orcamento/preco";

export interface LinhaChapa {
  kind: "chapa"; item: ItemCatalogo | null; ref: Ref; t: number;
  qty: number; unit: number; cost: number; area: number; fitaM: number; fitaCost: number; sheets: number;
}
export interface LinhaFerragem { ref: Ref; item: ItemCatalogo | null; q: number; unit: number; cost: number }
export interface GrupoCorte {
  mat: Ref; t: number; item: ItemCatalogo | null; area: number; wood: boolean;
  pecas: PecaConsolidada[]; resultado: ResultadoCorte<PecaConsolidada>;
  /** Retalhos da última chapa (SPEC-002 R12), na área útil. Não mudam preço nem chapas. */
  retalhos: Retangulo[];
}

export interface ResultadoProjeto {
  config: ConfigProjeto;
  parts: PecaConsolidada[];
  hw: Record<Ref, number>;
  hwLines: LinhaFerragem[];
  lines: LinhaChapa[];
  cut: GrupoCorte[];
  /** Valores em reais, idênticos ao protótipo (caracterização). */
  matCost: number; fitaCost: number; hwCost: number; mo: number; custo: number;
  comMargem: number; total: number; vista: number;
  perMod: { moduloId: string; value: number }[];
  areaPecas: number; frontArea: number;
  /** Valores em centavos inteiros para persistência e contratos (SPEC-003 R11–R12). */
  centavos: { custo: number; total: number; vista: number; perMod: { moduloId: string; valor: number }[] };
  temSobra: boolean;
  /** Avisos de flecha de prateleira (SPEC-001 R24); não alteram peças nem preço. */
  estrutura: AvisoEstrutural[];
}

export interface OpcoesConsolidar { catalogo?: readonly ItemCatalogo[]; estrategia?: EstrategiaCorte }

/**
 * Peças → ferragens → plano de corte → custos → preço (protótipo: computeAll).
 * SPEC-001 R16, SPEC-002, SPEC-003. Puro: não muta o projeto.
 */
export function consolidar(P: Projeto, opts: OpcoesConsolidar = {}): ResultadoProjeto {
  const catalogo = opts.catalogo ?? CATALOGO_BASE;
  const item = (ref: Ref) => buscarItem(catalogo, ref);
  const S: ConfigProjeto = { ...CONFIG_PADRAO, ...(P.settings || {}) };
  const estrategia = opts.estrategia ?? estrategiaPorNome(S.corte);

  const parts: PecaConsolidada[] = [];
  const hw: Record<Ref, number> = {};
  let code = 1;
  P.modules.forEach((m) => {
    const ps = gerarPecas(m);
    ps.forEach((p) => parts.push({ ...p, code: "P" + code++, modName: m.nome }));
    const h = calcularFerragens(m, ps);
    for (const k in h) hw[k] = (hw[k] || 0) + h[k]!;
  });

  // agrupamento por material + espessura (Z14)
  const grupos: Record<string, { mat: Ref; t: number; parts: PecaConsolidada[] }> = {};
  parts.forEach((p) => { const g = p.mat + "|" + p.t; (grupos[g] = grupos[g] || { mat: p.mat, t: p.t, parts: [] }).parts.push(p); });

  const SW = S.sheetL - 2 * S.trim, SH = S.sheetW - 2 * S.trim;
  const cut: GrupoCorte[] = [];
  const lines: LinhaChapa[] = [];
  let matCost = 0, fitaCost = 0, areaPecas = 0;
  Object.values(grupos).forEach((g) => {
    const it = item(g.mat);
    const wood = !!(it && it.tex === "madeira");
    const pieces: PecaCorte<PecaConsolidada>[] = g.parts.map((p) => ({ L: p.L, W: p.W, canRot: !(wood && p.grain), part: p }));
    const res = estrategia.empacotar(pieces, SW, SH, S.kerf);
    const area = g.parts.reduce((a, p) => a + p.L * p.W, 0) / 1e6;
    areaPecas += area;
    const sheetArea = (S.sheetL * S.sheetW) / 1e6;
    const qty = S.chargeMode === "inteira" ? res.sheets.length : Math.round(((area * 1.15) / sheetArea) * 100) / 100;
    const pr = precoChapa(it, g.t);
    const cost = qty * pr;
    matCost += cost;
    const fitaM = metrosDeFita(g.parts, S.perdaFita);
    const fc = fitaM * ((it && it.fita) || 0);
    fitaCost += fc;
    lines.push({ kind: "chapa", item: it, ref: g.mat, t: g.t, qty, unit: pr, cost, area, fitaM, fitaCost: fc, sheets: res.sheets.length });
    const ultima = res.sheets.at(-1);
    cut.push({ mat: g.mat, t: g.t, item: it, area, wood, pecas: g.parts, resultado: res, retalhos: ultima ? retalhos(ultima, SW, SH, S.kerf) : [] });
  });

  let hwCost = 0;
  const hwLines: LinhaFerragem[] = Object.entries(hw).map(([ref, q]) => {
    const it = item(ref);
    const unit = it ? +(it.preco ?? 0) || 0 : 0;
    const c = q * unit;
    hwCost += c;
    return { ref, item: it, q, unit, cost: c };
  });

  const frontArea = parts.filter((p) => p.role !== "fundo").reduce((a, p) => a + p.L * p.W, 0) / 1e6;
  const mo = frontArea * S.moM2;
  const custo = matCost + fitaCost + hwCost + mo + +S.instalacao + +S.frete;
  const { comMargem, total, vista } = precoVenda(custo, S);

  // rateio por módulo, pela área de peças (SPEC-003 R11)
  const modArea: Record<string, number> = {};
  parts.forEach((p) => { modArea[p.mod] = (modArea[p.mod] || 0) + p.L * p.W; });
  const sumA = Object.values(modArea).reduce((a, b) => a + b, 0) || 1;
  const perMod = P.modules.map((m) => ({ moduloId: m.id, value: (total * (modArea[m.id] || 0)) / sumA }));

  const totalC = paraCentavos(total);
  const rateio = ratearCentavos(Math.max(0, totalC), P.modules.map((m) => modArea[m.id] || 0));

  return {
    config: S, parts, hw, hwLines, lines, cut,
    matCost, fitaCost, hwCost, mo, custo, comMargem, total, vista, perMod, areaPecas, frontArea,
    centavos: {
      custo: paraCentavos(custo), total: totalC, vista: paraCentavos(vista),
      perMod: P.modules.map((m, i) => ({ moduloId: m.id, valor: rateio[i]! })),
    },
    temSobra: cut.some((c) => c.resultado.over.length > 0),
    estrutura: validarEstrutura(P, catalogo, parts),
  };
}
