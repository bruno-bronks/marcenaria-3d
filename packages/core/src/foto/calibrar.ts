// Calibração da câmera por um retângulo marcado no chão (SPEC-008 R18–R20, ADR-0030, Z46).
//
// Entrada: os 4 cantos do retângulo na foto, em ordem `p1 → p2 → p3 → p4`, e as medidas `a` (p1→p2) e `b` (p2→p3), em mm.
// Chão: origem em p1, X de p1 para p2 (comprimento a), Z de p1 para p4 (comprimento b), Y para cima.
//
// Passos: (1) homografia H do chão para a imagem (DLT normalizada); (2) distância focal `f` pelas duas restrições da
// homografia com o centro óptico no centro da imagem; (3) R e t por `r_i = λ·K⁻¹·h_i`, com R ortonormalizada pelo fator
// polar; (4) sinais escolhidos para a câmera ficar acima do chão, o mundo ser destro e os pontos ficarem à frente.
import type { Vec3 } from "../ar/layout";
import { campoHorizontalGraus, centroDaCamera, projetar, type CameraFoto } from "./camera";
import { homografia, type Ponto2 } from "./homografia";
import { coluna, dasColunas, fatorPolar, norma, produtoEscalar, produtoVetorial, type Mat3 } from "./matriz";

export interface ImagemFoto { largura: number; altura: number }
export interface MedidasFoto { a: number; b: number }

export const MEDIDA_FOTO_MIN_MM = 200;
export const MEDIDA_FOTO_MAX_MM = 20000;
/** Distância mínima, em px, entre dois cantos e de um canto à reta de outros dois (R20). */
export const FOTO_DISTANCIA_MIN_PX = 4;
export const CAMPO_HORIZONTAL_MIN_GRAUS = 20;
export const CAMPO_HORIZONTAL_MAX_GRAUS = 120;
/** Erro de reprojeção acima de 1% da diagonal da imagem avisa que a marcação parece imprecisa (R20). */
export const ERRO_IMPRECISO_FRACAO = 0.01;

export type CodigoErroFoto = "FOTO_PONTOS_INVALIDOS" | "FOTO_MEDIDAS_INVALIDAS" | "FOTO_CALIBRACAO_DEGENERADA";

export interface CalibracaoFoto {
  ok: true;
  /** Câmera estimada. O mundo é destro, com Y para cima; ver `camera.ts`. */
  camera: CameraFoto;
  campoHorizontalGraus: number;
  /** Altura da câmera acima do chão, em mm. */
  alturaMm: number;
  /** Maior erro de reprojeção dos 4 cantos com a câmera estimada, em px. */
  erroPx: number;
  /** `erroPx` acima de 1% da diagonal: a tela avisa "A marcação parece imprecisa…". */
  imprecisa: boolean;
  /** Homografia chão → imagem em pixels, `[u, v, 1] ∝ H · [X, Zmarcado, 1]` (Zmarcado vai de p1 a p4, sempre positivo). */
  homografia: Mat3;
  /**
   * +1 se o eixo Z do mundo segue p1→p4; −1 se aponta no sentido contrário. O mundo é sempre destro (a câmera é uma
   * rotação própria), então marcar os cantos no sentido anti-horário da foto espelha Z: o retângulo fica em Z ≤ 0.
   * Marcando no sentido horário na foto (o caso comum), vale +1.
   */
  sentidoZ: 1 | -1;
  /** Os 4 cantos `[X, Z]` do retângulo no mundo, na ordem p1, p2, p3, p4 (já com `sentidoZ`). Centro: média deles. */
  retanguloChao: [Ponto2, Ponto2, Ponto2, Ponto2];
}
export type ResultadoCalibracaoFoto = CalibracaoFoto | { ok: false; erro: CodigoErroFoto; mensagem: string };

const MENSAGENS: Record<CodigoErroFoto, string> = {
  FOTO_PONTOS_INVALIDOS:
    "Os quatro cantos não formam um retângulo visível. Marque os cantos em ordem, dentro da foto, sem repetir nem alinhar três deles.",
  FOTO_MEDIDAS_INVALIDAS: `A largura e a profundidade devem ficar entre ${MEDIDA_FOTO_MIN_MM} mm e ${MEDIDA_FOTO_MAX_MM} mm. Confira as medidas.`,
  FOTO_CALIBRACAO_DEGENERADA:
    "Não foi possível estimar a câmera. Fotografe o chão mais de lado (não de cima para baixo) e confira as medidas e os cantos.",
};
const falha = (erro: CodigoErroFoto): ResultadoCalibracaoFoto => ({ ok: false, erro, mensagem: MENSAGENS[erro] });

const cruz = (o: Ponto2, p: Ponto2, q: Ponto2): number => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
const dist = (p: Ponto2, q: Ponto2): number => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** R20: dentro da imagem, sem repetidos (< 4 px), sem três alinhados (distância à reta < 4 px) e convexo (ordem sem cruzar). */
function pontosValidos(img: ImagemFoto, p: readonly Ponto2[]): boolean {
  if (p.length !== 4) return false;
  for (const [u, v] of p) {
    if (!(Number.isFinite(u) && Number.isFinite(v) && u >= 0 && u <= img.largura && v >= 0 && v <= img.altura)) return false;
  }
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) if (dist(p[i]!, p[j]!) < FOTO_DISTANCIA_MIN_PX) return false;
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      for (let k = j + 1; k < 4; k++) {
        const [a, b, c] = [p[i]!, p[j]!, p[k]!];
        const maior = Math.max(dist(a, b), dist(b, c), dist(a, c));
        if (Math.abs(cruz(a, b, c)) / maior < FOTO_DISTANCIA_MIN_PX) return false;
      }
    }
  }
  // Convexo e em ordem: as quatro voltas consecutivas giram para o mesmo lado.
  const giros = [0, 1, 2, 3].map((i) => cruz(p[i]!, p[(i + 1) % 4]!, p[(i + 2) % 4]!));
  return giros.every((g) => g > 0) || giros.every((g) => g < 0);
}

const medidaValida = (m: number): boolean => Number.isFinite(m) && m >= MEDIDA_FOTO_MIN_MM && m <= MEDIDA_FOTO_MAX_MM;

/**
 * Distância focal por mínimos quadrados em `w = 1/f²`, em coordenadas centradas e normalizadas. Com `ω = diag(w, w, 1)`,
 * as colunas `h1`, `h2` de `H` obedecem a `h1ᵀωh2 = 0` e `h1ᵀωh1 = h2ᵀωh2`, ou seja, `w·A + B = 0` e `w·C + D = 0`.
 * As duas são combinadas com os pesos `2A + 2B` e `C + D` (a forma que não muda quando os eixos do chão giram na foto):
 * `w = −(4AB + CD) / (4A² + C²)`. Se `4A² + C²` é desprezível, o chão está quase de frente para a câmera e nenhuma das
 * duas equações determina `f`: devolve `null`.
 */
function estimarW(h1: Vec3, h2: Vec3): number | null {
  const A = h1[0] * h2[0] + h1[1] * h2[1];
  const B = h1[2] * h2[2];
  const C = h1[0] ** 2 + h1[1] ** 2 - h2[0] ** 2 - h2[1] ** 2;
  const D = h1[2] ** 2 - h2[2] ** 2;
  const S = h1[0] ** 2 + h1[1] ** 2 + h2[0] ** 2 + h2[1] ** 2;
  const den = 4 * A * A + C * C;
  if (!(den > 1e-6 * S * S)) return null;
  return -(4 * A * B + C * D) / den;
}

export function calibrarFoto(img: ImagemFoto, pontos: readonly Ponto2[], medidas: MedidasFoto): ResultadoCalibracaoFoto {
  if (!pontosValidos(img, pontos)) return falha("FOTO_PONTOS_INVALIDOS");
  if (!medidaValida(medidas.a) || !medidaValida(medidas.b)) return falha("FOTO_MEDIDAS_INVALIDAS");

  const { a, b } = medidas;
  const chao: Ponto2[] = [[0, 0], [a, 0], [a, b], [0, b]];
  const cx = img.largura / 2;
  const cy = img.altura / 2;
  const H = homografia(chao, pontos);
  // Coordenadas centradas e divididas por `s`: a focal fica perto de 1 e as contas, bem condicionadas.
  const s = Math.max(img.largura, img.altura);
  const centradas = pontos.map(([u, v]): Ponto2 => [(u - cx) / s, (v - cy) / s]);
  const Hc = homografia(chao, centradas);
  if (H === null || Hc === null) return falha("FOTO_CALIBRACAO_DEGENERADA");

  const h1 = coluna(Hc, 0);
  const h2 = coluna(Hc, 1);
  const h3 = coluna(Hc, 2);
  const w = estimarW(h1, h2);
  if (w === null || !(w > 0) || !Number.isFinite(w)) return falha("FOTO_CALIBRACAO_DEGENERADA");
  const fn = 1 / Math.sqrt(w); // focal em unidades de `s`
  const f = fn * s;

  // r_i = λ·K⁻¹·h_i com K = diag(fn, fn, 1); λ = média das normas inversas; sinal de λ: pontos à frente da câmera.
  const kInv = (h: Vec3): Vec3 => [h[0] / fn, h[1] / fn, h[2]];
  const g1 = kInv(h1);
  const g2 = kInv(h2);
  const g3 = kInv(h3);
  const lambdaAbs = (1 / norma(g1) + 1 / norma(g2)) / 2;
  const w3 = chao.map(([x, z]) => Hc[2][0] * x + Hc[2][1] * z + Hc[2][2]); // profundidade / λ de cada canto
  const soma = w3.reduce((acc, v) => acc + v, 0);
  if (!(w3.every((v) => v * soma > 0)) || !Number.isFinite(lambdaAbs)) return falha("FOTO_CALIBRACAO_DEGENERADA");
  const lambda = soma > 0 ? lambdaAbs : -lambdaAbs;
  const rX0 = [g1[0] * lambda, g1[1] * lambda, g1[2] * lambda] as Vec3;
  const rZ0 = [g2[0] * lambda, g2[1] * lambda, g2[2] * lambda] as Vec3;
  const t: Vec3 = [g3[0] * lambda, g3[1] * lambda, g3[2] * lambda];

  // Ortonormalização: fator polar de [rX, rZ, rX × rZ] (rotação própria mais próxima, por Newton).
  const Q = fatorPolar(dasColunas(rX0, rZ0, produtoVetorial(rX0, rZ0)));
  if (Q === null) return falha("FOTO_CALIBRACAO_DEGENERADA");
  const rX = coluna(Q, 0);
  const rZm = coluna(Q, 1);
  const n0 = coluna(Q, 2); // rX × rZm
  // O "para cima" aponta da superfície para a câmera: n · t < 0. Com n = n0 o sistema (X, n, Zm) fica canhoto,
  // e então Z do mundo é −Zm (marcação anti-horária). Com n = −n0 o sistema (X, −n0, Zm) já é destro.
  const sentidoZ: 1 | -1 = produtoEscalar(n0, t) > 0 ? 1 : -1;
  const rY: Vec3 = sentidoZ === 1 ? [-n0[0], -n0[1], -n0[2]] : n0;
  const rZ: Vec3 = sentidoZ === 1 ? rZm : [-rZm[0], -rZm[1], -rZm[2]];
  // R mundo → câmera: as colunas são os eixos X, Y e Z do mundo escritos na câmera (det = +1).
  const R = dasColunas(rX, rY, rZ);

  const camera: CameraFoto = { f, R, t, centro: [cx, cy] };
  const alturaMm = centroDaCamera(camera)[1];
  const campo = campoHorizontalGraus(f, img.largura);
  if (!(Number.isFinite(f) && campo >= CAMPO_HORIZONTAL_MIN_GRAUS && campo <= CAMPO_HORIZONTAL_MAX_GRAUS && alturaMm > 0)) {
    return falha("FOTO_CALIBRACAO_DEGENERADA");
  }
  const retanguloChao = chao.map(([x, z]): Ponto2 => [x, z === 0 ? 0 : z * sentidoZ]) as CalibracaoFoto["retanguloChao"];
  let erroPx = 0;
  retanguloChao.forEach(([x, z], i) => {
    const [u, v] = projetar(camera, [x, 0, z]);
    erroPx = Math.max(erroPx, Math.hypot(u - pontos[i]![0], v - pontos[i]![1]));
  });
  const diagonal = Math.hypot(img.largura, img.altura);
  return {
    ok: true, camera, campoHorizontalGraus: campo, alturaMm, erroPx, imprecisa: erroPx > ERRO_IMPRECISO_FRACAO * diagonal,
    homografia: H, sentidoZ, retanguloChao,
  };
}
