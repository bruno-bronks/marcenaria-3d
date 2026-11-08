import type { Edges } from "../tipos";

export interface ConfigPreco { margem: number; impostos: number; descontoVista: number }
export interface PrecoVenda { comMargem: number; total: number; vista: number }

/** Limite de impostos "por dentro" (SPEC-003 R9). */
export const IMPOSTO_MAXIMO = 60;

/** Margem sobre o custo, impostos por dentro e desconto à vista (SPEC-003 R8–R10; Z16–Z18). */
export function precoVenda(custo: number, cfg: ConfigPreco): PrecoVenda {
  const comMargem = custo * (1 + cfg.margem / 100);
  const total = comMargem / (1 - Math.min(cfg.impostos, IMPOSTO_MAXIMO) / 100);
  const vista = total * (1 - cfg.descontoVista / 100);
  return { comMargem, total, vista };
}

/** Metros de fita com perda (SPEC-003 R4). Mesma ordem de operações do protótipo. */
export function metrosDeFita(pecas: readonly { L: number; W: number; edges: Edges }[], perdaFitaPct: number): number {
  const mm = pecas.reduce((a, p) => a + (p.L * (p.edges[0]! + p.edges[1]!) + p.W * (p.edges[2]! + p.edges[3]!)), 0);
  return (mm / 1000) * (1 + perdaFitaPct / 100);
}

/**
 * Reais → centavos inteiros com arredondamento meio-para-par (half-even), SPEC-003 R12.
 * O valor é primeiro estabilizado em 6 casas para neutralizar ruído de ponto flutuante.
 */
export function paraCentavos(reais: number): number {
  const x = Math.round(reais * 100 * 1e6) / 1e6;
  const piso = Math.floor(x);
  const frac = x - piso;
  if (frac === 0.5) return piso % 2 === 0 ? piso : piso + 1;
  return Math.round(x) + 0; // + 0 normaliza -0
}

/**
 * Rateia `totalCentavos` proporcionalmente às áreas, fechando exatamente o total (Z19, SPEC-003 R11).
 * A diferença de arredondamento vai para o item de maior área (empate: o primeiro).
 * Áreas são arredondadas para inteiro (mm² já são inteiros no domínio); aritmética exata em BigInt.
 */
export function ratearCentavos(totalCentavos: number, areas: readonly number[]): number[] {
  if (!Number.isSafeInteger(totalCentavos) || totalCentavos < 0) throw new RangeError("totalCentavos deve ser inteiro ≥ 0");
  if (areas.length === 0) return [];
  const a = areas.map((x) => BigInt(Math.max(0, Math.round(x))));
  const soma = a.reduce((s, x) => s + x, 0n);
  let maior = 0;
  a.forEach((x, i) => { if (x > a[maior]!) maior = i; });
  if (soma === 0n) return areas.map((_, i) => (i === 0 ? totalCentavos : 0));
  const T = BigInt(totalCentavos);
  const partes = a.map((x) => (T * x) / soma);
  const resto = T - partes.reduce((s, x) => s + x, 0n);
  partes[maior] = partes[maior]! + resto;
  return partes.map(Number);
}
