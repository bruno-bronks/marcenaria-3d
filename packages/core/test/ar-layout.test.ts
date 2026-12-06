// SPEC-008 R1 / T-SPEC-008-05: a montagem (layoutModulo, poseDaPeca) mudou do editor para o core.
// Teste de caracterização: o resultado no core é idêntico ao que a versão do editor produzia antes da mudança.
// `caracterizacao/layout.golden.json` foi gerado com apps/web/src/viewer/layout.ts, antes de ele virar um reexport.
import { describe, expect, it } from "vitest";
import golden from "./caracterizacao/layout.golden.json";
import projetos from "./caracterizacao/projetos.golden.json";
import { gerarPecas, layoutModulo, poseDaPeca, type Projeto } from "../src/index";

/** Remove chaves com valor undefined (o JSON do golden não as contém). */
const semUndefined = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("layoutModulo e poseDaPeca no core — idênticos ao do editor (caracterização)", () => {
  it("o golden cobre os mesmos projetos de caracterização", () => {
    expect(golden.map((g) => g.nome)).toEqual(projetos.map((p) => p.nome));
  });

  for (const caso of golden) {
    it(caso.nome, () => {
      const entrada = projetos.find((p) => p.nome === caso.nome)!.entrada as unknown as Projeto;
      expect(entrada.modules.map((m) => m.id)).toEqual(caso.modulos.map((m) => m.id));
      entrada.modules.forEach((m, i) => {
        const esperado = caso.modulos[i]!;
        const L = layoutModulo(m, gerarPecas(m));
        expect(semUndefined(L)).toEqual(esperado.layout);
        expect(semUndefined(L.pecas.map((p) => ({
          key: p.key, fechada: poseDaPeca(p, 0, 0), meia: poseDaPeca(p, 0.5, 0.5), cheia: poseDaPeca(p, 1, 1),
        })))).toEqual(esperado.poses);
      });
    });
  }
});

describe("layoutModulo — casos pontuais", () => {
  const um = (projetos[0]!.entrada as unknown as Projeto).modules[0]!;

  it("módulo girado 90°: rotY = -π/2; 270°: -3π/2", () => {
    expect(layoutModulo({ ...um, rot: 90 }, gerarPecas(um)).rotY).toBeCloseTo(-Math.PI / 2, 12);
    expect(layoutModulo({ ...um, rot: 270 }, gerarPecas(um)).rotY).toBeCloseTo((-3 * Math.PI) / 2, 12);
  });

  it("sem pés não há pés; com pés são quatro e a altura é y", () => {
    expect(layoutModulo({ ...um, feet: false }, gerarPecas(um)).pes).toEqual([]);
    const L = layoutModulo({ ...um, feet: true, y: 100 }, gerarPecas(um));
    expect(L.pes).toHaveLength(4);
    expect(L.alturaPe).toBeCloseTo(0.1, 12);
  });
});
