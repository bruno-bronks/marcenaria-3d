import type { Edges, Modulo, Operacao, Papel, Peca } from "../tipos";
import { canecos } from "./furacao";
import { geometria, type Geometria } from "./geometria";
import { furacaoDeMontagem } from "./montagem";

type Caixa = readonly [number, number, number, number, number, number]; // x0 y0 z0 sx sy sz
type Extra = Partial<Pick<Peca, "grain" | "door" | "handle" | "shelf" | "drawer" | "slide">> & { ops?: Operacao[] };

/** Cria a peça aplicando o override do usuário (SPEC-001 R12). Não muta `extra`. */
function peca(m: Modulo, key: string, nome: string, role: Papel, b: Caixa, L: number, W: number, th: number, edges: Edges, extra: Extra = {}): Peca {
  const o = (m.ov || {})[key] || {};
  const matDefault = role === "frente" ? m.matF : role === "fundo" ? m.matB : m.mat;
  const { ops: autoOps = [], ...resto } = extra;
  return {
    key, nome, role, mod: m.id, x0: b[0], y0: b[1], z0: b[2], sx: b[3], sy: b[4], sz: b[5],
    L: Math.round(L), W: Math.round(W), t: th, edges: o.edges || edges, mat: o.mat || matDefault,
    ops: [...autoOps, ...(o.ops || [])], grain: true, ...resto,
  };
}

/** Gerador parcial (Composite + Template Method): cada parte do móvel é um gerador. */
interface GeradorParcial { (m: Modulo, g: Geometria): Peca[] }

const caixa: GeradorParcial = (m, { t, w, h, bt, zb, cd, iw }) => [
  peca(m, "fundo", "Fundo", "fundo", [0, 0, 0, w, h, bt], h, w, bt, [0, 0, 0, 0], { grain: false }),
  peca(m, "lat-e", "Lateral esquerda", "corpo", [0, 0, zb, t, h, cd], h, cd, t, [1, 0, 0, 0]),
  peca(m, "lat-d", "Lateral direita", "corpo", [w - t, 0, zb, t, h, cd], h, cd, t, [1, 0, 0, 0]),
  peca(m, "base", "Base", "corpo", [t, 0, zb, iw, t, cd], iw, cd, t, [1, 0, 0, 0]),
  peca(m, "topo", "Topo", "corpo", [t, h - t, zb, iw, t, cd], iw, cd, t, [1, 0, 0, 0]),
];

const gavetas: GeradorParcial = (m, g) => {
  const { t, w, d, bt, gap, nD, drawerY0, fh, bw, bh, bd, bx, bz } = g;
  const P: Peca[] = [];
  for (let i = 0; i < nD; i++) {
    const y = drawerY0 + i * fh, by = y + 30;
    const dr = { drawer: i, slide: bd };
    P.push(
      peca(m, `fg-${i}`, `Frente de gaveta ${i + 1}`, "frente", [gap / 2, y + gap / 2, d, w - gap, fh - gap, t], w - gap, fh - gap, t, [1, 1, 1, 1], { handle: true, ...dr }),
      peca(m, `gle-${i}`, `Lateral gaveta ${i + 1} esq.`, "gaveta", [bx, by, bz, t, bh, bd], bd, bh, t, [1, 0, 0, 0], { ...dr }),
      peca(m, `gld-${i}`, `Lateral gaveta ${i + 1} dir.`, "gaveta", [bx + bw - t, by, bz, t, bh, bd], bd, bh, t, [1, 0, 0, 0], { ...dr }),
      peca(m, `gcf-${i}`, `Contrafrente gaveta ${i + 1}`, "gaveta", [bx + t, by, d - t, bw - 2 * t, bh, t], bw - 2 * t, bh, t, [1, 0, 0, 0], { ...dr }),
      peca(m, `gtr-${i}`, `Traseira gaveta ${i + 1}`, "gaveta", [bx + t, by, bz, bw - 2 * t, bh, t], bw - 2 * t, bh, t, [1, 0, 0, 0], { ...dr }),
      peca(m, `gfu-${i}`, `Fundo gaveta ${i + 1}`, "fundo", [bx, by - bt, bz, bw, bt, bd], bd, bw, bt, [0, 0, 0, 0], { grain: false, ...dr }),
    );
  }
  return P;
};

const portas: GeradorParcial = (m, { t, w, d, gap, nP, doorExt, doorY0 }) => {
  const P: Peca[] = [];
  const dw = w / nP;
  for (let i = 0; i < nP; i++) {
    const left = nP === 1 ? true : i < nP / 2;
    const L = doorExt - gap, W = dw - gap;
    P.push(peca(m, `pt-${i}`, `Porta ${i + 1}`, "frente", [i * dw + gap / 2, doorY0 + gap / 2, d, W, L, t], L, W, t, [1, 1, 1, 1],
      { door: { left }, handle: true, ops: canecos(L, W, left) }));
  }
  return P;
};

const travessa: GeradorParcial = (m, { t, zb, cd, iw, temTravessa, ty }) =>
  temTravessa ? [peca(m, "trav", "Travessa divisória", "corpo", [t, ty, zb, iw, t, cd], iw, cd, t, [1, 0, 0, 0])] : [];

const interior: GeradorParcial = (m, { t, zb, cd, yb, yt, temInterior, nDiv, bayW, nS }) => {
  if (!temInterior) return [];
  const P: Peca[] = [];
  for (let k = 0; k < nDiv; k++) {
    const x = t + bayW * (k + 1) + t * k;
    P.push(peca(m, `div-${k}`, `Divisória ${k + 1}`, "corpo", [x, yb, zb, t, yt - yb, cd - 20], yt - yb, cd - 20, t, [1, 0, 0, 0]));
  }
  for (let s = 0; s < nS; s++) {
    const y = yb + ((yt - yb) * (s + 1)) / (nS + 1) - t / 2;
    for (let k = 0; k <= nDiv; k++) {
      const x = t + k * (bayW + t);
      P.push(peca(m, `pr-${s}-${k}`, `Prateleira ${s + 1}${nDiv ? "." + (k + 1) : ""}`, "corpo", [x, y, zb, bayW, t, cd - 20], bayW, cd - 20, t, [1, 0, 0, 0], { shelf: true }));
    }
  }
  return P;
};

/** Ordem importa: define os códigos P1…Pn (SPEC-001 R16) e é a mesma do protótipo. */
const GERADORES_CAIXA: readonly GeradorParcial[] = [caixa, gavetas, (m, g) => (g.nP > 0 ? portas(m, g) : []), travessa, interior];

/**
 * Gera a lista de peças de um módulo (protótipo: buildParts). SPEC-001 R3–R13.
 * Função pura e determinística (Z1–Z5, RNF-013).
 */
export function gerarPecas(m: Modulo): Peca[] {
  const { t, w, h, d } = m;
  if (m.panel) return [peca(m, "painel", "Painel", "frente", [0, 0, 0, w, h, t], Math.max(w, h), Math.min(w, h), t, [1, 1, 1, 1])];
  if (m.top) {
    return [
      peca(m, "tampo", "Tampo", "frente", [0, h - t, 0, w, t, d], w, d, t, [1, 0, 1, 1]),
      peca(m, "engr", "Engrosso frontal", "frente", [0, Math.max(0, h - 2 * t), d - 100, w, t, 100], w, 100, t, [1, 0, 1, 1]),
    ];
  }
  const g = geometria(m);
  return furacaoDeMontagem(m, g, GERADORES_CAIXA.flatMap((gerar) => gerar(m, g)));
}

/** Overrides cujas chaves não correspondem a nenhuma peça gerada (aviso PROJETO_OVERRIDE_ORFAO). */
export function overridesOrfaos(m: Modulo, pecas: readonly Peca[] = gerarPecas(m)): string[] {
  const chaves = new Set(pecas.map((p) => p.key));
  return Object.keys(m.ov || {}).filter((k) => !chaves.has(k));
}
