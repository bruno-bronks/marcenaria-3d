// Geradores fast-check espelhando os limites da SPEC-001 §3.
import fc from "fast-check";
import { criarModulo, validarModulo, type Modulo, type TipoModulo } from "../src/index";

const TIPOS: TipoModulo[] = ["balcao", "aereo", "gaveteiro", "torre", "estante", "nicho", "painel", "tampo"];

/** Módulo qualquer dentro das faixas; nem sempre válido (use `arbModuloValido`). */
export const arbModuloBruto: fc.Arbitrary<Modulo> = fc
  .record({
    type: fc.constantFrom(...TIPOS),
    t: fc.constantFrom(15, 18, 25),
    w: fc.integer({ min: 150, max: 3000 }),
    h: fc.integer({ min: 18, max: 2750 }),
    d: fc.integer({ min: 18, max: 1200 }),
    doors: fc.integer({ min: 0, max: 6 }),
    drawers: fc.integer({ min: 0, max: 8 }),
    shelves: fc.integer({ min: 0, max: 12 }),
    div: fc.integer({ min: 0, max: 6 }),
    drawerPos: fc.constantFrom("topo" as const, "base" as const),
  })
  .map(({ type, ...over }) => {
    let n = 0;
    return criarModulo(type, over, () => `m${++n}`);
  });

export const arbModuloValido: fc.Arbitrary<Modulo> = arbModuloBruto.filter((m) => validarModulo(m).length === 0);
