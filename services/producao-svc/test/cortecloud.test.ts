// SPEC-005 v1.6: células seguras para colar no CorteCloud.
import { describe, expect, it } from "vitest";
import { COLUNAS_CORTECLOUD, celula } from "../src/exportadores/cortecloud";

describe("CorteCloud", () => {
  it("11 colunas na ordem do modelo oficial", () => {
    expect(COLUNAS_CORTECLOUD).toEqual(["Quantidade", "Comprimento", "Largura", "Função", "Fita C1", "Fita C2", "Fita L1", "Fita L2", "Material", "Complemento", "Girar"]);
  });
  it("TAB, quebra e aspas viram espaço; fórmula no início é neutralizada", () => {
    expect(celula("Porta\t1\r\n\"x\"")).toBe("Porta 1 x");
    expect(celula("=SOMA(A1)")).toBe("'=SOMA(A1)");
    expect(celula("-1")).toBe("'-1");
    expect(celula("Lateral")).toBe("Lateral");
  });
});
