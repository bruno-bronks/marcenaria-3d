import type { Chapa, Retangulo } from "./estrategia";

/** Lado mínimo de um retalho reutilizável, em mm (SPEC-002 R12). */
export const RETALHO_MINIMO = 300;

/** Retira `r` (ocupação já com kerf) de cada livre, como no MaxRects, e remove os contidos em outros. */
function subtrair(livres: readonly Retangulo[], r: Retangulo): Retangulo[] {
  const nf: Retangulo[] = [];
  for (const f of livres) {
    if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) { nf.push(f); continue; }
    if (r.x > f.x) nf.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
    if (r.x + r.w < f.x + f.w) nf.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, h: f.h });
    if (r.y > f.y) nf.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
    if (r.y + r.h < f.y + f.h) nf.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - r.y - r.h });
  }
  return nf.filter((a, i) => !nf.some((c, j) => j !== i && a.x >= c.x && a.y >= c.y && a.x + a.w <= c.x + c.w && a.y + a.h <= c.y + c.h
    && (j < i || !(a.x === c.x && a.y === c.y && a.w === c.w && a.h === c.h))));
}

/**
 * Retalhos reutilizáveis de uma chapa (SPEC-002 R12, Z34). Os livres do MaxRects se sobrepõem, então a escolha
 * é gulosa: o maior (empate: menor y, depois menor x) vira retalho, sua ocupação COM kerf sai dos demais, e repete.
 * Como nas peças (R13), o retalho deixa o kerf até o vizinho, exceto no lado que encosta na borda da área útil.
 * Pura: não altera a chapa.
 */
export function retalhos<T>(chapa: Chapa<T>, SW: number, SH: number, kerf: number, minimo = RETALHO_MINIMO): Retangulo[] {
  const util = (f: Retangulo): Retangulo => ({
    x: f.x, y: f.y,
    w: f.x + f.w >= SW ? f.w : f.w - kerf,
    h: f.y + f.h >= SH ? f.h : f.h - kerf,
  });
  let livres = chapa.free.map((f) => ({ ...f }));
  const out: Retangulo[] = [];
  for (;;) {
    let melhor: Retangulo | null = null;
    for (const f of livres) {
      const r = util(f);
      if (r.w < minimo || r.h < minimo) continue;
      if (!melhor || r.w * r.h > melhor.w * melhor.h || (r.w * r.h === melhor.w * melhor.h && (r.y < melhor.y || (r.y === melhor.y && r.x < melhor.x)))) melhor = r;
    }
    if (!melhor) return out;
    out.push(melhor);
    livres = subtrair(livres, { x: melhor.x, y: melhor.y, w: melhor.w + kerf, h: melhor.h + kerf });
  }
}
