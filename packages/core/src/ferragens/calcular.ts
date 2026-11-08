import type { Modulo, Peca, Ref } from "../tipos";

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
  if (m.feet) add("GEN-PE-100", m.w > 900 ? 6 : 4);
  add("GEN-SUP-PRAT", pecas.filter((p) => p.shelf).length * 4);
  if (caixa) add("HAF-MINIFIX", 8 + (m.div | 0) * 4 + (m.drawers && m.doors ? 4 : 0));
  return hw;
}
