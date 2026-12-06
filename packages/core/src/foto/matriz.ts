// Álgebra linear mínima para a calibração da foto (SPEC-008 R19, Z46): matrizes 3×3 e um solver denso.
// Puro e determinístico: só aritmética de ponto flutuante, sem relógio, sem acaso, sem dependências.
import type { Vec3 } from "../ar/layout";

/** Matriz 3×3, linha a linha: `m[linha][coluna]`. */
export type Mat3 = [[number, number, number], [number, number, number], [number, number, number]];

export const produtoEscalar = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norma = (a: Vec3): number => Math.sqrt(produtoEscalar(a, a));
export const produtoVetorial = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Coluna `j` da matriz. */
export const coluna = (m: Mat3, j: 0 | 1 | 2): Vec3 => [m[0][j], m[1][j], m[2][j]];
/** Matriz cujas colunas são os três vetores. */
export const dasColunas = (c0: Vec3, c1: Vec3, c2: Vec3): Mat3 => [
  [c0[0], c1[0], c2[0]],
  [c0[1], c1[1], c2[1]],
  [c0[2], c1[2], c2[2]],
];

export const transpor = (m: Mat3): Mat3 => dasColunas(m[0], m[1], m[2]);

export const multiplicar = (a: Mat3, b: Mat3): Mat3 => {
  const c: Mat3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i]![j] = a[i]![0]! * b[0]![j]! + a[i]![1]! * b[1]![j]! + a[i]![2]! * b[2]![j]!;
  return c;
};

export const aplicarMatriz = (m: Mat3, v: Vec3): Vec3 => [produtoEscalar(m[0], v), produtoEscalar(m[1], v), produtoEscalar(m[2], v)];

export const determinante = (m: Mat3): number => produtoEscalar(m[0], produtoVetorial(m[1], m[2]));

/** Maior diferença absoluta entre os elementos de duas matrizes. */
export const maiorDiferenca = (a: Mat3, b: Mat3): number => {
  let d = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) d = Math.max(d, Math.abs(a[i]![j]! - b[i]![j]!));
  return d;
};

const equilibrarLinhas = (m: Mat3): Mat3 => m.map((l) => {
  const n = norma(l);
  return [l[0] / n, l[1] / n, l[2] / n];
}) as Mat3;

/**
 * Inversa 3×3 pela adjunta. Devolve `null` quando a matriz é singular. O critério é independente da escala das linhas
 * e das colunas (uma homografia mistura pixels, mm e termos de perspectiva de ordens de grandeza muito diferentes):
 * divide-se cada linha e depois cada coluna pela sua norma, e o determinante da matriz equilibrada (no máximo 1, pelo
 * limite de Hadamard) precisa passar de 1e-12 em módulo.
 */
export function inverter3x3(m: Mat3): Mat3 | null {
  const [l0, l1, l2] = m;
  const c0 = produtoVetorial(l1, l2);
  const c1 = produtoVetorial(l2, l0);
  const c2 = produtoVetorial(l0, l1);
  const det = produtoEscalar(l0, c0);
  const linhas = norma(l0) * norma(l1) * norma(l2);
  if (!(linhas > 0)) return null;
  const eq = equilibrarLinhas(m);
  const colunasEq = norma(coluna(eq, 0)) * norma(coluna(eq, 1)) * norma(coluna(eq, 2));
  if (!(Math.abs(det) / linhas / colunasEq > 1e-12)) return null;
  // As colunas da inversa são as colunas da adjunta (c0, c1, c2 são as linhas da transposta da cofatora).
  return [
    [c0[0] / det, c1[0] / det, c2[0] / det],
    [c0[1] / det, c1[1] / det, c2[1] / det],
    [c0[2] / det, c1[2] / det, c2[2] / det],
  ];
}

/**
 * Resolve `A·x = b` por eliminação gaussiana com pivotamento parcial. `a` é n×n (copiada, não é alterada).
 * Devolve `null` se algum pivô tiver módulo menor que 1e-12 (sistema singular ou quase).
 */
export function resolverSistema(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((linha, i) => [...linha, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(m[i]![c]!) > Math.abs(m[p]![c]!)) p = i;
    if (!(Math.abs(m[p]![c]!) >= 1e-12)) return null;
    [m[c], m[p]] = [m[p]!, m[c]!];
    for (let i = c + 1; i < n; i++) {
      const k = m[i]![c]! / m[c]![c]!;
      for (let j = c; j <= n; j++) m[i]![j]! -= k * m[c]![j]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = m[i]![n]!;
    for (let j = i + 1; j < n; j++) s -= m[i]![j]! * x[j]!;
    x[i] = s / m[i]![i]!;
  }
  return x;
}

/**
 * Parte rotacional (fator polar) de uma matriz 3×3 não singular: a matriz ortogonal mais próxima de `m` em norma de
 * Frobenius, `Q = M·(MᵀM)^(−1/2)`. Calculada pela iteração de Newton `Q ← (Q + Q⁻ᵀ)/2`, que converge de forma
 * quadrática e preserva o sinal do determinante. Para até 60 passos, parando quando a mudança é menor que 1e-15.
 * Devolve `null` se alguma iterada for singular.
 */
export function fatorPolar(m: Mat3): Mat3 | null {
  let q = m;
  for (let k = 0; k < 60; k++) {
    const inv = inverter3x3(q);
    if (inv === null) return null;
    const it = transpor(inv);
    const proximo: Mat3 = [
      [(q[0][0] + it[0][0]) / 2, (q[0][1] + it[0][1]) / 2, (q[0][2] + it[0][2]) / 2],
      [(q[1][0] + it[1][0]) / 2, (q[1][1] + it[1][1]) / 2, (q[1][2] + it[1][2]) / 2],
      [(q[2][0] + it[2][0]) / 2, (q[2][1] + it[2][1]) / 2, (q[2][2] + it[2][2]) / 2],
    ];
    const d = maiorDiferenca(proximo, q);
    q = proximo;
    if (d < 1e-15) break;
  }
  return q;
}
