// Homografia plana por DLT normalizada (Hartley), SPEC-008 R19. Quatro correspondências dão o sistema 8×8 exato.
import { determinante, inverter3x3, multiplicar, resolverSistema, type Mat3 } from "./matriz";

export type Ponto2 = [number, number];

/**
 * Normalização de Hartley: translada o centroide para a origem e escala para que a distância média até a origem
 * seja √2. Devolve a matriz de similaridade `T` (ponto normalizado = T · ponto), ou `null` se todos os pontos coincidem.
 */
function normalizacao(p: readonly Ponto2[]): Mat3 | null {
  const n = p.length;
  const cx = p.reduce((s, q) => s + q[0], 0) / n;
  const cy = p.reduce((s, q) => s + q[1], 0) / n;
  const media = p.reduce((s, q) => s + Math.hypot(q[0] - cx, q[1] - cy), 0) / n;
  if (!(media > 0) || !Number.isFinite(media)) return null;
  const e = Math.SQRT2 / media;
  return [[e, 0, -e * cx], [0, e, -e * cy], [0, 0, 1]];
}

/** Aplica uma similaridade (última linha 0, 0, 1) a um ponto. */
const similar = (t: Mat3, [x, y]: Ponto2): Ponto2 => [t[0][0] * x + t[0][2], t[1][1] * y + t[1][2]];

/** Aplica a matriz a um ponto 2D em coordenadas homogêneas. */
const aplicarH = (m: Mat3, [x, y]: Ponto2): [number, number, number] => [
  m[0][0] * x + m[0][1] * y + m[0][2],
  m[1][0] * x + m[1][1] * y + m[1][2],
  m[2][0] * x + m[2][1] * y + m[2][2],
];

/**
 * Homografia `H` (3×3, linha a linha) que leva os 4 pontos do chão `[x, z]` (mm) para os 4 pontos da imagem `[u, v]`
 * (px): `[u, v, 1] ∝ H · [x, z, 1]`. DLT normalizada: normaliza os dois conjuntos (Hartley), resolve o sistema 8×8 com
 * `h33 = 1` por eliminação gaussiana com pivotamento parcial e desfaz a normalização. O resultado sai com `H[2][2] = 1`
 * sempre que isso for possível. Devolve `null` se a configuração é degenerada (três pontos alinhados, pontos repetidos): o sistema é singular ou `H` não tem inversa.
 */
export function homografia(chao: readonly Ponto2[], imagem: readonly Ponto2[]): Mat3 | null {
  if (chao.length !== 4 || imagem.length !== 4) return null;
  const tg = normalizacao(chao);
  const ti = normalizacao(imagem);
  if (tg === null || ti === null) return null;
  const a: number[][] = [];
  const b: number[] = [];
  for (let k = 0; k < 4; k++) {
    const [x, y] = similar(tg, chao[k]!);
    const [u, v] = similar(ti, imagem[k]!);
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = resolverSistema(a, b);
  if (h === null) return null;
  const hn: Mat3 = [[h[0]!, h[1]!, h[2]!], [h[3]!, h[4]!, h[5]!], [h[6]!, h[7]!, 1]];
  // Com os dois conjuntos normalizados, `hn` tem entradas de ordem 1: posto 2 (três pontos alinhados na imagem) aparece
  // como determinante desprezível diante da norma ao cubo.
  const frobenius = Math.sqrt(hn.reduce((s, l) => s + l[0] ** 2 + l[1] ** 2 + l[2] ** 2, 0));
  if (!(Math.abs(determinante(hn)) > 1e-9 * frobenius ** 3)) return null;
  const tiInv = inverter3x3(ti);
  if (tiInv === null) return null;
  const H = multiplicar(multiplicar(tiInv, hn), tg);
  const h33 = H[2][2];
  if (Math.abs(h33) < 1e-300 || !Number.isFinite(h33)) return H;
  return H.map((l) => l.map((v) => v / h33)) as Mat3;
}

/** Aplica `H` a um ponto. `null` se o ponto vai para o infinito (denominador nulo). */
export function aplicarHomografia(H: Mat3, p: Ponto2): Ponto2 | null {
  const [u, v, w] = aplicarH(H, p);
  if (!(Math.abs(w) > 1e-300)) return null;
  return [u / w, v / w];
}
