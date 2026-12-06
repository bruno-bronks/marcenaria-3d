// Câmeras sintéticas para os testes do móvel na foto (SPEC-008 R19, Z46). Convenções de `src/foto/camera.ts`:
// mundo destro com Y para cima (mm); câmera x para a direita, y para baixo, z para a frente; imagem com v para baixo.
import { cameraParaThree, type CameraFoto, type Mat3 } from "../src/index";

export type Tamanho = { largura: number; altura: number };

export interface ParametrosCamera {
  img: Tamanho;
  campoGraus: number;
  alturaMm: number;
  /** Inclinação do eixo óptico abaixo do horizonte, em graus (90 = olhando reto para baixo). */
  inclinacaoGraus: number;
  /** Rumo horizontal do eixo óptico, em graus (0 = olhando para +Z). */
  guinadaGraus: number;
  /** Ponto do chão `[X, Z]` onde o eixo óptico toca o chão. */
  alvo: [number, number];
}

const rad = (g: number) => (g * Math.PI) / 180;

/** Câmera olhando para `alvo` com a inclinação e a guinada dadas. */
export function cameraSintetica(p: ParametrosCamera): CameraFoto {
  const inc = rad(p.inclinacaoGraus);
  const gui = rad(p.guinadaGraus);
  const frente: [number, number, number] = [Math.sin(gui) * Math.cos(inc), -Math.sin(inc), Math.cos(gui) * Math.cos(inc)];
  // direita = frente × cima, normalizada (câmera sem rolagem). Com a frente em +Z, a direita da câmera é −X.
  const nd = Math.hypot(frente[2], frente[0]);
  const direita: [number, number, number] = [-frente[2] / nd, 0, frente[0] / nd];
  // baixo = frente × direita
  const baixo: [number, number, number] = [
    frente[1] * direita[2] - frente[2] * direita[1],
    frente[2] * direita[0] - frente[0] * direita[2],
    frente[0] * direita[1] - frente[1] * direita[0],
  ];
  const R: Mat3 = [direita, baixo, frente];
  // Centro: alvo − (altura / tan(inc)) na direção horizontal da guinada, à altura dada.
  const recuo = p.alturaMm / Math.tan(inc);
  const C: [number, number, number] = [p.alvo[0] - recuo * Math.sin(gui), p.alturaMm, p.alvo[1] - recuo * Math.cos(gui)];
  const t: [number, number, number] = [
    -(R[0][0] * C[0] + R[0][1] * C[1] + R[0][2] * C[2]),
    -(R[1][0] * C[0] + R[1][1] * C[1] + R[1][2] * C[2]),
    -(R[2][0] * C[0] + R[2][1] * C[1] + R[2][2] * C[2]),
  ];
  const f = p.img.largura / 2 / Math.tan(rad(p.campoGraus) / 2);
  return { f, R, t, centro: [p.img.largura / 2, p.img.altura / 2] };
}

export const dentroDaImagem = ([u, v]: [number, number], img: Tamanho, margem = 0) =>
  u >= margem && u <= img.largura - margem && v >= margem && v <= img.altura - margem;

/** X da posição da câmera no mundo, em mm. */
export const centroX = (c: CameraFoto) => -(c.R[0][0] * c.t[0] + c.R[1][0] * c.t[1] + c.R[2][0] * c.t[2]);
/** Z da posição da câmera no mundo, em mm. */
export const centroZ = (c: CameraFoto) => -(c.R[0][2] * c.t[0] + c.R[1][2] * c.t[1] + c.R[2][2] * c.t[2]);

/** Projeção do three.js feita à mão: inverte `matrixWorld`, aplica a perspectiva e passa de NDC para pixels. */
export function projetarComoThree(cam: CameraFoto, img: Tamanho, p: [number, number, number]): [number, number] {
  const k = cameraParaThree(cam, img);
  const m = k.matrizMundoColunas;
  // Mundo em metros → câmera do three: matrixWorld é rígida, a inversa é a transposta da parte rotacional.
  const d = [p[0] / 1000 - m[12]!, p[1] / 1000 - m[13]!, p[2] / 1000 - m[14]!];
  const xc = m[0]! * d[0]! + m[1]! * d[1]! + m[2]! * d[2]!;
  const yc = m[4]! * d[0]! + m[5]! * d[1]! + m[6]! * d[2]!;
  const zc = m[8]! * d[0]! + m[9]! * d[1]! + m[10]! * d[2]!;
  const tanMeio = Math.tan((k.fovVerticalGraus * Math.PI) / 360);
  const ndcX = xc / -zc / (tanMeio * k.aspecto);
  const ndcY = yc / -zc / tanMeio;
  return [((ndcX + 1) / 2) * img.largura, ((1 - ndcY) / 2) * img.altura];
}
