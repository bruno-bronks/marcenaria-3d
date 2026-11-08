import type { Violacao } from "../tipos";
import type { Colocacao, PecaCorte, ResultadoCorte } from "./estrategia";

const nomeDe = (p: PecaCorte): string => {
  const part = p.part as { code?: unknown } | null;
  return part && typeof part === "object" && "code" in part ? String(part.code) : `${p.L}x${p.W}`;
};
const v = (invariante: string, mensagem: string): Violacao => ({ invariante, codigo: "CORTE_INVARIANTE_VIOLADA", mensagem });

/**
 * Verifica o invariante PlanoDeCorte (Notação Z, Z7–Z13) sobre qualquer resultado,
 * independentemente do algoritmo. Usado em testes e como assertion pós-cálculo da
 * estratégia otimizada (defesa em profundidade). Z14 (grupo homogêneo) é garantido
 * pelo agrupamento em `consolidar`.
 */
export function validarPlano<T>(pecas: readonly PecaCorte<T>[], r: ResultadoCorte<T>, SW: number, SH: number, kerf: number): Violacao[] {
  const out: Violacao[] = [];
  const vistas = new Map<PecaCorte<T>, number>();
  const conta = (p: PecaCorte<T>) => vistas.set(p, (vistas.get(p) ?? 0) + 1);
  r.sheets.forEach((s) => s.used.forEach((u) => conta(u.p)));
  r.over.forEach(conta);

  // Z7 — partição: cada peça exatamente uma vez, nenhuma estranha
  for (const p of pecas) if (vistas.get(p) !== 1) out.push(v("Z7", `peça ${nomeDe(p)} aparece ${vistas.get(p) ?? 0} vez(es)`));
  const conhecidas = new Set(pecas);
  for (const p of vistas.keys()) if (!conhecidas.has(p)) out.push(v("Z7", `peça estranha ${nomeDe(p)} no plano`));

  r.sheets.forEach((s, i) => {
    if (s.used.length === 0) out.push(v("Z13", `chapa ${i + 1} vazia`));
    let area = 0;
    s.used.forEach((u) => {
      const n = nomeDe(u.p);
      area += u.p.L * u.p.W;
      if (u.x < 0 || u.y < 0 || u.x + u.w > SW || u.y + u.h > SH) out.push(v("Z8", `peça ${n} fora da área útil na chapa ${i + 1}`));
      const ok = (!u.rot && u.w === u.p.L && u.h === u.p.W) || (u.rot && u.w === u.p.W && u.h === u.p.L);
      if (!ok) out.push(v("Z9", `peça ${n} com dimensões alteradas`));
      if (u.rot && !u.p.canRot) out.push(v("Z10", `peça ${n} girada contra o veio`));
    });
    if (area !== s.area) out.push(v("AREA", `área registrada da chapa ${i + 1} (${s.area}) ≠ soma das peças (${area})`));
    // Z11 — sem sobreposição, considerando a ocupação semiaberta [x, x+w+kerf) × [y, y+h+kerf)
    const sobrepoe = (a: Colocacao<T>, b: Colocacao<T>) =>
      a.x < b.x + b.w + kerf && b.x < a.x + a.w + kerf && a.y < b.y + b.h + kerf && b.y < a.y + a.h + kerf;
    for (let a = 0; a < s.used.length; a++)
      for (let b = a + 1; b < s.used.length; b++)
        if (sobrepoe(s.used[a]!, s.used[b]!)) out.push(v("Z11", `peças ${nomeDe(s.used[a]!.p)} e ${nomeDe(s.used[b]!.p)} se sobrepõem (kerf ${kerf}) na chapa ${i + 1}`));
  });

  // Z12 — sobra só quando a peça realmente não cabe numa chapa vazia
  for (const p of r.over) {
    const cabe = (p.L <= SW && p.W <= SH) || (p.canRot && p.W <= SW && p.L <= SH);
    if (cabe) out.push(v("Z12", `peça ${nomeDe(p)} na sobra, mas cabe numa chapa vazia`));
  }
  return out;
}
