import type { Chapa, PecaCorte, Retangulo, ResultadoCorte } from "./estrategia";

/**
 * Heurísticas MaxRects (SPEC-002 R6, R10): como escolher, entre os retângulos livres onde a peça cabe,
 * aquele em que ela entra. Todas respeitam R4 (kerf) e R13 (kerf entre peças).
 * - bssf: menor sobra do lado menor (empate: lado maior) — a estratégia rápida;
 * - blsf: menor sobra do lado maior (empate: lado menor);
 * - baf: menor área livre restante (empate: lado menor);
 * - bl: Bottom-Left — menor topo da peça (empate: mais à esquerda).
 */
export const HEURISTICAS = ["bssf", "blsf", "baf", "bl"] as const;
export type Heuristica = (typeof HEURISTICAS)[number];

interface Melhor { x: number; y: number; pw: number; ph: number; rot: boolean; sc: number; sc2: number }

function pontuar(h: Heuristica, f: Retangulo, pw: number, ph: number): [number, number] {
  const dw = f.w - pw, dh = f.h - ph;
  switch (h) {
    case "bssf": return [Math.min(dw, dh), Math.max(dw, dh)];
    case "blsf": return [Math.max(dw, dh), Math.min(dw, dh)];
    case "baf": return [f.w * f.h - pw * ph, Math.min(dw, dh)];
    case "bl": return [f.y + ph, f.x];
  }
}

/** Tenta colocar `p` na chapa `s`; devolve false se não couber em nenhum retângulo livre. */
export function colocar<T>(s: Chapa<T>, p: PecaCorte<T>, kerf: number, SW: number, SH: number, h: Heuristica, kerfEntrePecas: boolean): boolean {
  let best: Melhor | null = null;
  const cabe = (pw: number, ph: number, f: Retangulo) => {
    if (!(pw <= f.w && ph <= f.h)) return false;
    if (!kerfEntrePecas) return true;
    return (pw + kerf <= f.w || f.x + f.w >= SW) && (ph + kerf <= f.h || f.y + f.h >= SH);
  };
  const tentar = (pw: number, ph: number, rot: boolean) => {
    for (const f of s.free) {
      if (cabe(pw, ph, f)) {
        const [sc, sc2] = pontuar(h, f, pw, ph);
        if (!best || sc < best.sc || (sc === best.sc && sc2 < best.sc2)) best = { x: f.x, y: f.y, pw, ph, rot, sc, sc2 };
      }
    }
  };
  tentar(p.L, p.W, false);
  if (p.canRot) tentar(p.W, p.L, true);
  if (!best) return false;
  const b: Melhor = best;
  const r = { x: b.x, y: b.y, w: b.pw + kerf, h: b.ph + kerf };
  const nf: Retangulo[] = [];
  for (const f of s.free) {
    if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) { nf.push(f); continue; }
    if (r.x > f.x) nf.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
    if (r.x + r.w < f.x + f.w) nf.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, h: f.h });
    if (r.y > f.y) nf.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
    if (r.y + r.h < f.y + f.h) nf.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - r.y - r.h });
  }
  // remove retângulos contidos em outros (mantém um único representante de duplicatas)
  s.free = nf.filter((a, i) => !nf.some((c, j) => j !== i && a.x >= c.x && a.y >= c.y && a.x + a.w <= c.x + c.w && a.y + a.h <= c.y + c.h
    && (j < i || !(a.x === c.x && a.y === c.y && a.w === c.w && a.h === c.h))));
  s.used.push({ x: b.x, y: b.y, w: b.pw, h: b.ph, rot: b.rot, p });
  s.area += p.L * p.W;
  return true;
}

/** Cabe numa chapa vazia (em alguma orientação permitida)? Senão vai para a sobra (R7, Z12). */
export const cabeNaChapa = <T>(p: PecaCorte<T>, SW: number, SH: number) => (p.L <= SW && p.W <= SH) || (p.canRot && p.W <= SW && p.L <= SH);

export const novaChapa = <T>(SW: number, SH: number): Chapa<T> => ({ free: [{ x: 0, y: 0, w: SW, h: SH }], used: [], area: 0 });

/**
 * Empacota as peças NA ORDEM DADA com a heurística `h` (R7: primeira chapa aberta onde couber; senão abre outra).
 * `kerfEntrePecas = false` só existe para reproduzir o protótipo nos testes de caracterização.
 */
export function empacotarCom<T>(ordenadas: readonly PecaCorte<T>[], SW: number, SH: number, kerf: number, h: Heuristica, kerfEntrePecas = true): ResultadoCorte<T> {
  const sheets: Chapa<T>[] = [], over: PecaCorte<T>[] = [];
  for (const p of ordenadas) {
    if (!cabeNaChapa(p, SW, SH)) { over.push(p); continue; }
    let ok = false;
    for (const s of sheets) if (colocar(s, p, kerf, SW, SH, h, kerfEntrePecas)) { ok = true; break; }
    if (!ok) {
      const s = novaChapa<T>(SW, SH);
      sheets.push(s);
      colocar(s, p, kerf, SW, SH, h, kerfEntrePecas);
    }
  }
  return { sheets, over };
}

/** Ordem da estratégia rápida (R5): área decrescente, empate por L decrescente; estável. */
export const ordenarPorArea = <T>(pecas: readonly PecaCorte<T>[]) => [...pecas].sort((a, b) => b.L * b.W - a.L * a.W || b.L - a.L);
