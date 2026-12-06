// F7.3b (SPEC-008 R17–R25, T-SPEC-008-10; ADR-0030): "Móvel na foto" — marcação dos cantos, mensagens, toque → chão, giro,
// transformação das malhas, frase da imagem, nome do arquivo, e o diálogo com carregadores falsos (jsdom não tem WebGL nem
// decodifica imagens). O desenho real e o PNG gerado são cobertos no E2E (e2e/movel-na-foto.spec.ts).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Matrix4, Object3D, Vector3 } from "three";
import { calibrarFoto, cenaAr, criarModulo, projetar, toqueParaChao, type CameraFoto, type Modulo, type Ponto2, type VisaoCliente } from "@esquadro/core";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import { criarApiPropostaPublica } from "../src/lib/proposta-publica";
import { corDosMateriais, MENSAGEM_PROJETO_VAZIO } from "../src/lib/ver-no-espaco";
import type { Fonte, NavegadorFotos, NavegadorVideo, VideoAberto } from "../src/lib/imagens-ambiente";
import {
  AFASTAMENTO_MAX_MM, FRASE_SIMULACAO, FRASE_SIMULACAO_ESTIMADA, INSTRUCAO_MARCACAO, MENSAGEM_DEGENERADA, MENSAGEM_IMPRECISA,
  NOME_ARQUIVO_IMAGEM, aplicarPose, baixarArquivo, calcularMarcacao, compartilharImagem, deslocarNaTela, desfazerCanto, girarPose, lerMedidaMm,
  limitarAoQuadro, limitarPose, linhasDoCanto, marcarCanto, moverPonto, moverPorArrasto, paraPixelsDaFoto, pegadaNoChao, podeCompartilhar,
  pontoMaisProximo, poseInicial, statusDaMarcacao, validarMedidas,
} from "../src/lib/movel-na-foto";
import type { Composicao, CriarComposicao } from "../src/lib/movel-na-foto-render";
import Palco from "../src/ui/Palco.svelte";
import PaginaProposta from "../src/ui/PaginaProposta.svelte";
import MovelNaFoto from "../src/ui/MovelNaFoto.svelte";
import MovelNaFotoFalso from "./MovelNaFotoFalso.svelte";

// ---------- câmera sintética (a mesma do E2E): 1600 × 1200, f = 1300, 1,7 m de altura, inclinada 30° ----------

const IMG = { largura: 1600, altura: 1200 };
const F = 1300;
/** Câmera em (1500, altura, 3500) olhando para −Z, inclinada para baixo; o chão é o plano Y = 0 (mundo destro, Y para cima). */
function cameraSintetica(inclinacaoGraus: number, alturaMm: number): CameraFoto {
  const a = (inclinacaoGraus * Math.PI) / 180;
  const R: CameraFoto["R"] = [[1, 0, 0], [0, -Math.cos(a), Math.sin(a)], [0, -Math.sin(a), -Math.cos(a)]];
  const C = [1500, alturaMm, 3500] as const;
  const t = [0, 1, 2].map((i) => -(R[i]![0] * C[0] + R[i]![1] * C[1] + R[i]![2] * C[2])) as CameraFoto["t"];
  return { f: F, R, t, centro: [IMG.largura / 2, IMG.altura / 2] };
}
const CAMERA_REAL = cameraSintetica(30, 1700);
/** Retângulo de 3000 × 2000 mm no chão, marcado no sentido horário da foto: perto-esquerda, longe-esquerda, longe-direita, perto-direita. */
const CANTOS_MUNDO: [number, number][] = [[0, 1000], [0, -1000], [3000, -1000], [3000, 1000]];
const CANTOS_FOTO = CANTOS_MUNDO.map(([x, z]) => projetar(CAMERA_REAL, [x, 0, z])) as Ponto2[];
const LARGURA = "2000";      // do canto 1 ao 2
const PROFUNDIDADE = "3000"; // do canto 2 ao 3
/** Foto tirada quase de frente para o horizonte (8° para baixo): o horizonte aparece na foto (v ≈ 417). */
const CAMERA_RASA = cameraSintetica(8, 1400);
const CANTOS_RASOS = ([[0, 0], [0, -4000], [3000, -4000], [3000, 0]] as [number, number][]).map(([x, z]) => projetar(CAMERA_RASA, [x, 0, z])) as Ponto2[];

describe("câmera sintética do teste", () => {
  it("a marcação perfeita calibra com a focal e a altura certas", () => {
    const r = calibrarFoto(IMG, CANTOS_FOTO, { a: 2000, b: 3000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.camera.f).toBeCloseTo(F, 3);
    expect(r.alturaMm).toBeCloseTo(1700, 3);
    expect(r.imprecisa).toBe(false);
  });
});

// ---------- marcação ----------

describe("marcação dos cantos (R18)", () => {
  const img = { largura: 1000, altura: 800 };

  it("marca até 4 cantos em ordem; o 5º toque move o canto mais próximo", () => {
    let pontos: Ponto2[] = [];
    for (const p of [[100, 100], [900, 100], [900, 700], [100, 700]] as Ponto2[]) {
      const r = marcarCanto(pontos, p, img);
      expect(r.indice).toBe(pontos.length);
      pontos = r.pontos;
    }
    expect(pontos).toEqual([[100, 100], [900, 100], [900, 700], [100, 700]]);
    const r = marcarCanto(pontos, [880, 120], img);
    expect(r.indice).toBe(1);
    expect(r.pontos).toHaveLength(4);
    expect(r.pontos[1]).toEqual([880, 120]);
    expect(r.pontos[0]).toEqual([100, 100]);
  });

  it("o ponto mais próximo, com empate no primeiro e lista vazia dando −1", () => {
    expect(pontoMaisProximo([], [0, 0])).toBe(-1);
    expect(pontoMaisProximo([[0, 0], [10, 0], [20, 0]], [11, 1])).toBe(1);
    expect(pontoMaisProximo([[0, 0], [10, 0]], [5, 0])).toBe(0);
  });

  it("mover um ponto mantém os demais, limita à foto e ignora índice inválido", () => {
    const base: Ponto2[] = [[10, 10], [20, 20]];
    expect(moverPonto(base, 1, [5000, -30], img)).toEqual([[10, 10], [1000, 0]]);
    expect(moverPonto(base, 7, [1, 1], img)).toEqual(base);
    expect(base).toEqual([[10, 10], [20, 20]]);   // a lista original não muda
    expect(limitarAoQuadro([-5, 900], img)).toEqual([0, 800]);
  });

  it("desfaz o último canto e descreve o andamento", () => {
    expect(desfazerCanto([[1, 1], [2, 2]])).toEqual([[1, 1]]);
    expect(desfazerCanto([])).toEqual([]);
    expect(statusDaMarcacao(0)).toBe("Marque o canto 1 de 4.");
    expect(statusDaMarcacao(3)).toBe("Marque o canto 4 de 4.");
    expect(statusDaMarcacao(4)).toMatch(/Os 4 cantos estão marcados/);
  });

  it("converte o ponteiro da tela em pixel da foto, com a caixa em que ela está desenhada", () => {
    const caixa = { left: 100, top: 50, width: 500, height: 400 };
    expect(paraPixelsDaFoto({ x: 350, y: 250 }, caixa, img)).toEqual([500, 400]);
    expect(paraPixelsDaFoto({ x: 0, y: 0 }, caixa, img)).toEqual([0, 0]);
    expect(paraPixelsDaFoto({ x: 9999, y: 9999 }, caixa, img)).toEqual([1000, 800]);
    expect(paraPixelsDaFoto({ x: 5, y: 5 }, { left: 0, top: 0, width: 0, height: 0 }, img)).toEqual([0, 0]);
  });

  it("a instrução pede os 4 cantos de um retângulo no chão, em volta", () => {
    expect(INSTRUCAO_MARCACAO).toMatch(/^Toque nos 4 cantos de um retângulo no chão, em volta:/);
  });
});

describe("medidas (R18)", () => {
  it("lê números em mm com espaço, ponto de milhar e vírgula", () => {
    expect(lerMedidaMm("1200")).toBe(1200);
    expect(lerMedidaMm(" 1 200 ")).toBe(1200);
    expect(lerMedidaMm("1.200")).toBe(1200);
    expect(lerMedidaMm("2.500,5")).toBe(2500.5);
    expect(lerMedidaMm("1200,5")).toBe(1200.5);
    expect(lerMedidaMm("")).toBeNull();
    expect(lerMedidaMm("abc")).toBeNull();
    expect(lerMedidaMm("-300")).toBeNull();
    expect(lerMedidaMm("12e3")).toBeNull();
  });

  it("recusa fora de 200 a 20 000 mm, apontando o campo", () => {
    expect(validarMedidas("1500", "800")).toEqual({ ok: true, a: 1500, b: 800 });
    expect(validarMedidas("200", "20000")).toEqual({ ok: true, a: 200, b: 20000 });
    expect(validarMedidas("199", "800")).toEqual({ ok: false, campo: "largura", mensagem: "A largura deve ficar entre 200 mm e 20.000 mm." });
    expect(validarMedidas("1500", "20001")).toEqual({ ok: false, campo: "profundidade", mensagem: "A profundidade deve ficar entre 200 mm e 20.000 mm." });
    expect(validarMedidas("", "800")).toEqual({ ok: false, campo: "largura", mensagem: "Informe a largura em milímetros." });
    expect(validarMedidas("1500", "x")).toEqual({ ok: false, campo: "profundidade", mensagem: "Informe a profundidade em milímetros." });
  });
});

describe("calibração e mensagens (R19, R20)", () => {
  it("marcação boa dá a câmera, sem aviso", () => {
    const r = calcularMarcacao(IMG, CANTOS_FOTO, LARGURA, PROFUNDIDADE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.aviso).toBeNull();
    expect(r.calibracao.camera.f).toBeCloseTo(F, 3);
  });

  it("menos de 4 cantos, medidas ruins e cantos alinhados viram orientação", () => {
    expect(calcularMarcacao(IMG, CANTOS_FOTO.slice(0, 3), LARGURA, PROFUNDIDADE)).toEqual({ ok: false, mensagem: "Marque os 4 cantos do retângulo na foto." });
    expect(calcularMarcacao(IMG, CANTOS_FOTO, "50", PROFUNDIDADE)).toMatchObject({ ok: false, campo: "largura" });
    const alinhados: Ponto2[] = [[100, 100], [400, 100], [700, 100], [900, 100]];
    const r = calcularMarcacao(IMG, alinhados, LARGURA, PROFUNDIDADE);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.mensagem).toMatch(/não formam um retângulo visível/);
  });

  it("chão de frente para a câmera (câmera degenerada): a mensagem pede para fotografar mais de lado", () => {
    // Um retângulo sem perspectiva (foto de cima para baixo): a focal não pode ser estimada.
    const deFrente: Ponto2[] = [[400, 300], [1200, 300], [1200, 900], [400, 900]];
    expect(calcularMarcacao(IMG, deFrente, "2000", "1500")).toEqual({
      ok: false, mensagem: "Não foi possível calcular a câmera. Fotografe o chão mais de lado e confira as medidas.",
    });
    expect(MENSAGEM_DEGENERADA).toBe("Não foi possível calcular a câmera. Fotografe o chão mais de lado e confira as medidas.");
  });

  it("medidas que não combinam com a marcação dão a orientação de câmera, nunca uma câmera de mentira", () => {
    expect(calcularMarcacao(IMG, CANTOS_FOTO, "200", "20000")).toEqual({ ok: false, mensagem: MENSAGEM_DEGENERADA });
    expect(calcularMarcacao(IMG, CANTOS_FOTO, "2000", "300")).toEqual({ ok: false, mensagem: MENSAGEM_DEGENERADA });
    // Medidas diferentes, mas na mesma proporção: a escala muda, a câmera é a mesma.
    const dobro = calcularMarcacao(IMG, CANTOS_FOTO, "4000", "6000");
    expect(dobro.ok).toBe(true);
    if (dobro.ok) expect(dobro.calibracao.alturaMm).toBeCloseTo(3400, 2);
  });

  it("câmera com erro acima de 1% da diagonal sai com o aviso de marcação imprecisa", () => {
    // Um canto deslocado 120 px: ainda é um quadrilátero convexo, mas nenhuma câmera o reproduz (erro ≈ 133 px, a diagonal tem 2000).
    const torta: Ponto2[] = CANTOS_FOTO.map((p, i) => (i === 2 ? [p[0] + 120, p[1] - 90] : p)) as Ponto2[];
    const r = calcularMarcacao(IMG, torta, LARGURA, PROFUNDIDADE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.aviso).toBe("A marcação parece imprecisa. Confira os cantos e as medidas.");
    expect(r.calibracao.imprecisa).toBe(true);
    expect(r.calibracao.erroPx).toBeGreaterThan(0.01 * Math.hypot(IMG.largura, IMG.altura));
  });
});

// ---------- toque → chão e posição ----------

describe("toque para o chão e posição do móvel (R22)", () => {
  const cal = calibrarFoto(IMG, CANTOS_FOTO, { a: 2000, b: 3000 });
  if (!cal.ok) throw new Error("calibração do teste falhou");
  const camera = cal.camera;

  it("o móvel começa no centro do retângulo marcado, sem giro", () => {
    expect(poseInicial(cal)).toEqual({ xMm: 1000, zMm: 1500, giroGraus: 0 });
  });

  it("toque no pixel de um ponto do chão volta ao mesmo ponto (câmera estimada)", () => {
    for (const [x, z] of [[0, 0], [2000, 3000], [1000, 1500], [500, 2500]] as const) {
      const [u, v] = projetar(camera, [x, 0, z]);
      const chao = toqueParaChao(camera, [u, v]);
      expect(chao![0]).toBeCloseTo(x, 3);
      expect(chao![1]).toBeCloseTo(z, 3);
    }
  });

  it("arrastar acompanha o deslocamento do chão sob o dedo", () => {
    const p0 = poseInicial(cal);
    const [u, v] = projetar(camera, [p0.xMm, 0, p0.zMm]);
    const inicio = toqueParaChao(camera, [u, v])!;
    const atual = toqueParaChao(camera, [u + 60, v - 25])!;
    const p1 = moverPorArrasto(p0, inicio, atual);
    expect(p1.xMm).toBeCloseTo(atual[0], 6);
    expect(p1.zMm).toBeCloseTo(atual[1], 6);
    expect(p1.giroGraus).toBe(0);
    // O móvel passa a aparecer onde o dedo está.
    const [u2, v2] = projetar(camera, [p1.xMm, 0, p1.zMm]);
    expect(u2).toBeCloseTo(u + 60, 3);
    expect(v2).toBeCloseTo(v - 25, 3);
  });

  it("toque acima do horizonte não toca o chão", () => {
    // No mundo da marcação, o eixo X vai de p1 para p2 (para longe da câmera): o horizonte está em X → +∞.
    const horizonte = projetar(camera, [1e9, 0, 1500]);
    expect(toqueParaChao(camera, [800, horizonte[1] - 50])).toBeNull();
    expect(toqueParaChao(camera, [800, horizonte[1] + 50])).not.toBeNull();
  });

  it("limita o afastamento para o móvel não ir ao horizonte", () => {
    const centro = poseInicial(cal);
    const longe = limitarPose({ ...centro, xMm: centro.xMm + 5e6 }, centro);
    expect(Math.hypot(longe.xMm - centro.xMm, longe.zMm - centro.zMm)).toBeCloseTo(AFASTAMENTO_MAX_MM, 6);
    const perto = { ...centro, xMm: centro.xMm + 100 };
    expect(limitarPose(perto, centro)).toBe(perto);
  });

  it("setas do teclado empurram o móvel na tela; fora do chão, nada muda", () => {
    const p0 = poseInicial(cal);
    const [u, v] = projetar(camera, [p0.xMm, 0, p0.zMm]);
    const p1 = deslocarNaTela(camera, p0, 10, 0)!;
    const [u1, v1] = projetar(camera, [p1.xMm, 0, p1.zMm]);
    expect(u1).toBeCloseTo(u + 10, 3);
    expect(v1).toBeCloseTo(v, 3);
    expect(deslocarNaTela(camera, p0, 0, -1e5)).toBeNull();
  });
});

describe("giro (R22)", () => {
  const pose = { xMm: 100, zMm: 200, giroGraus: 0 };

  it("gira em passos de 90° e de 5°, positivo = anti-horário visto de cima", () => {
    expect(girarPose(pose, 90).giroGraus).toBe(90);
    expect(girarPose(girarPose(pose, 90), 5).giroGraus).toBe(95);
    expect(girarPose(pose, -5).giroGraus).toBe(-5);
    expect(girarPose(pose, 90)).toMatchObject({ xMm: 100, zMm: 200 });
  });

  it("o giro fica em (−180°, 180°]: quatro giros de 90° voltam ao início", () => {
    let p = pose;
    for (let i = 0; i < 4; i++) p = girarPose(p, 90);
    expect(p.giroGraus).toBe(0);
    expect(girarPose({ ...pose, giroGraus: 175 }, 10).giroGraus).toBe(-175);
    expect(girarPose({ ...pose, giroGraus: -175 }, -5).giroGraus).toBe(180);
    expect(girarPose(pose, 180).giroGraus).toBe(180);
    expect(girarPose(pose, -180).giroGraus).toBe(180);
  });

  it("não deixa erro de ponto flutuante: 72 giros de 5° dão 0", () => {
    let p = pose;
    for (let i = 0; i < 72; i++) p = girarPose(p, 5);
    expect(p.giroGraus).toBe(0);
  });
});

describe("transformação das malhas da cenaAr (R21)", () => {
  const modulos: Modulo[] = [criarModulo("balcao", { x: 0 }, () => "a"), criarModulo("balcao", { x: 900 }, () => "b")];
  const r = cenaAr({ modulos, cor: () => ({ cor: "#f2f2f0" }) });
  if (!r.ok) throw new Error("cenaAr falhou");
  const cena = r.cena;

  it("rotação em Y + translação em metros: igual ao rotation.y e position do three.js", () => {
    for (const pose of [{ xMm: 1000, zMm: 1500, giroGraus: 0 }, { xMm: -250, zMm: 4200, giroGraus: 90 }, { xMm: 3000, zMm: -700, giroGraus: -35 }]) {
      const o = new Object3D();
      o.rotation.y = (pose.giroGraus * Math.PI) / 180;
      o.position.set(pose.xMm / 1000, 0, pose.zMm / 1000);
      o.updateMatrixWorld(true);
      const m: Matrix4 = o.matrixWorld;
      for (const malha of cena.malhas.slice(0, 12)) {
        const out = aplicarPose(malha, pose);
        expect(out.posicoes).toHaveLength(malha.posicoes.length);
        for (let i = 0; i < malha.posicoes.length; i += 3) {
          const p = new Vector3(malha.posicoes[i], malha.posicoes[i + 1], malha.posicoes[i + 2]).applyMatrix4(m);
          expect(out.posicoes[i]).toBeCloseTo(p.x, 9);
          expect(out.posicoes[i + 1]).toBeCloseTo(p.y, 9);
          expect(out.posicoes[i + 2]).toBeCloseTo(p.z, 9);
          const n = new Vector3(malha.normais[i], malha.normais[i + 1], malha.normais[i + 2]).transformDirection(m);
          expect(out.normais[i]).toBeCloseTo(n.x, 9);
          expect(out.normais[i + 1]).toBeCloseTo(n.y, 9);
          expect(out.normais[i + 2]).toBeCloseTo(n.z, 9);
        }
      }
    }
  });

  it("Y não muda e a malha original não é alterada", () => {
    const m0 = cena.malhas[0]!;
    const copia = [...m0.posicoes];
    const out = aplicarPose(m0, { xMm: 500, zMm: 500, giroGraus: 45 });
    for (let i = 1; i < copia.length; i += 3) expect(out.posicoes[i]).toBe(copia[i]);
    expect(m0.posicoes).toEqual(copia);
  });

  it("a pegada no chão cobre os módulos de base e ignora peças altas e aéreos sozinhos", () => {
    const p = pegadaNoChao(cena.malhas)!;
    expect(p.maxX - p.minX).toBeGreaterThan(1.5);   // dois balcões lado a lado
    expect(p.maxZ - p.minZ).toBeGreaterThan(0.5);
    expect(p.minX).toBeLessThan(0);
    expect(p.maxX).toBeGreaterThan(0);
    const aereo = cenaAr({ modulos: [criarModulo("aereo", { x: 0, y: 1500 }, () => "c")], cor: () => undefined });
    if (!aereo.ok) throw new Error("cenaAr falhou");
    expect(pegadaNoChao(aereo.cena.malhas)).toBeNull();
    expect(pegadaNoChao([])).toBeNull();
  });
});

// ---------- imagem final (R23) ----------

describe("imagem final (R23)", () => {
  it("o arquivo se chama movel-na-foto.png", () => {
    expect(NOME_ARQUIVO_IMAGEM).toBe("movel-na-foto.png");
  });

  it("frase da simulação, com e sem medidas estimadas, e o nome da marcenaria quando há", () => {
    expect(FRASE_SIMULACAO).toBe("Simulação. Medidas conferidas na obra.");
    expect(FRASE_SIMULACAO_ESTIMADA).toBe("Simulação com medidas estimadas por fotos.");
    expect(linhasDoCanto("Marcenaria Silva", false)).toEqual(["Marcenaria Silva", "Simulação. Medidas conferidas na obra."]);
    expect(linhasDoCanto("  Marcenaria Silva  ", true)).toEqual(["Marcenaria Silva", "Simulação com medidas estimadas por fotos."]);
    expect(linhasDoCanto(null, false)).toEqual(["Simulação. Medidas conferidas na obra."]);
    expect(linhasDoCanto("   ", true)).toEqual(["Simulação com medidas estimadas por fotos."]);
    expect(linhasDoCanto(undefined, true)).toEqual(["Simulação com medidas estimadas por fotos."]);
  });

  it("compartilhar só quando o aparelho aceita arquivos de imagem", async () => {
    expect(podeCompartilhar(undefined)).toBe(false);
    expect(podeCompartilhar({})).toBe(false);
    expect(podeCompartilhar({ share: async () => {} })).toBe(false);
    expect(podeCompartilhar({ share: async () => {}, canShare: () => false })).toBe(false);
    expect(podeCompartilhar({ share: async () => {}, canShare: () => { throw new Error("x"); } })).toBe(false);
    expect(podeCompartilhar({ share: async () => {}, canShare: (d) => (d.files ?? []).every((f) => f.type === "image/png") })).toBe(true);

    const share = vi.fn(async () => {});
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    expect(await compartilharImagem(png, { share, canShare: () => true })).toBe("compartilhado");
    const dados = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(dados.files?.[0]?.name).toBe("movel-na-foto.png");
    expect(dados.files?.[0]?.type).toBe("image/png");
    expect(await compartilharImagem(png, { share, canShare: () => false })).toBe("indisponivel");
    expect(await compartilharImagem(png, undefined)).toBe("indisponivel");
    expect(await compartilharImagem(png, { canShare: () => true, share: async () => { throw new DOMException("cancelado", "AbortError"); } })).toBe("cancelado");
    expect(await compartilharImagem(png, { canShare: () => true, share: async () => { throw new Error("falhou"); } })).toBe("falhou");
  });

  it("baixar cria um link temporário com o nome certo e revoga a URL", () => {
    vi.useFakeTimers();
    const criar = vi.fn(() => "blob:http://localhost/1");
    const revogar = vi.fn();
    URL.createObjectURL = criar;
    URL.revokeObjectURL = revogar;
    const nomes: string[] = [];
    const clique = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { nomes.push(this.download); });
    baixarArquivo(new Blob(["x"], { type: "image/png" }));
    expect(nomes).toEqual(["movel-na-foto.png"]);
    expect(document.querySelector("a[download]")).toBeNull();
    expect(revogar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(revogar).toHaveBeenCalledWith("blob:http://localhost/1");
    clique.mockRestore();
    vi.useRealTimers();
  });
});

// ---------- diálogo (carregadores falsos) ----------

/** JPEG mínimo (SOI, APP0, SOF0, SOS, dados, EOI): passa na conferência de formato e de metadados do preparo. */
function jpeg(l: number, a: number): Uint8Array {
  const seg = (m: number, corpo: number[]) => [0xff, m, ((corpo.length + 2) >> 8) & 0xff, (corpo.length + 2) & 0xff, ...corpo];
  const cab = [0xff, 0xd8, ...seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...seg(0xc0, [8, (a >> 8) & 0xff, a & 0xff, (l >> 8) & 0xff, l & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    ...seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0])];
  return new Uint8Array([...cab, ...new Array(16).fill(0x55), 0xff, 0xd9]);
}
/** O Blob do jsdom não tem arrayBuffer(): um objeto com o que o preparo lê. */
const blobJpeg = (l: number, a: number) => { const b = jpeg(l, a); return { size: b.length, type: "image/jpeg", arrayBuffer: async () => b.buffer } as unknown as Blob; };

function fotosFalsas(l = IMG.largura, a = IMG.altura, opcoes: { falha?: boolean } = {}) {
  const pedidos: { largura: number; altura: number }[] = [];
  const nav: NavegadorFotos<Fonte> = {
    abrir: async () => (opcoes.falha ? null : { largura: l, altura: a, fechar: () => {} }),
    codificar: async (_f, largura, altura) => { pedidos.push({ largura, altura }); return blobJpeg(largura, altura); },
  };
  return { nav, pedidos };
}

function videoFalso(duracao = 12) {
  const instantes: number[] = [];
  const nav: NavegadorVideo<VideoAberto> = {
    abrirVideo: async () => ({ largura: IMG.largura, altura: IMG.altura, duracao, fechar: () => {}, irPara: async (s) => { instantes.push(s); return true; } }),
    codificar: async (_v, largura, altura) => blobJpeg(largura, altura),
  };
  return { nav, instantes };
}

/** Composição falsa: registra o que o diálogo pede ao desenho (o three.js real só roda no E2E). */
function composicaoFalsa() {
  const ref = { definirPose: vi.fn(), gerarPng: vi.fn(async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" })), destruir: vi.fn() };
  const comp: Composicao = ref;
  const criar = vi.fn<CriarComposicao>(() => comp);
  const carregar = vi.fn(async () => ({ criarComposicao: criar }));
  return { ref, criar, carregar };
}

/** jsdom não calcula layout: a foto "ocupa" 800 × 600 px na tela (metade do tamanho real). */
const CAIXA = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) };
const ESCALA = CAIXA.width / IMG.largura;

let urls: { criadas: Blob[]; revogadas: string[] };
const quadro: { pontoDaTela: (p: Ponto2) => { clientX: number; clientY: number } } = { pontoDaTela: ([u, v]) => ({ clientX: u * ESCALA, clientY: v * ESCALA }) };

beforeEach(() => {
  urls = { criadas: [], revogadas: [] };
  let n = 0;
  URL.createObjectURL = vi.fn((b: Blob | MediaSource) => { urls.criadas.push(b as Blob); return `blob:http://localhost/${++n}`; });
  URL.revokeObjectURL = vi.fn((u: string) => { urls.revogadas.push(u); });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(CAIXA as DOMRect);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

let seq = 0;
const balcao = (over: Partial<Modulo> = {}) => criarModulo("balcao", { x: 0, ...over }, () => `m${++seq}`);
const cor = corDosMateriais({ "DTX-BRD": { cor: "#f2f2f0", tex: "liso" }, "DTX-HAN": { cor: "#a07040", tex: "madeira" } });

function montar(extra: Partial<Parameters<typeof render<typeof MovelNaFoto>>[1]> = {}) {
  const fotos = fotosFalsas();
  const comp = composicaoFalsa();
  const aoFechar = vi.fn();
  const r = render(MovelNaFoto, {
    modulos: [balcao({ id: "a" }), balcao({ id: "b", x: 900 })], cor, aoFechar,
    navegadorFotos: fotos.nav, navegadorVideo: videoFalso().nav, carregarComposicao: comp.carregar, compartilhar: undefined, ...extra,
  });
  return { ...r, aoFechar, fotos, comp };
}

const arquivoFoto = (nome = "casa.jpg", tipo = "image/jpeg") => new File([new Uint8Array(32)], nome, { type: tipo });
async function escolher(arquivo: File) {
  const entrada = screen.getByTestId("entrada-foto-movel") as HTMLInputElement;
  Object.defineProperty(entrada, "files", { value: [arquivo], configurable: true });
  await fireEvent.change(entrada);
}
async function tocarFoto(p: Ponto2, alvo: Element = screen.getByTestId("foto-marcacao")) {
  const { clientX, clientY } = quadro.pontoDaTela(p);
  await fireEvent.pointerDown(alvo, { clientX, clientY, button: 0, pointerId: 1 });
  await fireEvent.pointerUp(alvo, { clientX, clientY, button: 0, pointerId: 1 });
}
async function marcarTodos() {
  for (const p of CANTOS_FOTO) await tocarFoto(p);
}
const campos = () => ({ largura: screen.getByLabelText(/Largura/) as HTMLInputElement, profundidade: screen.getByLabelText(/Profundidade/) as HTMLInputElement });
async function preencher(l = LARGURA, p = PROFUNDIDADE) {
  await fireEvent.input(campos().largura, { target: { value: l } });
  await fireEvent.input(campos().profundidade, { target: { value: p } });
}
async function ateComposicao() {
  await escolher(arquivoFoto());
  await screen.findByRole("heading", { name: /2\. Marque os 4 cantos/ });
  await marcarTodos();
  await preencher();
  await fireEvent.click(screen.getByRole("button", { name: "Calcular" }));
  await screen.findByRole("heading", { name: /3\. Posicione o móvel/ });
}

describe("MovelNaFoto: passo 1, a foto", () => {
  it("abre em tela cheia acessível, com o foco em Fechar, e pede foto ou vídeo", () => {
    montar();
    const dlg = screen.getByRole("dialog");
    expect(dlg.getAttribute("aria-labelledby")).toBe("mnf-titulo");
    expect(screen.getByRole("heading", { level: 2, name: "Móvel na foto" })).toBeTruthy();
    expect(screen.getByText(/Projeto inteiro\. A foto fica só neste aparelho: nada é enviado\./)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Fechar" }));
    const entrada = screen.getByLabelText("Foto ou vídeo do ambiente") as HTMLInputElement;
    expect(entrada.type).toBe("file");
    expect(entrada.accept).toBe("image/*,video/*");
  });

  it("Fechar e Esc fecham o diálogo e revogam as URLs", async () => {
    const { aoFechar } = montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    expect(urls.criadas).toHaveLength(1);
    await fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(aoFechar).toHaveBeenCalledTimes(1);
    expect(urls.revogadas).toEqual(["blob:http://localhost/1"]);
  });

  it("mostra o aviso de medidas estimadas (R15) e só o módulo escolhido quando for o caso", () => {
    montar({ medidasEstimadas: true, moduloId: "b" });
    expect(screen.getByTestId("aviso-medidas-estimadas-foto").textContent).toBe("As medidas deste projeto ainda são estimadas por fotos.");
    expect(screen.getByText(/Só o módulo escolhido/)).toBeTruthy();
  });

  it("projeto vazio e módulo inexistente: mensagem, sem escolher arquivo", () => {
    montar({ modulos: [] });
    expect(screen.getByRole("alert").textContent).toBe(MENSAGEM_PROJETO_VAZIO);
    expect((screen.getByTestId("entrada-foto-movel") as HTMLInputElement).disabled).toBe(true);
    cleanup();
    montar({ moduloId: "nao-existe" });
    expect(screen.getByRole("alert").textContent).toMatch(/não existe/);
  });

  it("recusa o que não é foto nem vídeo, com a mensagem do preparo", async () => {
    montar();
    await escolher(new File(["texto"], "nota.txt", { type: "text/plain" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/não é uma foto/);
    expect(screen.queryByRole("heading", { name: /2\. Marque/ })).toBeNull();
  });

  it("foto que o navegador não abre: orientação, e o diálogo continua no passo 1", async () => {
    const m = montar({ navegadorFotos: fotosFalsas(1600, 1200, { falha: true }).nav });
    await escolher(arquivoFoto());
    expect((await screen.findByRole("alert")).textContent).toMatch(/Não foi possível abrir a foto/);
    expect(m.aoFechar).not.toHaveBeenCalled();
  });

  it("a foto é preparada com até 2048 px no lado maior (R17), sem reduzir a de 1600 px", async () => {
    const grande = fotosFalsas(4000, 3000);
    montar({ navegadorFotos: grande.nav });
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    expect(grande.pedidos[0]).toEqual({ largura: 2048, altura: 1536 });
    cleanup();
    const media = fotosFalsas();
    montar({ navegadorFotos: media.nav });
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    expect(media.pedidos[0]).toEqual({ largura: 1600, altura: 1200 });
  });

  it("vídeo: extrai até 6 quadros e o usuário escolhe um", async () => {
    const v = videoFalso(12);
    montar({ navegadorVideo: v.nav });
    await escolher(new File([new Uint8Array(16)], "volta.mp4", { type: "video/mp4" }));
    await screen.findByRole("heading", { name: /1\. Escolha um quadro do vídeo/ });
    const botoes = screen.getAllByRole("button", { name: /Quadro em/ });
    expect(botoes).toHaveLength(6);
    expect(v.instantes).toEqual([1, 3, 5, 7, 9, 11]);
    expect(urls.criadas).toHaveLength(6);
    await fireEvent.click(botoes[2]!);
    await screen.findByRole("heading", { name: /2\. Marque/ });
    // As URLs dos outros 5 quadros são revogadas; a do escolhido continua valendo.
    expect(urls.revogadas).toHaveLength(5);
    expect(urls.revogadas).not.toContain("blob:http://localhost/3");
    expect(screen.getByAltText(/Foto escolhida/).getAttribute("src")).toBe("blob:http://localhost/3");
  });

  it("vídeo longo demais é recusado com orientação", async () => {
    montar({ navegadorVideo: videoFalso(120).nav });
    await escolher(new File([new Uint8Array(16)], "longo.mp4", { type: "video/mp4" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/limite é de 60 segundos/);
  });
});

describe("MovelNaFoto: passo 2, os cantos e as medidas", () => {
  it("mostra a instrução e os 4 cantos numerados, com alvo de toque de 44 px e tecla de ajuste", async () => {
    montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque os 4 cantos no chão/ });
    expect(screen.getByText(/^Toque nos 4 cantos de um retângulo no chão, em volta:/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Marque o canto 1 de 4.");
    await tocarFoto(CANTOS_FOTO[0]!);
    const c1 = screen.getByRole("button", { name: /^Canto 1\./ });
    expect(c1.textContent).toBe("1");
    expect(parseFloat(c1.style.left)).toBeCloseTo((CANTOS_FOTO[0]![0] / IMG.largura) * 100, 3);
    expect(c1.parentElement!.style.getPropertyValue("--alvo")).toBe("44px");
    await marcarTodosMenosPrimeiro();
    expect(screen.getAllByRole("button", { name: /^Canto \d\./ })).toHaveLength(4);
    expect(screen.getByRole("status").textContent).toMatch(/Os 4 cantos estão marcados/);
  });

  async function marcarTodosMenosPrimeiro() { for (const p of CANTOS_FOTO.slice(1)) await tocarFoto(p); }

  it("arrasta um canto já marcado (pointer events) e o ajusta com as setas", async () => {
    montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    await marcarTodos();
    const moldura = screen.getByTestId("foto-marcacao");
    const canto2 = screen.getByRole("button", { name: /^Canto 2\./ });
    const antes = parseFloat(canto2.style.left);
    const de = quadro.pontoDaTela(CANTOS_FOTO[1]!);
    await fireEvent.pointerDown(canto2, { clientX: de.clientX, clientY: de.clientY, button: 0, pointerId: 7 });
    await fireEvent.pointerMove(moldura, { clientX: de.clientX + 40, clientY: de.clientY + 20, pointerId: 7 });
    expect(parseFloat(screen.getByRole("button", { name: /^Canto 2\./ }).style.left)).toBeGreaterThan(antes);   // 40 px a mais de 800 = +5%
    expect(parseFloat(screen.getByRole("button", { name: /^Canto 2\./ }).style.left) - antes).toBeCloseTo(5, 3);
    await fireEvent.pointerUp(moldura, { pointerId: 7 });
    // Solto o dedo, mover o ponteiro não arrasta mais.
    await fireEvent.pointerMove(moldura, { clientX: 0, clientY: 0, pointerId: 7 });
    expect(parseFloat(screen.getByRole("button", { name: /^Canto 2\./ }).style.left) - antes).toBeCloseTo(5, 3);

    const depois = parseFloat(screen.getByRole("button", { name: /^Canto 2\./ }).style.left);
    await fireEvent.keyDown(screen.getByRole("button", { name: /^Canto 2\./ }), { key: "ArrowRight", shiftKey: true });
    expect(parseFloat(screen.getByRole("button", { name: /^Canto 2\./ }).style.left) - depois).toBeCloseTo((10 / IMG.largura) * 100, 3);
  });

  it("com os 4 cantos marcados, tocar de novo move o canto mais próximo (não cria um quinto)", async () => {
    montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    await marcarTodos();
    await tocarFoto([CANTOS_FOTO[2]![0] - 30, CANTOS_FOTO[2]![1] + 10]);
    expect(screen.getAllByRole("button", { name: /^Canto \d\./ })).toHaveLength(4);
    const c3 = screen.getByRole("button", { name: /^Canto 3\./ });
    expect(parseFloat(c3.style.left)).toBeCloseTo(((CANTOS_FOTO[2]![0] - 30) / IMG.largura) * 100, 3);
  });

  it("desfazer e limpar cantos; Calcular só liga com 4 cantos e as duas medidas", async () => {
    montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    const calcular = screen.getByRole("button", { name: "Calcular" }) as HTMLButtonElement;
    expect(calcular.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Desfazer último canto" }) as HTMLButtonElement).disabled).toBe(true);
    await marcarTodos();
    expect(calcular.disabled).toBe(true);   // faltam as medidas
    await preencher();
    expect(calcular.disabled).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: "Desfazer último canto" }));
    expect(screen.getAllByRole("button", { name: /^Canto \d\./ })).toHaveLength(3);
    expect(calcular.disabled).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Limpar cantos" }));
    expect(screen.queryAllByRole("button", { name: /^Canto \d\./ })).toHaveLength(0);
  });

  it("os campos são Largura (1→2) e Profundidade (2→3) em mm", async () => {
    montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    expect(screen.getByLabelText("Largura, do canto 1 ao 2 (mm)")).toBeTruthy();
    expect(screen.getByLabelText("Profundidade, do canto 2 ao 3 (mm)")).toBeTruthy();
  });

  it("medida fora da faixa: a mensagem aparece e nada é desenhado; chão de frente: orientação", async () => {
    const m = montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    await marcarTodos();
    await preencher("100", PROFUNDIDADE);
    await fireEvent.click(screen.getByRole("button", { name: "Calcular" }));
    expect((await screen.findByRole("alert")).textContent).toBe("A largura deve ficar entre 200 mm e 20.000 mm.");
    expect(campos().largura.getAttribute("aria-invalid")).toBe("true");
    expect(m.comp.criar).not.toHaveBeenCalled();

    // Quatro cantos sem perspectiva: a câmera não é calculável.
    await fireEvent.click(screen.getByRole("button", { name: "Limpar cantos" }));
    for (const p of [[400, 300], [1200, 300], [1200, 900], [400, 900]] as Ponto2[]) await tocarFoto(p);
    await preencher("2000", "1500");
    await fireEvent.click(screen.getByRole("button", { name: "Calcular" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(MENSAGEM_DEGENERADA));
    expect(screen.queryByRole("heading", { name: /3\. Posicione/ })).toBeNull();
  });

  it("Trocar foto volta ao passo 1 e revoga a URL da foto", async () => {
    montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    await fireEvent.click(screen.getByRole("button", { name: "Trocar foto" }));
    await screen.findByRole("heading", { name: /1\. Escolha a foto/ });
    expect(urls.revogadas).toEqual(["blob:http://localhost/1"]);
  });
});

describe("MovelNaFoto: passo 3, o móvel sobre a foto", () => {
  it("monta o desenho com a câmera estimada e o móvel no centro do retângulo", async () => {
    const m = montar();
    await ateComposicao();
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalledTimes(1));
    const [canvas, entrada] = m.comp.criar.mock.calls[0]!;
    expect(canvas.tagName).toBe("CANVAS");
    expect(canvas.width).toBe(IMG.largura);
    expect(canvas.height).toBe(IMG.altura);
    expect(entrada.largura).toBe(IMG.largura);
    expect(entrada.altura).toBe(IMG.altura);
    expect(entrada.camera.aspecto).toBeCloseTo(IMG.largura / IMG.altura, 9);
    expect(entrada.camera.fovVerticalGraus).toBeCloseTo((2 * Math.atan(IMG.altura / 2 / F) * 180) / Math.PI, 3);
    expect(entrada.cena.malhas.length).toBeGreaterThan(0);
    expect(entrada.cena.materiais.length).toBeGreaterThan(0);
    const pose = m.comp.ref.definirPose.mock.calls.at(-1)![0];
    expect(pose.xMm).toBeCloseTo(1000, 3);
    expect(pose.zMm).toBeCloseTo(1500, 3);
    expect(pose.giroGraus).toBe(0);
  });

  it("o desenho (three.js) é pedido quando o diálogo abre, uma vez só", async () => {
    const m = montar();
    await waitFor(() => expect(m.comp.carregar).toHaveBeenCalledTimes(1));
    expect(m.comp.criar).not.toHaveBeenCalled();
    await ateComposicao();
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalledTimes(1));
    expect(m.comp.carregar).toHaveBeenCalledTimes(1);
  });

  it("botões de giro: 90° e 5°, para os dois lados", async () => {
    const m = montar();
    await ateComposicao();
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalled());
    const giro = () => m.comp.ref.definirPose.mock.calls.at(-1)![0].giroGraus;
    await fireEvent.click(screen.getByRole("button", { name: "Girar 90 graus para a esquerda" }));
    await waitFor(() => expect(giro()).toBe(90));
    await fireEvent.click(screen.getByRole("button", { name: "Girar 5 graus para a direita" }));
    await waitFor(() => expect(giro()).toBe(85));
    await fireEvent.click(screen.getByRole("button", { name: "Girar 5 graus para a esquerda" }));
    await waitFor(() => expect(giro()).toBe(90));
    await fireEvent.click(screen.getByRole("button", { name: "Girar 90 graus para a direita" }));
    await waitFor(() => expect(giro()).toBe(0));
  });

  it("arrastar o móvel pelo chão move a pose pela homografia; as setas também", async () => {
    const m = montar();
    await ateComposicao();
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalled());
    const canvas = screen.getByTestId("canvas-movel-na-foto");
    const ultima = () => m.comp.ref.definirPose.mock.calls.at(-1)![0];
    const cal = calibrarFoto(IMG, CANTOS_FOTO, { a: 2000, b: 3000 });
    if (!cal.ok) throw new Error("falhou");
    const [u, v] = projetar(cal.camera, [1000, 0, 1500]);
    const de = quadro.pontoDaTela([u, v]);
    const para = quadro.pontoDaTela([u + 100, v]);
    await fireEvent.pointerDown(canvas, { ...de, button: 0, pointerId: 3 });
    await fireEvent.pointerMove(canvas, { ...para, pointerId: 3 });
    const esperado = toqueParaChao(cal.camera, [u + 100, v])!;
    expect(esperado[1]).not.toBeCloseTo(1500, 0);   // o gesto lateral mexe em Z neste mundo (X é a profundidade)
    await waitFor(() => expect(ultima().zMm).toBeCloseTo(esperado[1], 2));
    expect(ultima().xMm).toBeCloseTo(esperado[0], 2);
    await fireEvent.pointerUp(canvas, { pointerId: 3 });
    const solto = ultima();
    await fireEvent.pointerMove(canvas, { ...de, pointerId: 3 });
    expect(ultima()).toBe(solto);

    const antes = ultima();
    await fireEvent.keyDown(canvas, { key: "ArrowRight" });
    const novo = deslocarNaTela(cal.camera, antes, 10, 0)!;
    expect(novo.zMm).not.toBeCloseTo(antes.zMm, 1);
    await waitFor(() => expect(ultima().zMm).toBeCloseTo(novo.zMm, 2));
    expect(ultima().xMm).toBeCloseTo(novo.xMm, 2);
  });

  it("toque acima do horizonte (sem chão) não arrasta nada; abaixo dele, arrasta", async () => {
    const m = montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    for (const p of CANTOS_RASOS) await tocarFoto(p);
    await preencher("4000", "3000");
    await fireEvent.click(screen.getByRole("button", { name: "Calcular" }));
    await screen.findByRole("heading", { name: /3\. Posicione/ });
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalled());
    const canvas = screen.getByTestId("canvas-movel-na-foto");
    const chamadas = m.comp.ref.definirPose.mock.calls.length;
    await fireEvent.pointerDown(canvas, { ...quadro.pontoDaTela([800, 150]), button: 0, pointerId: 4 });   // acima do horizonte (v ≈ 417)
    await fireEvent.pointerMove(canvas, { ...quadro.pontoDaTela([850, 120]), pointerId: 4 });
    await fireEvent.pointerUp(canvas, { pointerId: 4 });
    expect(m.comp.ref.definirPose.mock.calls.length).toBe(chamadas);
    await fireEvent.pointerDown(canvas, { ...quadro.pontoDaTela([800, 800]), button: 0, pointerId: 5 });
    await fireEvent.pointerMove(canvas, { ...quadro.pontoDaTela([900, 800]), pointerId: 5 });
    await waitFor(() => expect(m.comp.ref.definirPose.mock.calls.length).toBeGreaterThan(chamadas));
    await fireEvent.pointerUp(canvas, { pointerId: 5 });
  });

  it("Salvar imagem: gera o PNG com a foto, o nome da marcenaria e a frase (R23) e baixa movel-na-foto.png", async () => {
    const nomes: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { nomes.push(this.download); });
    const m = montar({ nomeMarcenaria: "Marcenaria Silva" });
    await ateComposicao();
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalled());
    const salvar = screen.getByRole("button", { name: "Salvar imagem" }) as HTMLButtonElement;
    await waitFor(() => expect(salvar.disabled).toBe(false));
    await fireEvent.click(salvar);
    await waitFor(() => expect(nomes).toEqual(["movel-na-foto.png"]));
    const [foto, linhas] = m.comp.ref.gerarPng.mock.calls[0] as unknown as [HTMLImageElement, string[]];
    expect(foto.tagName).toBe("IMG");
    expect(linhas).toEqual(["Marcenaria Silva", "Simulação. Medidas conferidas na obra."]);
  });

  it("com medidas estimadas a frase muda, e sem nome da marcenaria só a frase aparece", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const m = montar({ medidasEstimadas: true });
    await ateComposicao();
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalled());
    const salvar = screen.getByRole("button", { name: "Salvar imagem" }) as HTMLButtonElement;
    await waitFor(() => expect(salvar.disabled).toBe(false));
    await fireEvent.click(salvar);
    await waitFor(() => expect(m.comp.ref.gerarPng).toHaveBeenCalled());
    expect((m.comp.ref.gerarPng.mock.calls[0] as unknown as [unknown, string[]])[1]).toEqual(["Simulação com medidas estimadas por fotos."]);
  });

  it("falha ao gerar o PNG: mensagem, sem download", async () => {
    const nomes: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { nomes.push(this.download); });
    const m = montar();
    m.comp.ref.gerarPng.mockResolvedValueOnce(null as unknown as Blob);
    await ateComposicao();
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalled());
    const salvar = screen.getByRole("button", { name: "Salvar imagem" }) as HTMLButtonElement;
    await waitFor(() => expect(salvar.disabled).toBe(false));
    await fireEvent.click(salvar);
    expect((await screen.findByRole("alert")).textContent).toBe("Não foi possível gerar a imagem. Tente novamente.");
    expect(nomes).toEqual([]);
  });

  it("Compartilhar só aparece quando o aparelho compartilha arquivos, e envia movel-na-foto.png", async () => {
    const m = montar();
    await ateComposicao();
    expect(screen.queryByRole("button", { name: "Compartilhar" })).toBeNull();
    cleanup();

    const share = vi.fn(async () => {});
    const m2 = montar({ compartilhar: { share, canShare: () => true } });
    await ateComposicao();
    await waitFor(() => expect(m2.comp.criar).toHaveBeenCalled());
    const botao = screen.getByRole("button", { name: "Compartilhar" }) as HTMLButtonElement;
    await waitFor(() => expect(botao.disabled).toBe(false));
    await fireEvent.click(botao);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const dados = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(dados.files?.[0]?.name).toBe("movel-na-foto.png");
    expect(m.comp.criar).toHaveBeenCalledTimes(1);
  });

  it("câmera imprecisa: avisa, mas deixa posicionar", async () => {
    const torta = CANTOS_FOTO.map((p, i) => (i === 2 ? [p[0] + 120, p[1] - 90] : p)) as Ponto2[];
    const m = montar();
    await escolher(arquivoFoto());
    await screen.findByRole("heading", { name: /2\. Marque/ });
    for (const p of torta) await tocarFoto(p);
    await preencher();
    await fireEvent.click(screen.getByRole("button", { name: "Calcular" }));
    expect((await screen.findByTestId("aviso-marcacao-imprecisa")).textContent).toBe(MENSAGEM_IMPRECISA);
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalled());
  });

  it("Refazer marcação volta aos cantos (mantidos), destrói o desenho e permite calcular de novo", async () => {
    const m = montar();
    await ateComposicao();
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalledTimes(1));
    await fireEvent.click(screen.getByRole("button", { name: "Refazer marcação" }));
    await screen.findByRole("heading", { name: /2\. Marque/ });
    expect(m.comp.ref.destruir).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("button", { name: /^Canto \d\./ })).toHaveLength(4);
    expect(campos().largura.value).toBe(LARGURA);
    await fireEvent.click(screen.getByRole("button", { name: "Calcular" }));
    await screen.findByRole("heading", { name: /3\. Posicione/ });
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalledTimes(2));
  });

  it("sem WebGL: a mensagem aparece e o diálogo continua utilizável", async () => {
    const m = montar();
    m.comp.criar.mockImplementation(() => { throw new Error("sem webgl"); });
    await ateComposicao();
    expect((await screen.findByRole("alert")).textContent).toMatch(/WebGL/);
    expect((screen.getByRole("button", { name: "Salvar imagem" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Refazer marcação" })).toBeTruthy();
  });

  it("falha ao carregar o desenho: mensagem de conexão", async () => {
    const m = montar({ carregarComposicao: async () => { throw new Error("chunk ausente"); } });
    void m;
    await ateComposicao();
    expect((await screen.findByRole("alert")).textContent).toMatch(/Não foi possível carregar o desenho agora/);
  });

  it("ao fechar, o desenho é destruído e as URLs, revogadas", async () => {
    const m = montar();
    await ateComposicao();
    await waitFor(() => expect(m.comp.criar).toHaveBeenCalled());
    await fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    cleanup();
    expect(m.comp.ref.destruir).toHaveBeenCalled();
    expect(urls.revogadas).toContain("blob:http://localhost/1");
  });
});

// ---------- botões: editor e proposta ----------

describe("botão no editor (Palco)", () => {
  let n = 0;
  async function editor() {
    let k = 0;
    const ed = criarEditor({ armazem: await abrirArmazem(`movel-na-foto-${++n}`), calcular: async (p) => calcularResumo(p), gerarId: () => `e${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
    await ed.iniciar();
    await new Promise((r) => setTimeout(r, 10));
    return ed;
  }
  const botao = () => screen.getByRole("button", { name: "Móvel na foto" }) as HTMLButtonElement;
  const carregadorReal = () => vi.fn(async () => ({ default: MovelNaFoto }));

  it("fica ao lado de “Ver no meu espaço”, e o diálogo só é carregado no clique (R24)", async () => {
    const ed = await editor();
    const carregar = carregadorReal();
    render(Palco, { editor: ed, tema: "claro", carregarMovelNaFoto: carregar });
    expect(carregar).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(botao().disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Ver no meu espaço" }).parentElement!.nextElementSibling!.contains(botao())).toBe(true);
    await fireEvent.click(botao());
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    expect(carregar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("group", { name: /O que mostrar/ })).toBeNull();
    expect(screen.getByText(/Projeto inteiro\./)).toBeTruthy();
  });

  it("com módulo selecionado: pergunta “Projeto inteiro” ou “Só este módulo”", async () => {
    const ed = await editor();
    ed.selecionar(ed.projeto.modules[1]!.id);
    const carregar = carregadorReal();
    render(Palco, { editor: ed, tema: "claro", carregarMovelNaFoto: carregar });
    await fireEvent.click(botao());
    const grupo = await screen.findByRole("group", { name: "O que mostrar na foto" });
    expect(carregar).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    await fireEvent.click(within(grupo).getByRole("button", { name: "Só este módulo" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    expect(carregar).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Só o módulo escolhido/)).toBeTruthy();
  });

  it("projeto sem módulos: desabilitado, com title explicando", async () => {
    const ed = await editor();
    ed.novoProjeto({ base: "vazio" });
    await new Promise((r) => setTimeout(r, 15));
    const carregar = carregadorReal();
    render(Palco, { editor: ed, tema: "claro", carregarMovelNaFoto: carregar });
    expect(botao().disabled).toBe(true);
    expect(botao().title).toBe(MENSAGEM_PROJETO_VAZIO);
  });

  it("ao fechar o diálogo, o foco volta ao botão; falha ao carregar mostra aviso", async () => {
    const ed = await editor();
    const { unmount } = render(Palco, { editor: ed, tema: "claro", carregarMovelNaFoto: carregadorReal() });
    await fireEvent.click(botao());
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    await fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(botao());
    unmount();

    render(Palco, { editor: ed, tema: "claro", carregarMovelNaFoto: async () => { throw new Error("chunk ausente"); } });
    await fireEvent.click(botao());
    expect((await screen.findByRole("alert")).textContent).toMatch(/Não foi possível abrir o “Móvel na foto” agora/);
  });

  it("entrega ao diálogo o retrato do projeto, as medidas estimadas e o nome da marcenaria", async () => {
    const ed = await editor();
    expect(ed.alterarAmbiente({ medidasEstimadas: true }).ok).toBe(true);
    render(Palco, { editor: ed, tema: "claro", nomeEmpresa: "  Marcenaria Silva ", carregarMovelNaFoto: async () => ({ default: MovelNaFotoFalso as unknown as typeof MovelNaFoto }) });
    await fireEvent.click(botao());
    const dados = JSON.parse((await screen.findByTestId("props-falso")).textContent!);
    expect(dados).toMatchObject({ modulos: ed.projeto.modules.length, medidasEstimadas: true, nomeMarcenaria: "Marcenaria Silva" });
    expect(dados.moduloId).toBeNull();
  });
});

describe("botão na proposta pública", () => {
  const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
  function visao(over: Partial<VisaoCliente["cena"]> = {}, empresa: VisaoCliente["empresa"] = { nome: "Marcenaria Silva", telefone: null, email: null, documento: null, cor: null, logo: false }): VisaoCliente {
    return {
      empresa,
      projeto: "Cozinha Silva", cliente: "Maria Silva", versao: 2, status: "enviado",
      emitidoEmMs: Date.UTC(2026, 10, 1, 12), validoAteMs: Date.UTC(2026, 10, 16, 12),
      modulos: [{ id: "m1", nome: "Balcão pia", tipo: "balcao", w: 800, h: 720, d: 560, valor: 185_050 }],
      total: 1_234_567, vista: 1_172_839, parcela: 123_457, parcelas: 10, descontoVista: 5, prazoDias: 30, garantiaMeses: 12,
      cena: {
        ambiente: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" },
        modulos: [balcao({ id: "m1" })],
        materiais: { "DTX-BRD": { cor: "#f2f2f0", tex: "liso" }, "DTX-HAN": { cor: "#a07040", tex: "madeira" } },
        ...over,
      },
    } as VisaoCliente;
  }
  const abrir = (v: VisaoCliente, carregarMovelNaFoto: () => Promise<{ default: typeof MovelNaFoto }>) => {
    const f = vi.fn(async () => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    return render(PaginaProposta, { token: TOKEN, api: criarApiPropostaPublica(f), carregarCena: async () => ({ Cena: class { atualizar() {} destruir() {} } as never }), carregarMovelNaFoto });
  };
  const falso = async () => ({ default: MovelNaFotoFalso as unknown as typeof MovelNaFoto });

  it("o botão fica ao lado de “Ver no meu espaço” e só carrega o diálogo no clique", async () => {
    const carregar = vi.fn(falso);
    abrir(visao(), carregar);
    const ver = await screen.findByRole("button", { name: "Ver no meu espaço" });
    const foto = screen.getByRole("button", { name: "Móvel na foto" });
    expect(ver.parentElement).toBe(foto.parentElement);
    expect(carregar).not.toHaveBeenCalled();
    await fireEvent.click(foto);
    await screen.findByTestId("props-falso");
    expect(carregar).toHaveBeenCalledTimes(1);
  });

  it("usa a cena da versão emitida, as cores de cena.materiais e o nome da empresa da proposta", async () => {
    abrir(visao({}), vi.fn(falso));
    await fireEvent.click(await screen.findByRole("button", { name: "Móvel na foto" }));
    const dados = JSON.parse((await screen.findByTestId("props-falso")).textContent!);
    expect(dados).toMatchObject({ modulos: 1, medidasEstimadas: false, nomeMarcenaria: "Marcenaria Silva", corBranco: { cor: "#f2f2f0", tex: "liso" }, corDesconhecida: null });
  });

  it("proposta com medidas estimadas e sem empresa: a frase muda e o nome fica de fora", async () => {
    abrir(visao({ ambiente: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira", medidasEstimadas: true } }, null as unknown as VisaoCliente["empresa"]), vi.fn(falso));
    await fireEvent.click(await screen.findByRole("button", { name: "Móvel na foto" }));
    const dados = JSON.parse((await screen.findByTestId("props-falso")).textContent!);
    expect(dados).toMatchObject({ medidasEstimadas: true, nomeMarcenaria: null });
  });

  it("proposta sem módulos: botão desabilitado", async () => {
    abrir(visao({ modulos: [] }), vi.fn(falso));
    expect(((await screen.findByRole("button", { name: "Móvel na foto" })) as HTMLButtonElement).disabled).toBe(true);
  });

  it("falha ao carregar o diálogo: aviso, e o botão continua", async () => {
    abrir(visao(), async () => { throw new Error("chunk ausente"); });
    await fireEvent.click(await screen.findByRole("button", { name: "Móvel na foto" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Não foi possível abrir o “Móvel na foto” agora/);
  });

  it("ao fechar, o foco volta ao botão", async () => {
    abrir(visao(), vi.fn(falso));
    const botao = await screen.findByRole("button", { name: "Móvel na foto" });
    await fireEvent.click(botao);
    await fireEvent.click(await screen.findByRole("button", { name: "Fechar falso" }));
    await waitFor(() => expect(screen.queryByTestId("props-falso")).toBeNull());
    expect(document.activeElement).toBe(botao);
  });
});
