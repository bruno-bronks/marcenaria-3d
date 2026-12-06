// SPEC-008 R18–R20 (T-SPEC-008-09): recusas da calibração, robustez a ruído, exemplo numérico e utilitários de matriz.
import { describe, expect, it } from "vitest";
import {
  alturaDaCamera, aplicarHomografia, calibrarFoto, cameraParaThree, centroDaCamera, homografia, inverter3x3, profundidade, projetar,
  toqueParaChao, type Mat3,
} from "../src/index";
import { fatorPolar, resolverSistema } from "../src/foto/matriz";
import { cameraSintetica, dentroDaImagem, projetarComoThree } from "./foto-sintetica";

const IMG = { largura: 2048, altura: 1536 };
type P = [number, number];

/**
 * Exemplo numérico fixo (documentado): câmera a 1500 mm de altura, olhando 45° para baixo, guinada de 20°, campo
 * horizontal de 80° (f = 1220,36 px) numa foto de 2048×1536, e um tapete de 2000 × 1500 mm cujo canto p1 é a origem
 * do chão. Os cantos abaixo são a projeção exata, arredondada a 0,1 px (o que um clique preciso daria).
 */
const CANTOS: [P, P, P, P] = [[1627.7, 1422], [241.2, 935.9], [732.6, 452.3], [1637.9, 636.4]];
const MEDIDAS = { a: 2000, b: 1500 };

function calibrar(img = IMG, pontos: readonly P[] = CANTOS, medidas = MEDIDAS) {
  const r = calibrarFoto(img, pontos, medidas);
  if (!r.ok) throw new Error(`${r.erro}: ${r.mensagem}`);
  return r;
}
const erro = (img: typeof IMG, pontos: readonly P[], medidas = MEDIDAS) => {
  const r = calibrarFoto(img, pontos, medidas);
  return r.ok ? "ok" : r.erro;
};
const det = (m: Mat3) =>
  m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

describe("exemplo numérico fixo", () => {
  it("recupera focal, altura e campo de visão da câmera de origem", () => {
    const r = calibrar();
    expect(r.camera.f).toBeCloseTo(1220.36, 0); // exata: 1220,3557
    expect(Math.abs(r.camera.f / 1220.3557 - 1)).toBeLessThan(0.002);
    expect(r.alturaMm).toBeCloseTo(1500, -1);
    expect(Math.abs(r.alturaMm / 1500 - 1)).toBeLessThan(0.002);
    expect(r.campoHorizontalGraus).toBeCloseTo(80, 1);
    expect(r.camera.centro).toEqual([1024, 768]);
    expect(r.erroPx).toBeLessThan(0.01);
    expect(r.imprecisa).toBe(false);
    expect(r.sentidoZ).toBe(1);
    expect(r.retanguloChao).toEqual([[0, 0], [2000, 0], [2000, 1500], [0, 1500]]);
  });

  it("R é uma rotação própria, a câmera fica acima do chão e os cantos ficam à frente", () => {
    const { camera } = calibrar();
    expect(det(camera.R)).toBeCloseTo(1, 12);
    const [e0, e1, e2] = camera.R;
    for (const l of camera.R) expect(Math.hypot(...l)).toBeCloseTo(1, 12);
    expect(e0[0] * e1[0] + e0[1] * e1[1] + e0[2] * e1[2]).toBeCloseTo(0, 12);
    expect(e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2]).toBeCloseTo(0, 12);
    // Posição da câmera no mundo do exemplo: 1500 mm de altura; o eixo óptico desce 45°.
    expect(centroDaCamera(camera)[1]).toBeCloseTo(alturaDaCamera(camera), 9);
    expect(camera.R[2][1]).toBeCloseTo(-Math.SQRT1_2, 2); // frente.y = −sen 45°
    for (const [x, z] of [[0, 0], [2000, 0], [2000, 1500], [0, 1500]]) expect(profundidade(camera, [x!, 0, z!])).toBeGreaterThan(0);
  });

  it("reprojeta os cantos e converte toque em chão (a escala bate com as medidas)", () => {
    const { camera } = calibrar();
    const chao = CANTOS.map((p) => toqueParaChao(camera, p)!);
    const esperado: P[] = [[0, 0], [2000, 0], [2000, 1500], [0, 1500]];
    chao.forEach((g, i) => {
      expect(Math.hypot(g[0] - esperado[i]![0], g[1] - esperado[i]![1])).toBeLessThan(5);
      const [u, v] = projetar(camera, [esperado[i]![0], 0, esperado[i]![1]]);
      expect(Math.hypot(u - CANTOS[i]![0], v - CANTOS[i]![1])).toBeLessThan(0.1);
    });
    expect(Math.hypot(chao[0]![0] - chao[2]![0], chao[0]![1] - chao[2]![1])).toBeCloseTo(2500, -1);
  });

  it("a homografia devolvida leva o chão marcado aos pixels", () => {
    const r = calibrar();
    const esperado: P[] = [[0, 0], [2000, 0], [2000, 1500], [0, 1500]];
    esperado.forEach((q, i) => {
      const p = aplicarHomografia(r.homografia, q)!;
      expect(p[0]).toBeCloseTo(CANTOS[i]![0], 6);
      expect(p[1]).toBeCloseTo(CANTOS[i]![1], 6);
    });
    expect(r.homografia[2][2]).toBe(1);
  });

  it("é determinístico", () => {
    expect(calibrar()).toEqual(calibrar());
  });
});

describe("marcação no sentido anti-horário (Z espelhado, mundo destro)", () => {
  it("devolve sentidoZ −1, retângulo em Z ≤ 0 e câmera própria acima do chão", () => {
    // Mesma câmera, com o retângulo do outro lado do eixo X (Z de 0 a −1500): p1 → p2 → p3 → p4 gira no sentido anti-horário.
    const cam = cameraSintetica({ img: IMG, campoGraus: 80, alturaMm: 1500, inclinacaoGraus: 45, guinadaGraus: 20, alvo: [1000, -750] });
    const pontos = ([[0, 0], [2000, 0], [2000, -1500], [0, -1500]] as P[]).map(([x, z]) => projetar(cam, [x, 0, z])) as [P, P, P, P];
    expect(pontos.every((p) => dentroDaImagem(p, IMG))).toBe(true);
    const r = calibrar(IMG, pontos, MEDIDAS);
    expect(r.sentidoZ).toBe(-1);
    expect(det(r.camera.R)).toBeCloseTo(1, 12);
    expect(r.alturaMm).toBeCloseTo(1500, 6);
    expect(r.camera.f).toBeCloseTo(cam.f, 6);
    expect(r.retanguloChao).toEqual([[0, 0], [2000, 0], [2000, -1500], [0, -1500]]);
    expect(r.erroPx).toBeLessThan(1e-6);
    // O toque no canto p3 cai no canto do retângulo, com Z negativo.
    const g = toqueParaChao(r.camera, pontos[2])!;
    expect(g[0]).toBeCloseTo(2000, 6);
    expect(g[1]).toBeCloseTo(-1500, 6);
  });
});

describe("recusas do R20", () => {
  it("FOTO_PONTOS_INVALIDOS: ponto fora da imagem", () => {
    expect(erro(IMG, [[-1, 114], CANTOS[1], CANTOS[2], CANTOS[3]])).toBe("FOTO_PONTOS_INVALIDOS");
    expect(erro(IMG, [CANTOS[0], [2049, 600], CANTOS[2], CANTOS[3]])).toBe("FOTO_PONTOS_INVALIDOS");
    expect(erro(IMG, [CANTOS[0], CANTOS[1], [1315, 1537], CANTOS[3]])).toBe("FOTO_PONTOS_INVALIDOS");
    expect(erro(IMG, [CANTOS[0], CANTOS[1], CANTOS[2], [410, -0.5]])).toBe("FOTO_PONTOS_INVALIDOS");
    expect(erro(IMG, [CANTOS[0], CANTOS[1], CANTOS[2], [Number.NaN, 900]])).toBe("FOTO_PONTOS_INVALIDOS");
  });

  it("FOTO_PONTOS_INVALIDOS: pontos repetidos (menos de 4 px)", () => {
    expect(erro(IMG, [CANTOS[0], CANTOS[0], CANTOS[2], CANTOS[3]])).toBe("FOTO_PONTOS_INVALIDOS");
    expect(erro(IMG, [CANTOS[0], CANTOS[1], CANTOS[2], [CANTOS[0][0] + 2, CANTOS[0][1] + 2]])).toBe("FOTO_PONTOS_INVALIDOS");
  });

  it("FOTO_PONTOS_INVALIDOS: três pontos alinhados", () => {
    expect(erro(IMG, [[100, 100], [500, 500], [900, 900], [200, 800]])).toBe("FOTO_PONTOS_INVALIDOS");
    // Quase alinhados (a menos de 4 px da reta).
    expect(erro(IMG, [[100, 100], [500, 502], [900, 900], [200, 800]])).toBe("FOTO_PONTOS_INVALIDOS");
  });

  it("FOTO_PONTOS_INVALIDOS: não convexo ou em ordem cruzada", () => {
    // Côncavo: p3 para dentro do triângulo p1-p2-p4.
    expect(erro(IMG, [[100, 100], [1000, 100], [300, 300], [100, 900]])).toBe("FOTO_PONTOS_INVALIDOS");
    // Ordem cruzada (gravata-borboleta): p3 e p4 trocados.
    expect(erro(IMG, [CANTOS[0], CANTOS[1], CANTOS[3], CANTOS[2]])).toBe("FOTO_PONTOS_INVALIDOS");
  });

  it("FOTO_PONTOS_INVALIDOS: quantidade de pontos diferente de 4", () => {
    expect(erro(IMG, [CANTOS[0], CANTOS[1], CANTOS[2]])).toBe("FOTO_PONTOS_INVALIDOS");
  });

  it("FOTO_MEDIDAS_INVALIDAS: a ou b fora de 200 a 20 000 mm", () => {
    for (const m of [{ a: 199, b: 1500 }, { a: 2000, b: 199 }, { a: 20001, b: 1500 }, { a: 2000, b: 20001 }, { a: Number.NaN, b: 1500 }, { a: 2000, b: 0 }, { a: 2000, b: -5 }]) {
      expect(erro(IMG, CANTOS, m)).toBe("FOTO_MEDIDAS_INVALIDAS");
    }
  });

  it("as bordas 200 e 20 000 mm passam pela validação de medidas", () => {
    for (const m of [{ a: 200, b: 200 }, { a: 20000, b: 20000 }]) expect(erro(IMG, CANTOS, m)).not.toBe("FOTO_MEDIDAS_INVALIDAS");
  });

  it("FOTO_PONTOS_INVALIDOS vem antes de FOTO_MEDIDAS_INVALIDAS", () => {
    expect(erro(IMG, [CANTOS[0], CANTOS[0], CANTOS[2], CANTOS[3]], { a: 1, b: 1 })).toBe("FOTO_PONTOS_INVALIDOS");
  });

  it("FOTO_CALIBRACAO_DEGENERADA: medidas que não combinam com a marcação", () => {
    for (const m of [{ a: 6000, b: 1500 }, { a: 500, b: 1500 }, { a: 2000, b: 200 }, { a: 2000, b: 5000 }, { a: 20000, b: 200 }]) {
      expect(erro(IMG, CANTOS, m)).toBe("FOTO_CALIBRACAO_DEGENERADA");
    }
  });

  it("FOTO_CALIBRACAO_DEGENERADA: chão quase de frente para a câmera (olhando reto para baixo)", () => {
    for (const inclinacao of [90, 89]) {
      const cam = cameraSintetica({ img: IMG, campoGraus: 80, alturaMm: 1500, inclinacaoGraus: inclinacao, guinadaGraus: 20, alvo: [600, 450] });
      const pontos = ([[0, 0], [1200, 0], [1200, 900], [0, 900]] as P[]).map(([x, z]) => projetar(cam, [x, 0, z]));
      expect(pontos.every((p) => dentroDaImagem(p, IMG))).toBe(true);
      expect(erro(IMG, pontos, { a: 1200, b: 900 })).toBe("FOTO_CALIBRACAO_DEGENERADA");
    }
  });

  it("uma inclinação de 85° ainda calibra (o limite é só para o chão quase de frente)", () => {
    const cam = cameraSintetica({ img: IMG, campoGraus: 80, alturaMm: 1500, inclinacaoGraus: 85, guinadaGraus: 20, alvo: [600, 450] });
    const pontos = ([[0, 0], [1200, 0], [1200, 900], [0, 900]] as P[]).map(([x, z]) => projetar(cam, [x, 0, z]));
    const r = calibrar(IMG, pontos, { a: 1200, b: 900 });
    expect(Math.abs(r.camera.f / cam.f - 1)).toBeLessThan(0.01);
  });

  it("FOTO_CALIBRACAO_DEGENERADA: campo horizontal fora de 20° a 120°", () => {
    for (const campo of [125, 140]) {
      const cam = cameraSintetica({ img: IMG, campoGraus: campo, alturaMm: 1500, inclinacaoGraus: 45, guinadaGraus: 20, alvo: [1000, 750] });
      const pontos = ([[0, 0], [2000, 0], [2000, 1500], [0, 1500]] as P[]).map(([x, z]) => projetar(cam, [x, 0, z]));
      expect(pontos.every((p) => dentroDaImagem(p, IMG))).toBe(true);
      expect(erro(IMG, pontos)).toBe("FOTO_CALIBRACAO_DEGENERADA");
    }
    const cam = cameraSintetica({ img: IMG, campoGraus: 15, alturaMm: 1500, inclinacaoGraus: 45, guinadaGraus: 20, alvo: [150, 100] });
    const pontos = ([[0, 0], [300, 0], [300, 200], [0, 200]] as P[]).map(([x, z]) => projetar(cam, [x, 0, z]));
    expect(pontos.every((p) => dentroDaImagem(p, IMG))).toBe(true);
    expect(erro(IMG, pontos, { a: 300, b: 200 })).toBe("FOTO_CALIBRACAO_DEGENERADA");
  });

  it("a mensagem orienta o usuário", () => {
    const r = calibrarFoto(IMG, CANTOS, { a: 100, b: 1500 });
    expect(r).toMatchObject({ ok: false, erro: "FOTO_MEDIDAS_INVALIDAS" });
    if (!r.ok) expect(r.mensagem).toContain("200 mm");
    const d = calibrarFoto(IMG, CANTOS, { a: 6000, b: 1500 });
    if (!d.ok) expect(d.mensagem).toContain("mais de lado");
  });
});

describe("robustez a ruído de ±2 px nos cantos (caso típico)", () => {
  // 1,5 m de altura, 45°, tapete 2000 × 1500 mm, foto 2048×1536 (campo de 80° e guinada de 20° do exemplo fixo).
  const cam = cameraSintetica({ img: IMG, campoGraus: 80, alturaMm: 1500, inclinacaoGraus: 45, guinadaGraus: 20, alvo: [1000, 750] });
  const exatos = ([[0, 0], [2000, 0], [2000, 1500], [0, 1500]] as P[]).map(([x, z]) => projetar(cam, [x, 0, z])) as [P, P, P, P];

  it("com as 256 combinações de ±2 px em u e v dos 4 cantos, a escala fica dentro de 5% e a marcação não é imprecisa", () => {
    let piorEscala = 0;
    for (let k = 0; k < 256; k++) {
      const ruidosos = exatos.map((p, i): P => [p[0] + ((k >> (2 * i)) & 1 ? 2 : -2), p[1] + ((k >> (2 * i + 1)) & 1 ? 2 : -2)]);
      const r = calibrar(IMG, ruidosos);
      expect(r.imprecisa).toBe(false);
      // Escala: as diagonais do retângulo (2500 mm), medidas por toqueParaChao nos cantos exatos.
      const g = exatos.map((p) => toqueParaChao(r.camera, p)!);
      const d1 = Math.hypot(g[0]![0] - g[2]![0], g[0]![1] - g[2]![1]);
      const d2 = Math.hypot(g[1]![0] - g[3]![0], g[1]![1] - g[3]![1]);
      piorEscala = Math.max(piorEscala, Math.abs(d1 / 2500 - 1), Math.abs(d2 / 2500 - 1));
    }
    expect(piorEscala).toBeLessThan(0.05);
  });

  it("um erro grande de marcação deixa a câmera sair, mas com o aviso de imprecisão", () => {
    // Canto p3 deslocado 250 px: a câmera que melhor explica as medidas erra mais de 1% da diagonal (25,6 px).
    const torto: P[] = [exatos[0], exatos[1], [exatos[2][0] - 150, exatos[2][1] - 200], exatos[3]];
    const r = calibrarFoto(IMG, torto, MEDIDAS);
    if (r.ok) expect(r.imprecisa).toBe(r.erroPx > 0.01 * Math.hypot(IMG.largura, IMG.altura));
    else expect(r.erro).toBe("FOTO_CALIBRACAO_DEGENERADA");
  });
});

describe("toqueParaChao e projetar", () => {
  const cam = cameraSintetica({ img: IMG, campoGraus: 80, alturaMm: 1500, inclinacaoGraus: 45, guinadaGraus: 20, alvo: [1000, 750] });

  it("o toque no centro da imagem cai onde o eixo óptico toca o chão", () => {
    const g = toqueParaChao(cam, [1024, 768])!;
    expect(g[0]).toBeCloseTo(1000, 6);
    expect(g[1]).toBeCloseTo(750, 6);
  });

  it("devolve null quando o raio não toca o chão à frente (horizonte ou céu)", () => {
    expect(toqueParaChao(cam, [1024, -2000])).toBeNull();
  });

  it("projetar e toqueParaChao são inversas", () => {
    for (const q of [[0, 0], [2000, 700], [-300, 1200]] as P[]) {
      const px = projetar(cam, [q[0], 0, q[1]]);
      const volta = toqueParaChao(cam, px)!;
      expect(volta[0]).toBeCloseTo(q[0], 6);
      expect(volta[1]).toBeCloseTo(q[1], 6);
    }
  });
});

describe("cameraParaThree", () => {
  const cam = cameraSintetica({ img: IMG, campoGraus: 80, alturaMm: 1500, inclinacaoGraus: 45, guinadaGraus: 20, alvo: [1000, 750] });

  it("campo vertical, aspecto e posição em metros", () => {
    const k = cameraParaThree(cam, IMG);
    expect(k.aspecto).toBeCloseTo(4 / 3, 12);
    expect(k.fovVerticalGraus).toBeCloseTo((2 * Math.atan(768 / cam.f) * 180) / Math.PI, 10);
    expect(k.posicaoM[1]).toBeCloseTo(1.5, 9);
    expect(k.matrizMundoColunas).toHaveLength(16);
    expect(k.matrizMundoColunas.slice(12)).toEqual([...k.posicaoM, 1]);
  });

  it("a matriz do mundo tem rotação própria (sem espelhamento) e olha para −z da câmera", () => {
    const m = cameraParaThree(cam, IMG).matrizMundoColunas;
    const rot: Mat3 = [[m[0]!, m[4]!, m[8]!], [m[1]!, m[5]!, m[9]!], [m[2]!, m[6]!, m[10]!]];
    expect(det(rot)).toBeCloseTo(1, 12);
    // A câmera do three.js olha para −z: o mundo à frente da foto é −coluna 2, igual à "frente" da câmera.
    expect(-m[10]!).toBeCloseTo(cam.R[2][2], 12);
    expect(-m[9]!).toBeCloseTo(cam.R[2][1], 12);
  });

  it("reproduz projetar para pontos à frente da câmera", () => {
    for (const p of [[0, 0, 0], [2000, 0, 1500], [1000, 800, 750], [-500, 300, 2500]] as [number, number, number][]) {
      const a = projetar(cam, p);
      const b = projetarComoThree(cam, IMG, p);
      expect(b[0]).toBeCloseTo(a[0], 6);
      expect(b[1]).toBeCloseTo(a[1], 6);
    }
  });
});

describe("homografia, aplicarHomografia e inverter3x3", () => {
  it("o mapa de identidade dá a identidade", () => {
    const q: P[] = [[0, 0], [10, 0], [10, 5], [0, 5]];
    const H = homografia(q, q)!;
    expect(H[2][2]).toBe(1);
    expect(H[0][0]).toBeCloseTo(1, 12);
    expect(H[1][1]).toBeCloseTo(1, 12);
    expect(H[0][1]).toBeCloseTo(0, 12);
    expect(H[2][0]).toBeCloseTo(0, 12);
  });

  it("homografia conhecida: escala 2, giro e translação, mais perspectiva", () => {
    const Hv: Mat3 = [[2, -1, 30], [1, 2, 40], [0.001, 0.002, 1]];
    const chao: P[] = [[0, 0], [100, 0], [100, 80], [0, 80]];
    const img = chao.map((p) => aplicarHomografia(Hv, p)!) as [P, P, P, P];
    const H = homografia(chao, img)!;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(H[i]![j]!).toBeCloseTo(Hv[i]![j]!, 9);
    const Hi = inverter3x3(H)!;
    const p = aplicarHomografia(H, [37, 12])!;
    const volta = aplicarHomografia(Hi, p)!;
    expect(volta[0]).toBeCloseTo(37, 8);
    expect(volta[1]).toBeCloseTo(12, 8);
  });

  it("devolve null para configurações degeneradas", () => {
    const q: P[] = [[0, 0], [10, 0], [10, 5], [0, 5]];
    expect(homografia([[0, 0], [1, 1], [2, 2], [3, 3]], q)).toBeNull(); // alinhados
    expect(homografia(q, [[5, 5], [5, 5], [5, 5], [5, 5]])).toBeNull(); // todos iguais
    expect(homografia([[1, 1], [1, 1], [1, 1], [1, 1]], q)).toBeNull();
    expect(homografia(q.slice(0, 3), q)).toBeNull();
    expect(homografia(q, q.slice(0, 3))).toBeNull();
    expect(homografia(q, [[0, 0], [10, 0], [20, 0], [0, 5]])).toBeNull(); // três alinhados na imagem
  });

  it("aplicarHomografia devolve null no infinito", () => {
    const H: Mat3 = [[1, 0, 0], [0, 1, 0], [1, 0, 0]]; // w = x
    expect(aplicarHomografia(H, [0, 3])).toBeNull();
    expect(aplicarHomografia(H, [2, 3])).toEqual([1, 1.5]);
  });

  it("inverter3x3 recusa matriz singular, independentemente da escala", () => {
    expect(inverter3x3([[1, 2, 3], [2, 4, 6], [1, 0, 1]])).toBeNull();
    expect(inverter3x3([[1e-9, 2e-9, 3e-9], [2e-9, 4e-9, 6e-9], [1e-9, 0, 1e-9]])).toBeNull();
    expect(inverter3x3([[0, 0, 0], [0, 0, 0], [0, 0, 0]])).toBeNull();
    expect(inverter3x3([[1e-9, 0, 0], [0, 1e-9, 0], [0, 0, 1e-9]])![0][0]).toBeCloseTo(1e9, 0);
  });

  it("o fator polar de uma matriz quase ortogonal é uma rotação; singular dá null", () => {
    const ruido: Mat3 = [[1.01, 0.02, 0], [-0.015, 0.99, 0.01], [0, -0.01, 1.02]];
    const Q = fatorPolar(ruido)!;
    expect(det(Q)).toBeCloseTo(1, 12);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      expect(Q[i]![0]! * Q[j]![0]! + Q[i]![1]! * Q[j]![1]! + Q[i]![2]! * Q[j]![2]!).toBeCloseTo(i === j ? 1 : 0, 12);
    }
    expect(fatorPolar([[1, 0, 0], [0, 1, 0], [0, 0, 0]])).toBeNull();
  });

  it("resolverSistema resolve com pivotamento e recusa sistema singular", () => {
    expect(resolverSistema([[0, 2], [3, 1]], [4, 5])!.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([1, 2]);
    expect(resolverSistema([[1, 2], [2, 4]], [1, 2])).toBeNull();
  });
});
