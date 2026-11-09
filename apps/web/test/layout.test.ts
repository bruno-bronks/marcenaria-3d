// Tarefa 5 (parte pura): peça → caixa 3D, com a mesma geometria do rebuildScene do protótipo.
import { describe, expect, it } from "vitest";
import { criarModulo, gerarPecas } from "@esquadro/core";
import { layoutModulo, poseDaPeca } from "../src/viewer/layout";

const id = () => "m1";
const perto = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));

describe("layoutModulo", () => {
  const m = criarModulo("balcao", { x: 450, z: 0 }, id);   // 800 × 720 × 560, y = 100
  const L = layoutModulo(m, gerarPecas(m));

  it("grupo do módulo no centro da base, em metros, girado em Y", () => {
    perto(L.posicao, [0.45 + 0.4, 0.1, 0.28]);
    expect(L.rotY).toBeCloseTo(0, 12);
    const g = layoutModulo({ ...m, rot: 90 }, gerarPecas(m));
    expect(g.rotY).toBeCloseTo(-Math.PI / 2, 12);
  });

  it("caixa de cada peça em metros, centrada (relativa ao centro da base do módulo)", () => {
    const lat = L.pecas.find((p) => p.key === "lat-e")!;
    perto(lat.tamanho, [0.018, 0.72, 0.554]);
    perto(lat.base, [0.009 - 0.4, 0.36, 0.006 + 0.277 - 0.28]);
  });

  it("vetor de explosão: frente avança 0,25 m; fundo recua 0,25 m", () => {
    const fundo = L.pecas.find((p) => p.key === "fundo")!;
    const porta = L.pecas.find((p) => p.key === "pt-0")!;
    expect(fundo.dir[2]).toBeCloseTo((3 - 280) / 1000 - 0.25, 9);
    expect(porta.dir[2]).toBeGreaterThan(0.25);
  });

  it("porta gira num pivô na lateral da dobradiça", () => {
    const p0 = L.pecas.find((p) => p.key === "pt-0")!;   // abre à esquerda
    const p1 = L.pecas.find((p) => p.key === "pt-1")!;   // abre à direita
    expect(p0.porta).toEqual({ esquerda: true });
    perto(p0.base, [0.0015 - 0.4, 0, 0.56 - 0.28]);       // pivô na borda esquerda da porta
    perto(p0.deslocamentoMalha, [p0.tamanho[0] / 2, p0.centroY, p0.tamanho[2] / 2]);
    expect(p1.deslocamentoMalha[0]).toBeLessThan(0);
  });

  it("gaveta desliza pelo comprimento da corrediça", () => {
    const fg = L.pecas.find((p) => p.key === "fg-0")!;
    expect(fg.curso).toBeCloseTo(0.5, 9);                  // corrediça 500 mm em caixa d = 560
  });

  it("pés reguláveis nos 4 cantos (6 com largura > 900)", () => {
    expect(L.pes).toHaveLength(4);
    perto(L.pes[0]!, [0.04 - 0.4, -0.05, 0.06 - 0.28]);
    expect(layoutModulo({ ...m, w: 1000 }, gerarPecas({ ...m, w: 1000 })).pes).toHaveLength(4); // o protótipo desenha 4 (só a ferragem é 6)
  });
});

describe("poseDaPeca (explodir e abrir)", () => {
  const m = criarModulo("balcao", {}, id);
  const L = layoutModulo(m, gerarPecas(m));
  const lat = L.pecas.find((p) => p.key === "lat-e")!;
  const porta = L.pecas.find((p) => p.key === "pt-0")!;
  const gaveta = L.pecas.find((p) => p.key === "fg-0")!;

  it("sem explosão nem abertura: posição base", () => {
    expect(poseDaPeca(lat, 0, 0)).toEqual({ posicao: lat.base, rotY: 0 });
  });

  it("explosão k: base + dir × k × 1,4", () => {
    const r = poseDaPeca(lat, 0.5, 0);
    perto(r.posicao, lat.base.map((b, i) => b + lat.dir[i]! * 0.7));
  });

  it("abertura: porta gira 1,75 rad × a; gaveta avança curso × 0,75 × a", () => {
    expect(poseDaPeca(porta, 0, 1).rotY).toBeCloseTo(-1.75, 12);
    expect(poseDaPeca(gaveta, 0, 1).posicao[2]).toBeCloseTo(gaveta.base[2] + gaveta.curso * 0.75, 12);
  });
});
