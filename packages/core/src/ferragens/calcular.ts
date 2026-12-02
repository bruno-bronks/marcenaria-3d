import type { Modulo, Peca, Ref } from "../tipos";

/** Ferragens automáticas: o módulo não tem campo para elas, o gerador as acrescenta (SPEC-001 R14; SPEC-006 R22). */
export const FERRAGENS_AUTOMATICAS = { pe: "GEN-PE-100", suportePrateleira: "GEN-SUP-PRAT", minifix: "HAF-MINIFIX" } as const;
const F = FERRAGENS_AUTOMATICAS;

/** Ferragens de um módulo (protótipo: hardwareFor). SPEC-001 R14. */
export function calcularFerragens(m: Modulo, pecas: readonly Peca[]): Record<Ref, number> {
  const hw: Record<Ref, number> = {};
  const add = (ref: Ref, q: number) => { if (ref && q > 0) hw[ref] = (hw[ref] || 0) + q; };
  const caixa = !m.panel && !m.top;
  pecas.forEach((p) => {
    if (p.door) add(m.hinge, p.ops.filter((o) => o.auto).length);
    if (p.handle) add(m.handle, 1);
  });
  if (caixa) add(m.slide, m.drawers | 0);
  if (m.feet) add(F.pe, m.w > 900 ? 6 : 4);
  add(F.suportePrateleira, pecas.filter((p) => p.shelf).length * 4);
  if (caixa) add(F.minifix, 8 + (m.div | 0) * 4 + (m.drawers && m.doors ? 4 : 0));
  return hw;
}
