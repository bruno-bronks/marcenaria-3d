import type { Modulo, Violacao } from "../tipos";
import { ehTipoModulo } from "./tipos-modulo";
import { ehUso } from "../estrutura/flecha";
import { geometria } from "../pecas/geometria";

const ESPESSURAS = [15, 18, 25];
const ROTACOES = [0, 90, 180, 270];
/** Corrediça mínima (250) + fundo (6) + folga traseira (20). */
const PROFUNDIDADE_MIN_GAVETA = 276;
const FRENTE_GAVETA_MIN = 100;
const ALTURA_PORTA_MIN = 200;
/** O caneco Ø 35 fica a 22,5 mm da borda (R9): a porta precisa de pelo menos 22,5 + 17,5 mm de largura (achado do Z35). */
const LARGURA_PORTA_MIN = 40;
const VAO_MIN = 150;

const erro = (campo: string, mensagem: string, codigo = "MODULO_PARAMETRO_INVALIDO"): Violacao => ({ campo, codigo, mensagem });
const inteiroEntre = (v: unknown, a: number, b: number) => Number.isInteger(v) && (v as number) >= a && (v as number) <= b;

/**
 * Valida um módulo contra os limites da SPEC-001 §3 (pré-condição de gerarPecas no Z).
 * Inclui as restrições descobertas pelos testes de propriedade da Fase F0.
 */
export function validarModulo(m: Modulo): Violacao[] {
  if (!ehTipoModulo(m.type)) return [erro("type", "Tipo de módulo desconhecido.", "MODULO_TIPO_DESCONHECIDO")];
  const out: Violacao[] = [];
  if (!ESPESSURAS.includes(m.t)) out.push(erro("t", "A espessura precisa ser 15, 18 ou 25 mm."));
  if (!ROTACOES.includes(m.rot)) out.push(erro("rot", "A rotação precisa ser 0, 90, 180 ou 270 graus."));
  if (!inteiroEntre(m.w, 150, 3000)) out.push(erro("w", "A largura do módulo precisa estar entre 150 e 3000 mm."));
  for (const c of ["x", "y", "z"] as const) if (!(Number.isFinite(m[c]) && m[c] >= 0)) out.push(erro(c, "A posição não pode ser negativa."));
  if (m.uso !== undefined && !ehUso(m.uso)) out.push(erro("uso", "O uso precisa ser livros, louça, roupas ou decoração."));
  if (out.length) return out;

  if (m.panel) {
    if (!inteiroEntre(m.h, 150, 2750)) out.push(erro("h", "A altura do painel precisa estar entre 150 e 2750 mm."));
    return out;
  }
  if (m.top) {
    if (!inteiroEntre(m.h, m.t, 200)) out.push(erro("h", `A altura do tampo precisa estar entre ${m.t} e 200 mm.`));
    if (!inteiroEntre(m.d, 150, 1200)) out.push(erro("d", "A profundidade do tampo precisa estar entre 150 e 1200 mm."));
    return out;
  }

  if (!inteiroEntre(m.h, 150, 2750)) out.push(erro("h", "A altura do módulo precisa estar entre 150 e 2750 mm."));
  if (!inteiroEntre(m.d, 150, 1200)) out.push(erro("d", "A profundidade do módulo precisa estar entre 150 e 1200 mm."));
  if (!inteiroEntre(m.doors, 0, 6)) out.push(erro("doors", "O número de portas precisa estar entre 0 e 6."));
  if (!inteiroEntre(m.drawers, 0, 8)) out.push(erro("drawers", "O número de gavetas precisa estar entre 0 e 8."));
  if (!inteiroEntre(m.shelves, 0, 12)) out.push(erro("shelves", "O número de prateleiras precisa estar entre 0 e 12."));
  if (!inteiroEntre(m.div, 0, 6)) out.push(erro("div", "O número de divisórias precisa estar entre 0 e 6."));
  if (out.length) return out;

  const g = geometria(m);
  if (g.nD > 0) {
    if (m.d < PROFUNDIDADE_MIN_GAVETA) out.push(erro("d", `Gavetas exigem profundidade de pelo menos ${PROFUNDIDADE_MIN_GAVETA} mm (corrediça mínima de 250 mm).`));
    // A caixa da gaveta exige w > 4t + 26 (contrafrente positiva); com w ≥ 150 e t ≤ 25 isso já vale.
    if (g.fh < FRENTE_GAVETA_MIN) out.push(erro("drawers", `Cada frente de gaveta precisa ter pelo menos ${FRENTE_GAVETA_MIN} mm de altura.`));
  }
  if (g.nP > 0 && g.doorExt - g.gap < ALTURA_PORTA_MIN) out.push(erro("doors", `A porta precisa ter pelo menos ${ALTURA_PORTA_MIN} mm de altura.`));
  if (g.nP > 0 && m.w / g.nP - g.gap < LARGURA_PORTA_MIN) out.push(erro("doors", `Cada porta precisa ter pelo menos ${LARGURA_PORTA_MIN} mm de largura (a dobradiça não cabe). Use menos portas ou um módulo mais largo.`));
  if (g.temInterior && (g.nDiv > 0 || g.nS > 0)) {
    if (g.yt - g.yb <= m.t) out.push(erro("h", "Não sobra altura interna para divisórias ou prateleiras."));
    if (g.bayW < VAO_MIN) out.push(erro("div", `Cada vão entre divisórias precisa ter pelo menos ${VAO_MIN} mm.`));
  }
  return out;
}
