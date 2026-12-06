// SPEC-008 R19/R25, Z46 (T-SPEC-008-08): câmeras sintéticas × retângulos — a marcação exata devolve a câmera.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  alturaDaCamera, calibrarFoto, profundidade, projetar, toqueParaChao, type CalibracaoFoto,
} from "../src/index";
import { cameraSintetica, centroX, centroZ, dentroDaImagem, projetarComoThree, type Tamanho } from "./foto-sintetica";

const IMAGENS: Tamanho[] = [
  { largura: 1600, altura: 1200 },
  { largura: 1200, altura: 1600 },
  { largura: 2048, altura: 1536 },
];

const arbCenario = fc.record({
  img: fc.constantFrom(...IMAGENS),
  campoGraus: fc.double({ min: 40, max: 90, noNaN: true }),
  alturaMm: fc.double({ min: 1000, max: 2500, noNaN: true }),
  inclinacaoGraus: fc.double({ min: 15, max: 75, noNaN: true }),
  guinadaGraus: fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
  // O eixo óptico toca o chão perto do centro do retângulo (deslocamento relativo ao tamanho dele).
  a: fc.integer({ min: 400, max: 5000 }),
  b: fc.integer({ min: 400, max: 5000 }),
  dx: fc.double({ min: -0.4, max: 0.4, noNaN: true }),
  dz: fc.double({ min: -0.4, max: 0.4, noNaN: true }),
  ordemInversa: fc.boolean(),
});

type Cenario = typeof arbCenario extends fc.Arbitrary<infer T> ? T : never;

/** Cantos dentro da imagem (Z46) e lado mínimo do quadrilátero, em px: o retângulo precisa estar visível e legível (a recusa do R20 é de 4 px). */
const MARGEM_PX = 0;
const LADO_MIN_PX = 8;

function montar(c: Cenario) {
  const cam = cameraSintetica({
    img: c.img, campoGraus: c.campoGraus, alturaMm: c.alturaMm, inclinacaoGraus: c.inclinacaoGraus, guinadaGraus: c.guinadaGraus,
    alvo: [c.a * (0.5 + c.dx), c.b * (0.5 + c.dz)],
  });
  // Marcação em ordem horária vista de cima (p1, p2, p3, p4) ou anti-horária (Z espelhado).
  const sz = c.ordemInversa ? -1 : 1;
  const cantos: [number, number][] = [[0, 0], [c.a, 0], [c.a, c.b], [0, c.b]];
  const mundo = cantos.map(([x, z]): [number, number, number] => [x, 0, z * sz]);
  const pontos = mundo.map((p) => projetar(cam, p));
  const visivel =
    mundo.every((p) => profundidade(cam, p) > 0) &&
    pontos.every((p) => dentroDaImagem(p, c.img, MARGEM_PX)) &&
    pontos.every((p, i) => Math.hypot(p[0] - pontos[(i + 1) % 4]![0], p[1] - pontos[(i + 1) % 4]![1]) >= LADO_MIN_PX);
  return { cam, pontos, visivel, sz };
}

function calibrar(c: Cenario, pontos: [number, number][]): CalibracaoFoto {
  const r = calibrarFoto(c.img, pontos, { a: c.a, b: c.b });
  if (!r.ok) throw new Error(`${r.erro}: ${r.mensagem}`);
  return r;
}

describe("Z46 — calibrarFoto recupera a câmera da projeção exata", () => {
  it("focal e altura com erro ≤ 1%, reprojeção ≤ 1 px, toque → chão ≤ 1 mm", () => {
    let aceitos = 0;
    fc.assert(
      fc.property(arbCenario, fc.array(fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true })), { minLength: 6, maxLength: 6 }), (c, aleatorios) => {
        const { cam, pontos, visivel, sz } = montar(c);
        fc.pre(visivel);
        aceitos++;
        const r = calibrar(c, pontos);
        expect(Math.abs(r.camera.f - cam.f)).toBeLessThanOrEqual(0.01 * cam.f);
        expect(Math.abs(r.alturaMm - alturaDaCamera(cam))).toBeLessThanOrEqual(0.01 * alturaDaCamera(cam));
        expect(r.sentidoZ).toBe(sz);
        expect(r.imprecisa).toBe(false);
        expect(r.erroPx).toBeLessThan(1e-3);

        // Pontos do chão visíveis (até 10 m da câmera): a câmera estimada os leva ao mesmo pixel que a verdadeira.
        for (const [fu, fv] of aleatorios) {
          const px: [number, number] = [fu * c.img.largura, fv * c.img.altura];
          const q = toqueParaChao(cam, px);
          if (q === null) continue;
          const distancia = Math.hypot(q[0] - centroX(cam), q[1] - centroZ(cam), alturaDaCamera(cam));
          if (distancia > 10000) continue;
          const reproj = projetar(r.camera, [q[0], 0, q[1]]);
          expect(Math.hypot(reproj[0] - px[0], reproj[1] - px[1])).toBeLessThanOrEqual(1);
          // toqueParaChao inverte projetar (≤ 1 mm até 5 m de distância).
          if (distancia <= 5000) {
            const volta = toqueParaChao(r.camera, projetar(r.camera, [q[0], 0, q[1]]));
            expect(volta).not.toBeNull();
            expect(Math.hypot(volta![0] - q[0], volta![1] - q[1])).toBeLessThanOrEqual(1);
          }
        }
      }),
      { numRuns: 300, seed: 46, maxSkipsPerRun: 2000 },
    );
    expect(aceitos).toBeGreaterThanOrEqual(300);
  });

  it("é determinístico: a mesma marcação dá a mesma câmera", () => {
    fc.assert(
      fc.property(arbCenario, (c) => {
        const { pontos, visivel } = montar(c);
        fc.pre(visivel);
        expect(calibrarFoto(c.img, pontos, { a: c.a, b: c.b })).toEqual(calibrarFoto(c.img, pontos, { a: c.a, b: c.b }));
      }),
      { numRuns: 100, seed: 47, maxSkipsPerRun: 2000 },
    );
  });

  it("a câmera para o three.js reproduz projetar", () => {
    fc.assert(
      fc.property(arbCenario, fc.tuple(fc.integer({ min: -3000, max: 6000 }), fc.integer({ min: -500, max: 2500 }), fc.integer({ min: -3000, max: 6000 })), (c, p) => {
        const { cam, visivel } = montar(c);
        fc.pre(visivel);
        fc.pre(profundidade(cam, p) > 300);
        const esperado = projetar(cam, p);
        const obtido = projetarComoThree(cam, c.img, p);
        expect(Math.hypot(obtido[0] - esperado[0], obtido[1] - esperado[1])).toBeLessThan(1e-6 * Math.max(1, Math.abs(esperado[0]) + Math.abs(esperado[1])));
      }),
      { numRuns: 200, seed: 48, maxSkipsPerRun: 2000 },
    );
  });
});
