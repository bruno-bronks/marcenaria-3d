import type { Modulo, Peca } from "../tipos";
import { gerarPecas } from "../pecas/gerador";

/**
 * Croqui do módulo (SPEC-005 R6–R8, Z37): vistas frontal, lateral esquerda e superior em 1º diedro (ABNT NBR 10067),
 * montadas só a partir das caixas das peças geradas. Coordenadas de cada vista em mm, origem no canto inferior esquerdo,
 * eixo vertical para cima. Puro e determinístico: o editor e o servidor desenham o mesmo croqui.
 */

export type Traco = "cheio" | "tracejado";
export interface RetanguloCroqui { x: number; y: number; w: number; h: number; traco: Traco; rotulo?: string }
export interface FuroCroqui { x: number; y: number; d: number }
/** Cota: `h` mede ao longo do eixo horizontal da vista, `v` ao longo do vertical. `nivel` < 0 = abaixo/à esquerda. */
export interface CotaCroqui { eixo: "h" | "v"; de: number; ate: number; nivel: number }
export interface VistaCroqui {
  nome: "frontal" | "lateral" | "superior";
  titulo: string;
  largura: number; altura: number;
  retangulos: RetanguloCroqui[];
  furos: FuroCroqui[];
  cotas: CotaCroqui[];
  /** Observação sob o título (ex.: folgas pequenas demais para cotar no desenho). */
  nota?: string;
}
export interface Croqui {
  moduloId: string; nome: string;
  frontal: VistaCroqui; lateral: VistaCroqui; superior: VistaCroqui;
  /** Cadeias da vista frontal (Z37): laterais/vãos/divisórias; base/vãos/prateleiras/travessa/topo; frentes e folgas. */
  cadeiaH: number[]; cadeiaV: number[]; cadeiaFrentes: number[];
  /** Profundidade do corpo (sem frentes) e total (com frentes). */
  profundidadeCorpo: number; profundidadeTotal: number;
}

const EPS = 1e-6;
/** Trechos menores que isto (folgas de frente) não recebem texto no desenho; vão para a nota da vista. */
export const COTA_MINIMA = 10;
const ARREDONDA = (v: number) => Math.round(v * 1e6) / 1e6;

/** Fronteiras ordenadas e sem repetição de `{a, b}` ∪ extremos dos intervalos contidos em [a, b]. */
function fronteiras(intervalos: readonly (readonly [number, number])[], a: number, b: number): number[] {
  const xs = [a, b];
  for (const [i, f] of intervalos) for (const v of [i, f]) if (v > a + EPS && v < b - EPS) xs.push(v);
  xs.sort((p, q) => p - q);
  return xs.filter((v, k) => k === 0 || v - xs[k - 1]! > EPS).map(ARREDONDA);
}
const diferencas = (xs: readonly number[]) => xs.slice(1).map((v, k) => ARREDONDA(v - xs[k]!));
/** Cotas encadeadas entre fronteiras consecutivas (só quando a cadeia tem mais de um trecho). */
const cotasDaCadeia = (eixo: "h" | "v", xs: readonly number[], nivel: number): CotaCroqui[] =>
  xs.length > 2 ? xs.slice(1).map((ate, k) => ({ eixo, de: xs[k]!, ate, nivel })) : [];

const ehVertical = (p: Peca) => p.sx < p.sy;
const ehHorizontal = (p: Peca) => p.sy < p.sx;

interface Envelope { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }
function envelope(ps: readonly Peca[]): Envelope {
  const e = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const p of ps) {
    e.x0 = Math.min(e.x0, p.x0); e.x1 = Math.max(e.x1, p.x0 + p.sx);
    e.y0 = Math.min(e.y0, p.y0); e.y1 = Math.max(e.y1, p.y0 + p.sy);
    e.z0 = Math.min(e.z0, p.z0); e.z1 = Math.max(e.z1, p.z0 + p.sz);
  }
  return ps.length ? e : { x0: 0, x1: 0, y0: 0, y1: 0, z0: 0, z1: 0 };
}

const rotulo = (p: Peca): string | undefined => ("code" in p && typeof p.code === "string" ? p.code : undefined);

/** Croqui como dados (testável contra o Z37). Aceita `PecaConsolidada` para rotular as frentes com o código. */
export function croquiDoModulo(m: Modulo, pecas: readonly Peca[] = gerarPecas(m)): Croqui {
  const E = envelope(pecas);
  const W = ARREDONDA(E.x1 - E.x0), H = ARREDONDA(E.y1 - E.y0), D = ARREDONDA(E.z1 - E.z0);
  const corpo = pecas.filter((p) => p.role === "corpo");
  const frentes = pecas.filter((p) => p.role === "frente");
  const caixa = !m.panel && !m.top;
  const naoFrentes = pecas.filter((p) => p.role !== "frente");
  const Ec = naoFrentes.length ? envelope(naoFrentes) : E;
  const profundidadeCorpo = ARREDONDA(Ec.z1 - Ec.z0);

  // Frontal: (x, y).
  const xs = fronteiras(corpo.filter(ehVertical).map((p) => [p.x0 - E.x0, p.x0 + p.sx - E.x0] as const), 0, W);
  const ys = fronteiras(corpo.filter(ehHorizontal).map((p) => [p.y0 - E.y0, p.y0 + p.sy - E.y0] as const), 0, H);
  const yf = caixa && frentes.length ? fronteiras(frentes.map((p) => [p.y0 - E.y0, p.y0 + p.sy - E.y0] as const), 0, H) : [];
  const frontal: VistaCroqui = {
    nome: "frontal", titulo: "Vista frontal", largura: W, altura: H,
    retangulos: [
      ...(caixa ? frentes : []).map((p) => ({ x: p.x0 - E.x0, y: p.y0 - E.y0, w: p.sx, h: p.sy, traco: "tracejado" as const, ...(rotulo(p) ? { rotulo: rotulo(p)! } : {}) })),
      ...(caixa ? corpo : pecas).map((p) => ({ x: p.x0 - E.x0, y: p.y0 - E.y0, w: p.sx, h: p.sy, traco: "cheio" as const })),
    ],
    furos: [],
    ...(caixa && diferencas(yf).some((v) => v < COTA_MINIMA)
      ? { nota: `Folgas das frentes: ${[...new Set(diferencas(yf).filter((v) => v < COTA_MINIMA))].sort((a, b) => a - b).map(medidaCota).join(" e ")} mm` } : {}),
    cotas: [
      ...(caixa ? cotasDaCadeia("h", xs, -1) : []), { eixo: "h", de: 0, ate: W, nivel: caixa && xs.length > 2 ? -2 : -1 },
      ...(caixa ? cotasDaCadeia("v", ys, -1) : []), { eixo: "v", de: 0, ate: H, nivel: caixa && ys.length > 2 ? -2 : -1 },
      ...(caixa ? cotasDaCadeia("v", yf, 1) : []),
    ],
  };

  // Lateral esquerda vista de fora, 1º diedro: horizontal = z (frente à direita), vertical = y.
  const latE = pecas.find((p) => p.key === "lat-e");
  const naLateral = (p: Peca): Traco | null =>
    !caixa || p.role === "fundo" || p.role === "frente" || p === latE ? "cheio" : p.role === "corpo" ? "tracejado" : null;
  const ret = (traco: Traco, x: number, y: number, w: number, h: number): RetanguloCroqui => ({ x, y, w, h, traco });
  const lateralRets = pecas.flatMap((p) => { const t = naLateral(p); return t ? [ret(t, p.z0 - E.z0, p.y0 - E.y0, p.sz, p.sy)] : []; });
  // Furo da lateral esquerda (SPEC-001 R27): x ao longo de L (altura, a partir de y0), y a partir de C1 (a frente).
  const furosLat: FuroCroqui[] = (latE?.ops ?? []).flatMap((o) => {
    const f = o.face ?? "A";
    return o.k === "furo" && (f === "A" || f === "B")
      ? [{ x: ARREDONDA(latE!.z0 + latE!.W - o.y - E.z0), y: ARREDONDA(latE!.y0 + o.x - E.y0), d: o.d }] : [];
  });
  const lateral: VistaCroqui = {
    nome: "lateral", titulo: "Vista lateral esquerda", largura: D, altura: H,
    retangulos: ordenar(lateralRets), furos: furosLat,
    cotas: [
      { eixo: "h", de: Ec.z0 - E.z0, ate: Ec.z1 - E.z0, nivel: -1 },
      ...(Math.abs(D - profundidadeCorpo) > EPS ? [{ eixo: "h" as const, de: 0, ate: D, nivel: -2 }] : []),
      { eixo: "v", de: 0, ate: H, nivel: 1 },
    ],
  };

  // Superior, 1º diedro: horizontal = x, vertical = profundidade com a frente embaixo.
  const noTopo = (p: Peca) => !caixa || p.role === "fundo" || p.role === "frente" || p.key === "lat-e" || p.key === "lat-d" || p.key === "topo";
  const superior: VistaCroqui = {
    nome: "superior", titulo: "Vista superior", largura: W, altura: D,
    retangulos: pecas.filter(noTopo).map((p) => ret("cheio", p.x0 - E.x0, E.z1 - (p.z0 + p.sz), p.sx, p.sz)),
    furos: [],
    cotas: [{ eixo: "h", de: 0, ate: W, nivel: -1 }, { eixo: "v", de: 0, ate: D, nivel: -1 }],
  };

  return {
    moduloId: m.id, nome: m.nome, frontal, lateral, superior,
    cadeiaH: diferencas(xs), cadeiaV: diferencas(ys), cadeiaFrentes: diferencas(yf),
    profundidadeCorpo, profundidadeTotal: D,
  };
}

/** Tracejados primeiro, para o traço cheio ficar por cima. */
const ordenar = (rs: RetanguloCroqui[]) => [...rs.filter((r) => r.traco === "tracejado"), ...rs.filter((r) => r.traco === "cheio")];

// ---------------------------------------------------------------------------------------------------------------
// SVG

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);
/** Número estável no SVG: até 2 casas, sem -0. */
const n = (v: number) => { const r = Math.round(v * 100) / 100; return String(Object.is(r, -0) ? 0 : r); };
/** Medida da cota: mm com até 1 casa e vírgula (R8). */
export const medidaCota = (v: number) => String(Math.round(v * 10) / 10).replace(".", ",");

/** SVG do croqui: frontal no alto à esquerda, lateral esquerda à direita dela e superior abaixo (1º diedro). */
export function croquiSvg(c: Croqui): string {
  const maior = Math.max(c.frontal.largura, c.frontal.altura, c.lateral.largura, 1);
  const u = Math.max(12, maior / 24);                          // unidade de desenho: espaçamento de cotas e texto
  const fonte = u * 0.85, passo = u * 1.6, margem = passo * 2.6;
  const vao = margem * 1.4;
  const F = c.frontal, L = c.lateral, S = c.superior;
  const posF = { x: margem, y: margem };
  const posL = { x: posF.x + F.largura + vao + passo, y: posF.y };
  const posS = { x: posF.x, y: posF.y + Math.max(F.altura, L.altura) + vao + passo };
  const larg = Math.max(posL.x + L.largura, posS.x + S.largura) + margem * 1.2;
  const alt = posS.y + S.altura + margem + fonte * 2;
  const tr = u / 4;

  const partes: string[] = [];
  const vista = (v: VistaCroqui, o: { x: number; y: number }) => {
    // Converte (x, y) da vista (y para cima) em coordenadas do SVG (y para baixo).
    const X = (x: number) => o.x + x, Y = (y: number) => o.y + v.altura - y;
    const g: string[] = [];
    for (const r of v.retangulos) {
      const traco = r.traco === "tracejado" ? ` stroke-dasharray="${n(u / 2)} ${n(u / 3)}" stroke="#555"` : ` stroke="#000"`;
      g.push(`<rect x="${n(X(r.x))}" y="${n(Y(r.y + r.h))}" width="${n(r.w)}" height="${n(r.h)}" fill="none"${traco}/>`);
      if (r.rotulo) g.push(`<text x="${n(X(r.x + r.w / 2))}" y="${n(Y(r.y + r.h / 2) + fonte / 3)}" font-size="${n(fonte)}" text-anchor="middle" fill="#555">${esc(r.rotulo)}</text>`);
    }
    for (const f of v.furos) g.push(`<circle cx="${n(X(f.x))}" cy="${n(Y(f.y))}" r="${n(Math.max(f.d / 2, u / 8))}" fill="none" stroke="#b00"/>`);
    for (const k of v.cotas) g.push(cota(k, v, X, Y));
    g.push(`<text x="${n(o.x + v.largura / 2)}" y="${n(o.y + v.altura + margem - fonte * 0.2)}" font-size="${n(fonte * 1.1)}" text-anchor="middle" font-weight="700">${esc(v.titulo)}</text>`);
    if (v.nota) g.push(`<text x="${n(o.x + v.largura / 2)}" y="${n(o.y + v.altura + margem + fonte)}" font-size="${n(fonte * 0.8)}" text-anchor="middle" fill="#333">${esc(v.nota)}</text>`);
    partes.push(`<g class="vista-${v.nome}">${g.join("")}</g>`);
  };

  function cota(k: CotaCroqui, v: VistaCroqui, X: (x: number) => number, Y: (y: number) => number): string {
    const txt = k.ate - k.de < COTA_MINIMA ? "" : medidaCota(k.ate - k.de);
    if (k.eixo === "h") {
      const yb = k.nivel < 0 ? Y(0) + passo * -k.nivel : Y(v.altura) - passo * k.nivel;
      const ext = k.nivel < 0 ? Y(0) : Y(v.altura);
      const x1 = X(k.de), x2 = X(k.ate);
      return `<g class="cota">`
        + `<line x1="${n(x1)}" y1="${n(ext)}" x2="${n(x1)}" y2="${n(yb + tr)}"/><line x1="${n(x2)}" y1="${n(ext)}" x2="${n(x2)}" y2="${n(yb + tr)}"/>`
        + `<line x1="${n(x1)}" y1="${n(yb)}" x2="${n(x2)}" y2="${n(yb)}"/>`
        + `<line x1="${n(x1 - tr)}" y1="${n(yb + tr)}" x2="${n(x1 + tr)}" y2="${n(yb - tr)}"/><line x1="${n(x2 - tr)}" y1="${n(yb + tr)}" x2="${n(x2 + tr)}" y2="${n(yb - tr)}"/>`
        + `<text x="${n((x1 + x2) / 2)}" y="${n(yb - fonte * 0.3)}" font-size="${n(fonte)}" text-anchor="middle">${txt}</text></g>`;
    }
    const xb = k.nivel < 0 ? X(0) - passo * -k.nivel : X(v.largura) + passo * k.nivel;
    const ext = k.nivel < 0 ? X(0) : X(v.largura);
    const y1 = Y(k.de), y2 = Y(k.ate), ym = (y1 + y2) / 2;
    const dentro = k.nivel < 0 ? xb - tr : xb + tr;
    return `<g class="cota">`
      + `<line x1="${n(ext)}" y1="${n(y1)}" x2="${n(dentro)}" y2="${n(y1)}"/><line x1="${n(ext)}" y1="${n(y2)}" x2="${n(dentro)}" y2="${n(y2)}"/>`
      + `<line x1="${n(xb)}" y1="${n(y1)}" x2="${n(xb)}" y2="${n(y2)}"/>`
      + `<line x1="${n(xb - tr)}" y1="${n(y1 + tr)}" x2="${n(xb + tr)}" y2="${n(y1 - tr)}"/><line x1="${n(xb - tr)}" y1="${n(y2 + tr)}" x2="${n(xb + tr)}" y2="${n(y2 - tr)}"/>`
      + `<text x="${n(xb - fonte * 0.3)}" y="${n(ym)}" font-size="${n(fonte)}" text-anchor="middle" transform="rotate(-90 ${n(xb - fonte * 0.3)} ${n(ym)})">${txt}</text></g>`;
  }

  vista(F, posF);
  vista(L, posL);
  vista(S, posS);
  partes.push(`<text x="${n(posL.x + L.largura)}" y="${n(posL.y - fonte * 0.6)}" font-size="${n(fonte * 0.8)}" text-anchor="end" fill="#555">frente →</text>`);
  partes.push(`<text x="${n(posS.x + S.largura + passo * 0.5)}" y="${n(posS.y + S.altura)}" font-size="${n(fonte * 0.8)}" fill="#555">↓ frente</text>`);

  return `<svg class="croqui" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(larg)} ${n(alt)}" role="img" aria-label="Croqui de ${esc(c.nome)}"`
    + ` font-family="Arial, Helvetica, sans-serif" stroke-width="1">`
    + `<style>.croqui *{vector-effect:non-scaling-stroke}.cota line{stroke:#333;stroke-width:0.6}.cota text{fill:#000;stroke:none}</style>`
    + partes.join("") + `</svg>`;
}
