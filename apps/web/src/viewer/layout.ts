// A montagem das peças (layoutModulo, poseDaPeca) mora no core desde a SPEC-008 R1: o 3D do editor e o arquivo de
// realidade aumentada saem da mesma conta. Este módulo só reexporta, para o editor não mudar de importação.
export { layoutModulo, poseDaPeca, type Vec3, type LayoutPeca, type LayoutModulo } from "@esquadro/core";
