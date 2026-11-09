// Arrastar módulos no piso: limites do ambiente com rotação, grade de 10 mm, um único passo de desfazer.
import { describe, expect, it, vi } from "vitest";
import { ControleArraste, pegada, posicaoArrastada } from "../src/viewer/arrastar";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";

const sala = { w: 3000, d: 2500 };
const balcao = { id: "m1", x: 500, z: 0, w: 800, d: 560, rot: 0 };

describe("posicaoArrastada", () => {
  it("aplica o deslocamento do ponteiro e alinha à grade de 10 mm", () => {
    expect(posicaoArrastada(balcao, { x: 900, z: 280 }, { x: 1234, z: 403 }, sala)).toEqual({ x: 830, z: 120 });
  });

  it("não sai do ambiente: para nas paredes", () => {
    expect(posicaoArrastada(balcao, { x: 0, z: 0 }, { x: -5000, z: -5000 }, sala)).toEqual({ x: 0, z: 0 });
    expect(posicaoArrastada(balcao, { x: 0, z: 0 }, { x: 9000, z: 9000 }, sala)).toEqual({ x: 2200, z: 1940 });
  });

  it("girado 90°: a pegada troca largura e profundidade nos limites", () => {
    const girado = { ...balcao, rot: 90 };
    expect(pegada(girado)).toEqual({ ex: 560, ez: 800 });
    // centro X mínimo = 280 (meia profundidade) → canto x = 280 − 400 = −120 (o corpo girado começa na parede)
    expect(posicaoArrastada(girado, { x: 0, z: 0 }, { x: -9000, z: -9000 }, sala)).toEqual({ x: -120, z: 120 });
    expect(pegada({ ...balcao, rot: 270 })).toEqual({ ex: 560, ez: 800 });
    expect(pegada({ ...balcao, rot: 180 })).toEqual({ ex: 800, ez: 560 });
  });

  it("módulo maior que o ambiente num eixo fica centralizado nele", () => {
    const enorme = { ...balcao, w: 4000 };
    expect(posicaoArrastada(enorme, { x: 0, z: 0 }, { x: 700, z: 0 }, sala).x).toBe(-500);
  });

  it("propriedade: para qualquer arraste, a pegada continua dentro do ambiente e na grade", () => {
    for (let i = 0; i < 500; i++) {
      const rot = [0, 90, 180, 270][i % 4]!;
      const m = { id: "m", x: (i * 37) % 2000, z: (i * 53) % 1500, w: 300 + (i % 9) * 100, d: 300 + (i % 5) * 80, rot };
      const p = posicaoArrastada(m, { x: 0, z: 0 }, { x: Math.sin(i) * 6000, z: Math.cos(i) * 6000 }, sala);
      const { ex, ez } = pegada(m);
      const cx = p.x + m.w / 2, cz = p.z + m.d / 2;
      expect(cx - ex / 2).toBeGreaterThanOrEqual(-0.5);
      expect(cx + ex / 2).toBeLessThanOrEqual(sala.w + 0.5);
      expect(cz - ez / 2).toBeGreaterThanOrEqual(-0.5);
      expect(cz + ez / 2).toBeLessThanOrEqual(sala.d + 0.5);
      expect(Number.isInteger(p.x) && Number.isInteger(p.z)).toBe(true);
    }
  });
});

describe("ControleArraste", () => {
  it("mover só desenha; terminar devolve UMA alteração", () => {
    const c = new ControleArraste();
    c.iniciar(balcao, { x: 900, z: 280 });
    expect(c.arrastando).toBe(true);
    c.mover({ x: 1000, z: 280 }, sala);
    c.mover({ x: 1100, z: 380 }, sala);
    expect(c.terminar()).toEqual({ id: "m1", x: 700, z: 100 });
    expect(c.arrastando).toBe(false);
  });

  it("soltar sem sair do lugar (ou abaixo da grade) não grava nada", () => {
    const c = new ControleArraste();
    c.iniciar(balcao, { x: 900, z: 280 });
    c.mover({ x: 903, z: 282 }, sala);
    expect(c.terminar()).toBeNull();
  });

  it("cancelar (Esc) devolve o módulo original e não grava", () => {
    const c = new ControleArraste();
    c.iniciar(balcao, { x: 900, z: 280 });
    c.mover({ x: 1500, z: 900 }, sala);
    expect(c.cancelar()).toEqual(balcao);
    expect(c.terminar()).toBeNull();
  });
});

describe("integração com o editor", () => {
  it("o arraste vira um único comando: um Ctrl+Z volta à posição original", async () => {
    let k = 0;
    const ed = criarEditor({ armazem: await abrirArmazem(`arrastar-${Math.random()}`), calcular: async (p, c) => calcularResumo(p, c), gerarId: () => `a${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
    await ed.iniciar();
    const m = ed.projeto.modules[0]!;
    const original = { x: m.x, z: m.z };
    const c = new ControleArraste();
    c.iniciar({ id: m.id, x: m.x, z: m.z, w: m.w, d: m.d, rot: m.rot }, { x: 0, z: 0 });
    for (let i = 1; i <= 20; i++) c.mover({ x: i * 15, z: i * 4 }, ed.projeto.room);
    const r = c.terminar()!;
    expect(ed.alterarModulo(r.id, { x: r.x, z: r.z }).ok).toBe(true);
    expect(ed.projeto.modules[0]).toMatchObject({ x: r.x, z: r.z });
    ed.desfazer();
    expect(ed.projeto.modules[0]).toMatchObject(original);
    await vi.waitFor(() => expect(ed.resultado).not.toBeNull());
  });
});
