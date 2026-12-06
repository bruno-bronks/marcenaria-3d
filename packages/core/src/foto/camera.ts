// Câmera da foto (SPEC-008 R19, R21, R22, Z46): projeção, toque → chão e conversão para o three.js.
//
// Convenções (valem para todo o módulo `foto`):
//  - Mundo: X e Z no chão (mm), Y para cima (mm), sistema destro. O chão é o plano Y = 0.
//  - Câmera (estilo visão computacional): x para a direita, y para baixo, z para a frente. Ponto na câmera = R · P + t.
//  - Imagem: u para a direita, v para baixo, em pixels, com o centro óptico em `centro`:
//        u = centro[0] + f · x/z,   v = centro[1] + f · y/z.
//  - R leva do mundo para a câmera. Suas COLUNAS são os eixos do mundo escritos na câmera (X, Y, Z); suas LINHAS são
//    os eixos da câmera escritos no mundo (direita, baixo, frente).
//  - A posição da câmera no mundo é C = −Rᵀ·t; a altura acima do chão é C[1].
import type { Vec3 } from "../ar/layout";
import { aplicarMatriz, produtoEscalar, transpor, type Mat3 } from "./matriz";
import type { Ponto2 } from "./homografia";

export interface CameraFoto {
  /** Distância focal em pixels (pixels quadrados). */
  f: number;
  /** Rotação mundo → câmera (3×3, linha a linha). */
  R: Mat3;
  /** Translação mundo → câmera, em mm. */
  t: Vec3;
  /** Centro óptico em pixels `[cx, cy]` (o centro da imagem). */
  centro: Ponto2;
}

/** Posição da câmera no mundo, em mm: `C = −Rᵀ·t`. */
export function centroDaCamera(c: CameraFoto): Vec3 {
  const [x, y, z] = aplicarMatriz(transpor(c.R), c.t);
  return [-x, -y, -z];
}

/** Altura da câmera acima do chão, em mm. */
export const alturaDaCamera = (c: CameraFoto): number => centroDaCamera(c)[1];

/** Profundidade (z da câmera) de um ponto do mundo, em mm. Só é visível na foto se for positiva. */
export const profundidade = (c: CameraFoto, p: Vec3): number => produtoEscalar(c.R[2], p) + c.t[2];

/**
 * Projeta um ponto do mundo `[X, Y, Z]` (mm) na imagem `[u, v]` (px). Pontos atrás da câmera (`profundidade ≤ 0`)
 * não têm imagem útil: quem desenha deve conferir a profundidade.
 */
export function projetar(c: CameraFoto, p: Vec3): Ponto2 {
  const x = produtoEscalar(c.R[0], p) + c.t[0];
  const y = produtoEscalar(c.R[1], p) + c.t[1];
  const z = produtoEscalar(c.R[2], p) + c.t[2];
  return [c.centro[0] + (c.f * x) / z, c.centro[1] + (c.f * y) / z];
}

/**
 * Converte um toque na imagem `[u, v]` no ponto do chão `[X, Z]` (mm) onde o raio da câmera o encontra. `null` se o
 * raio não toca o chão à frente da câmera (apontando para o horizonte ou para cima).
 */
export function toqueParaChao(c: CameraFoto, [u, v]: Ponto2): Ponto2 | null {
  const dCam: Vec3 = [(u - c.centro[0]) / c.f, (v - c.centro[1]) / c.f, 1];
  const dMundo = aplicarMatriz(transpor(c.R), dCam);
  const C = centroDaCamera(c);
  const s = -C[1] / dMundo[1];
  if (!(s > 0 && Number.isFinite(s))) return null;
  return [C[0] + s * dMundo[0], C[2] + s * dMundo[2]];
}

export interface CameraThree {
  /** Campo de visão vertical em graus (`PerspectiveCamera.fov`). */
  fovVerticalGraus: number;
  /** Largura / altura da imagem (`PerspectiveCamera.aspect`). */
  aspecto: number;
  /** Posição da câmera no mundo, em metros: X e Z do chão, Y para cima. */
  posicaoM: Vec3;
  /**
   * `camera.matrixWorld` em metros, 16 números em ordem de colunas (`Matrix4.fromArray`). Já inclui a troca dos eixos
   * da câmera de visão computacional (y para baixo, z para a frente) para os do three.js (y para cima, olhando para −z):
   * as colunas são `[direita, −baixo, −frente]` da câmera, escritas no mundo, e a posição.
   */
  matrizMundoColunas: number[];
}

/**
 * Parâmetros para uma `PerspectiveCamera` do three.js que enxerga a cena como a foto. O mundo do three.js é o mesmo do
 * chão: X e Z do chão, Y para cima, só que em metros (mm / 1000). Com `camera.matrixWorld.fromArray(matriz)`
 * (e `matrixAutoUpdate = false`) e `camera.fov`/`camera.aspect` dados, cada ponto do mundo cai no mesmo pixel de `projetar`
 * (a janela de visão do desenho deve ter o tamanho da imagem, sem deslocamento do centro óptico).
 */
export function cameraParaThree(c: CameraFoto, img: { largura: number; altura: number }): CameraThree {
  const [cx, cy, cz] = centroDaCamera(c);
  const direita = c.R[0];
  const baixo = c.R[1];
  const frente = c.R[2];
  const posicaoM: Vec3 = [cx / 1000, cy / 1000, cz / 1000];
  return {
    fovVerticalGraus: (2 * Math.atan(img.altura / 2 / c.f) * 180) / Math.PI,
    aspecto: img.largura / img.altura,
    posicaoM,
    matrizMundoColunas: [
      direita[0], direita[1], direita[2], 0,
      -baixo[0], -baixo[1], -baixo[2], 0,
      -frente[0], -frente[1], -frente[2], 0,
      posicaoM[0], posicaoM[1], posicaoM[2], 1,
    ],
  };
}

/** Campo de visão horizontal, em graus, de uma câmera com a focal `f` numa imagem de `largura` px. */
export const campoHorizontalGraus = (f: number, largura: number): number => (2 * Math.atan(largura / 2 / f) * 180) / Math.PI;
