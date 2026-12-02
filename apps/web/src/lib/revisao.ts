// Apresentação da revisão do projeto (F5.2, SPEC-006 R18–R19; Z39): agrupamento por severidade, ordem, selo de origem e
// mescla da lista da IA com os achados de regra. Puro (sem DOM) para ser testado à parte.
import type { AchadoRevisao, CategoriaAchado, SeveridadeAchado } from "@esquadro/core";

export const ORDEM_SEVERIDADE: readonly SeveridadeAchado[] = ["alta", "media", "baixa"];
export const ROTULO_SEVERIDADE: Record<SeveridadeAchado, string> = { alta: "Alta", media: "Média", baixa: "Baixa" };
/** Título do grupo no plural, para a lista. */
export const TITULO_SEVERIDADE: Record<SeveridadeAchado, string> = { alta: "Severidade alta", media: "Severidade média", baixa: "Severidade baixa" };
export const ROTULO_CATEGORIA: Record<CategoriaAchado, string> = {
  geometria: "Geometria", ergonomia: "Ergonomia", estrutura: "Estrutura", ferragens: "Ferragens",
  aproveitamento: "Aproveitamento", custo: "Custo", outros: "Outros",
};
/** Por que o item é sugerido no lugar do atual (R23): cadastrado pela empresa no mapa, ou só do mesmo tipo. */
export const ROTULO_MOTIVO_SUBSTITUTO: Record<"cadastrado" | "mesmo-tipo", string> = { cadastrado: "cadastrado pela empresa", "mesmo-tipo": "mesmo tipo" };
/** Selo de origem: "Regra" (motor de engenharia, grátis) ou "IA". */
export const ROTULO_ORIGEM: Record<AchadoRevisao["origem"], string> = { regra: "Regra", ia: "IA" };

export interface GrupoAchados { severidade: SeveridadeAchado; titulo: string; achados: AchadoRevisao[] }

const posicao = (a: AchadoRevisao) => (a.modulo === null ? Number.MAX_SAFE_INTEGER : a.modulo);

/**
 * Grupos na ordem alta → média → baixa (grupos vazios ficam de fora). Dentro do grupo: módulo (projeto inteiro por último),
 * regra antes de IA e, no empate, a ordem em que os achados chegaram.
 */
export function agruparPorSeveridade(achados: readonly AchadoRevisao[]): GrupoAchados[] {
  return ORDEM_SEVERIDADE.flatMap((severidade) => {
    const doGrupo = achados
      .map((a, i) => ({ a, i }))
      .filter(({ a }) => a.severidade === severidade)
      .sort((x, y) => posicao(x.a) - posicao(y.a) || (x.a.origem === y.a.origem ? 0 : x.a.origem === "regra" ? -1 : 1) || x.i - y.i)
      .map(({ a }) => a);
    return doGrupo.length ? [{ severidade, titulo: TITULO_SEVERIDADE[severidade], achados: doGrupo }] : [];
  });
}

export type ContagemSeveridade = Record<SeveridadeAchado, number>;
export function contarPorSeveridade(achados: readonly AchadoRevisao[]): ContagemSeveridade {
  const c: ContagemSeveridade = { alta: 0, media: 0, baixa: 0 };
  for (const a of achados) c[a.severidade]++;
  return c;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "3 alertas (1 alta, 2 baixas)"; sem achados, "nenhum alerta". */
export function resumoContagem(achados: readonly AchadoRevisao[]): string {
  if (!achados.length) return "nenhum alerta";
  const c = contarPorSeveridade(achados);
  const partes = [
    c.alta ? plural(c.alta, "alta", "altas") : "",
    c.media ? plural(c.media, "média", "médias") : "",
    c.baixa ? plural(c.baixa, "baixa", "baixas") : "",
  ].filter(Boolean);
  return `${plural(achados.length, "alerta", "alertas")} (${partes.join(", ")})`;
}

/**
 * Lista final da revisão pela IA (Z39): os achados de regra do próprio editor ficam SEMPRE, com a severidade original, e a IA só
 * acrescenta. Um achado "ia" cujo id coincide com o de uma regra é descartado; um "regra" vindo da IA/servidor que o editor não
 * calculou (catálogo ou momento diferentes) é mantido, pois é regra do motor de engenharia.
 */
export function mesclarAchados(regrasLocais: readonly AchadoRevisao[], recebidos: readonly AchadoRevisao[]): AchadoRevisao[] {
  const vistos = new Set<string>(regrasLocais.map((a) => a.id));
  const out: AchadoRevisao[] = [...regrasLocais];
  for (const a of recebidos) {
    if (vistos.has(a.id)) continue;
    vistos.add(a.id);
    out.push(a);
  }
  return out;
}

/**
 * Id do módulo do editor a que o achado se refere, ou null se não dá para saber (projeto inteiro) ou se ele já não existe.
 * `idsEnviados`: ids na ordem em que os módulos foram enviados à IA, para resolver o índice mesmo que o projeto tenha mudado.
 */
export function moduloDoAchado(a: AchadoRevisao, atuais: readonly { id: string }[], idsEnviados?: readonly string[]): string | null {
  if (a.modulo === null && !a.moduloId) return null;
  const id = a.moduloId ?? (a.modulo === null ? undefined : (idsEnviados ?? atuais.map((m) => m.id))[a.modulo]);
  return id !== undefined && atuais.some((m) => m.id === id) ? id : null;
}
