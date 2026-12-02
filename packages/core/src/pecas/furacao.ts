import type { Operacao } from "../tipos";

/** Diâmetro do caneco da dobradiça, mm (SPEC-001 R9). Também é a furação derivada da dobradiça no mapa (SPEC-006 R8). */
export const DIAMETRO_CANECO = 35;

/** Quantidade de dobradiças pela altura da porta (Z6). */
export function qtdCanecos(L: number): number {
  return L <= 900 ? 2 : L <= 1600 ? 3 : L <= 2000 ? 4 : 5;
}

/**
 * Furos de caneco Ø35 ao longo do comprimento da porta (protótipo: hingeHoles). SPEC-001 R9.
 * x_i = round(100 + (L − 200)·i/(n − 1)); y = 22,5 (abre à esquerda) ou W − 22,5.
 */
export function canecos(L: number, W: number, esquerda: boolean): Operacao[] {
  const n = qtdCanecos(L);
  const xs: number[] = [];
  for (let i = 0; i < n; i++) xs.push(Math.round(100 + ((L - 200) * i) / (n - 1)));
  return xs.map((x) => ({ k: "furo", x, y: esquerda ? 22.5 : W - 22.5, d: DIAMETRO_CANECO, auto: true }));
}
