import type { Modulo } from "../tipos";
import { ESPESSURA_FUNDO, FOLGA_FRENTE } from "../modulo/tipos-modulo";

/**
 * Medidas derivadas de um módulo de caixa, calculadas uma vez e compartilhadas pelos
 * geradores parciais e pelo validador (SPEC-001 R5–R11). Expressões idênticas ao protótipo.
 */
export interface Geometria {
  t: number; w: number; h: number; d: number; bt: number; gap: number;
  zb: number; cd: number; iw: number;
  nD: number; nP: number;
  drawerExt: number; doorExt: number; dzTop: boolean; drawerY0: number; doorY0: number;
  /** Gavetas: altura de cada frente, comprimento da corrediça e caixa interna. */
  fh: number; slideL: number; bw: number; bh: number; bd: number; bx: number; bz: number;
  /** Travessa entre portas e gavetas (quando ambas existem). */
  temTravessa: boolean; ty: number;
  /** Zona livre para divisórias e prateleiras. */
  yb: number; yt: number; temInterior: boolean;
  nDiv: number; bayW: number; nS: number;
}

export function geometria(m: Modulo): Geometria {
  const t = m.t, w = m.w, h = m.h, d = m.d, bt = ESPESSURA_FUNDO, gap = FOLGA_FRENTE;
  const zb = bt, cd = d - bt, iw = w - 2 * t;
  const nD = Math.max(0, m.drawers | 0), nP = Math.max(0, m.doors | 0);
  let drawerExt = 0;
  if (nD > 0) drawerExt = nP > 0 ? Math.min(h * 0.6, nD * 170) : h;
  const doorExt = nP > 0 ? h - drawerExt : 0;
  const dzTop = m.drawerPos !== "base";
  const drawerY0 = dzTop ? h - drawerExt : 0;
  const doorY0 = dzTop ? 0 : drawerExt;

  const fh = nD > 0 ? drawerExt / nD : 0;
  const slideL = Math.max(250, Math.min(550, Math.floor((cd - 20) / 50) * 50));
  const bw = iw - 26, bh = Math.max(60, Math.round(fh - 70)), bd = slideL, bx = t + 13, bz = d - bd;

  let yb = t, yt = h - t, ty = 0;
  const temTravessa = nD > 0 && nP > 0;
  if (temTravessa) {
    ty = dzTop ? drawerY0 - t / 2 : drawerExt - t / 2;
    if (dzTop) yt = ty; else yb = ty + t;
  }
  const temInterior = !(nD > 0 && nP === 0);
  const nDiv = Math.max(0, m.div | 0);
  const bayW = (iw - nDiv * t) / (nDiv + 1);
  const nS = Math.max(0, m.shelves | 0);

  return { t, w, h, d, bt, gap, zb, cd, iw, nD, nP, drawerExt, doorExt, dzTop, drawerY0, doorY0,
    fh, slideL, bw, bh, bd, bx, bz, temTravessa, ty, yb, yt, temInterior, nDiv, bayW, nS };
}
