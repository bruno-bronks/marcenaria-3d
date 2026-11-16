import type { Face, Modulo, Operacao, Peca } from "../tipos";
import type { Geometria } from "./geometria";

/**
 * Furação de montagem da caixa (SPEC-001 v1.3): Sistema 32 (R15) e minifix Häfele 15 (R26), nas coordenadas
 * da própria peça (R27: x ao longo de L a partir de L1; y ao longo de W a partir de C1, a borda frontal).
 */
export const S32 = { passo: 32, borda: 37, margem: 64, d: 5, prof: 12 } as const;
export const MINIFIX = { bordaProfundidade: 37, distanciaTambor: 24, dTambor: 15, dTopo: 8, profTopo: 34, dPino: 5, profPino: 11, alturaMinDivisoria: 100 } as const;
const profTambor = (t: number) => (t >= 18 ? 13.5 : 12.5);

const furo = (x: number, y: number, d: number, prof: number, face: Face): Operacao => ({ k: "furo", x, y, d, prof, face, auto: true });

/** Adiciona as operações de montagem às peças (devolve peças novas; não muta). */
export function furacaoDeMontagem(m: Modulo, g: Geometria, pecas: readonly Peca[]): Peca[] {
  if (!m.s32 && !m.minifix) return [...pecas];
  const extra = new Map<string, Operacao[]>();
  const add = (key: string, ...ops: Operacao[]) => extra.set(key, [...(extra.get(key) ?? []), ...ops]);
  const por = new Map(pecas.map((p) => [p.key, p]));
  const divisorias = pecas.filter((p) => p.key.startsWith("div-"));

  if (m.s32 && g.nS > 0 && g.temInterior) {
    const Y0 = Math.max(S32.margem, g.yb + S32.passo), Y1 = Math.min(g.h - S32.margem, g.yt - S32.passo);
    const fileiras = (p: Peca, faces: Face[]) => {
      for (let Y = Y0; Y <= Y1; Y += S32.passo)
        for (const y of [S32.borda, p.W - S32.borda]) for (const f of faces) add(p.key, furo(Y - p.y0, y, S32.d, S32.prof, f));
    };
    const le = por.get("lat-e"), ld = por.get("lat-d");
    if (le) fileiras(le, ["A"]);
    if (ld) fileiras(ld, ["B"]);
    for (const dv of divisorias) fileiras(dv, ["A", "B"]);
  }

  if (m.minifix) {
    const t = g.t, b = MINIFIX.bordaProfundidade;
    /**
     * Junta: E encosta pela ponta (`ponta` L1 em x = 0 ou L2 em x = L) na face `faceF` de F.
     * `yE` = posições na profundidade em E; `xF`/`yF` = posição do pino em F.
     */
    const junta = (E: Peca, ponta: "L1" | "L2", faceE: Face, yE: readonly number[], F: Peca, faceF: Face, xF: number, yF: readonly number[]) => {
      const xTambor = ponta === "L1" ? MINIFIX.distanciaTambor : E.L - MINIFIX.distanciaTambor;
      yE.forEach((y, i) => {
        add(E.key, furo(xTambor, y, MINIFIX.dTambor, profTambor(t), faceE), furo(ponta === "L1" ? 0 : E.L, y, MINIFIX.dTopo, MINIFIX.profTopo, ponta));
        add(F.key, furo(xF, yF[i]!, MINIFIX.dPino, MINIFIX.profPino, faceF));
      });
    };
    const le = por.get("lat-e"), ld = por.get("lat-d");
    const ys = (p: Peca) => [b, p.W - b];
    // Peças horizontais entre as laterais: base (tambor em cima), topo (embaixo), travessa (do lado da zona interna).
    const horizontais: [Peca | undefined, Face][] = [
      [por.get("base"), "A"], [por.get("topo"), "B"], [por.get("trav"), g.dzTop ? "B" : "A"],
    ];
    for (const [H, faceH] of horizontais) {
      if (!H || !le || !ld) continue;
      const xLat = H.y0 + t / 2;
      junta(H, "L1", faceH, ys(H), le, "A", xLat, ys(H));
      junta(H, "L2", faceH, ys(H), ld, "B", xLat, ys(H));
    }
    // Divisórias: encostam pela ponta de baixo e de cima nas peças horizontais da zona interna.
    const abaixo = g.yb === t ? por.get("base") : por.get("trav"), acima = g.yt === g.h - t ? por.get("topo") : por.get("trav");
    for (const dv of divisorias) {
      if (dv.L < MINIFIX.alturaMinDivisoria || !abaixo || !acima) continue;
      const recuo = abaixo.W - dv.W;                      // a divisória fica recuada da frente (R11: d − 6 − 20)
      const yF = ys(dv).map((y) => y + recuo);
      const xF = dv.x0 + t / 2 - abaixo.x0;
      junta(dv, "L1", "A", ys(dv), abaixo, "A", xF, yF);
      junta(dv, "L2", "A", ys(dv), acima, "B", dv.x0 + t / 2 - acima.x0, ys(dv).map((y) => y + acima.W - dv.W));
    }
  }

  return pecas.map((p) => {
    const novas = extra.get(p.key);
    return novas ? { ...p, ops: [...novas, ...p.ops] } : p;
  });
}
