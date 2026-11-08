import type { Chapa, EstrategiaCorte, PecaCorte, Retangulo, ResultadoCorte } from "./estrategia";

interface Melhor { x: number; y: number; pw: number; ph: number; rot: boolean; sc: number; sc2: number }
interface Opcoes {
  /**
   * true (padrão, SPEC-002 R13): a peça só entra num retângulo livre se sobrar o kerf até o
   * próximo vizinho; dispensado apenas quando o retângulo encosta na borda da área útil.
   * false: comportamento do protótipo, que pode encostar duas peças sem o corte entre elas
   * (violação de Z11 encontrada na Fase F0).
   */
  kerfEntrePecas: boolean;
}

function colocar<T>(s: Chapa<T>, p: PecaCorte<T>, kerf: number, SW: number, SH: number, o: Opcoes): boolean {
  let best: Melhor | null = null;
  const cabe = (pw: number, ph: number, f: Retangulo) => {
    if (!(pw <= f.w && ph <= f.h)) return false;
    if (!o.kerfEntrePecas) return true;
    return (pw + kerf <= f.w || f.x + f.w >= SW) && (ph + kerf <= f.h || f.y + f.h >= SH);
  };
  const tentar = (pw: number, ph: number, rot: boolean) => {
    for (const f of s.free) {
      if (cabe(pw, ph, f)) {
        const sc = Math.min(f.w - pw, f.h - ph), sc2 = Math.max(f.w - pw, f.h - ph);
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

function criar(nome: string, o: Opcoes): EstrategiaCorte {
  return {
    nome,
    empacotar<T>(pecas: readonly PecaCorte<T>[], SW: number, SH: number, kerf: number): ResultadoCorte<T> {
      const sheets: Chapa<T>[] = [], over: PecaCorte<T>[] = [];
      const ordenadas = [...pecas].sort((a, b) => b.L * b.W - a.L * a.W || b.L - a.L);
      for (const p of ordenadas) {
        if (!((p.L <= SW && p.W <= SH) || (p.canRot && p.W <= SW && p.L <= SH))) { over.push(p); continue; }
        let ok = false;
        for (const s of sheets) if (colocar(s, p, kerf, SW, SH, o)) { ok = true; break; }
        if (!ok) {
          const s: Chapa<T> = { free: [{ x: 0, y: 0, w: SW, h: SH }], used: [], area: 0 };
          sheets.push(s);
          colocar(s, p, kerf, SW, SH, o);
        }
      }
      return { sheets, over };
    },
  };
}

/**
 * MaxRects com Best Short Side Fit — estratégia "rápida" padrão. SPEC-002 R4–R9 e R13.
 * Satisfaz Z7–Z13 (verificado por testes de propriedade).
 */
export const maxRectsBSSF: EstrategiaCorte = criar("maxrects-bssf", { kerfEntrePecas: true });

/**
 * Cópia fiel do `packSheets` do protótipo, mantida SOMENTE para os testes de caracterização.
 * Não usar em produção: pode violar Z11 (peças encostadas sem kerf).
 */
export const maxRectsBSSFLegado: EstrategiaCorte = criar("maxrects-bssf-legado", { kerfEntrePecas: false });
