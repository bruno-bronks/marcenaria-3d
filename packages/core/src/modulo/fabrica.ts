import type { Ambiente, Cliente, ConfigProjeto, GeradorId, Modulo, Projeto, TipoModulo } from "../tipos";
import { CONFIG_PADRAO, TIPOS_MODULO, ehTipoModulo } from "./tipos-modulo";

/** Cria um módulo com os padrões do tipo (protótipo: newModule). SPEC-001 R1. */
export function criarModulo(tipo: TipoModulo, over: Partial<Modulo>, gerarId: GeradorId): Modulo {
  const T = TIPOS_MODULO[tipo];
  return Object.assign(
    {
      id: gerarId(), type: tipo, nome: T.nome, x: 0, y: T.y, z: 0, rot: 0, w: T.w, h: T.h, d: T.d, t: 18,
      doors: T.doors || 0, drawers: T.drawers || 0, shelves: T.shelves || 0, div: T.div || 0, drawerPos: T.drawerPos || "topo",
      feet: !!T.feet, panel: !!T.panel, top: !!T.top,
      mat: "DTX-BRD", matF: "DTX-HAN", matB: "GEN-MDF6-BR",
      hinge: "BLM-71B3550", slide: "FGV-TEL-45", handle: "HAF-PERF-160", ov: {},
    } satisfies Modulo,
    over,
  );
}

/** Ambiente padrão de um projeto sem `room` (protótipo: fixProject). */
export const AMBIENTE_PADRAO: Readonly<Ambiente> = { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" };

export interface ProjetoNormalizado extends Projeto {
  settings: ConfigProjeto; room: Ambiente; client: Cliente;
}

/**
 * Aplica padrões e descarta módulos de tipo desconhecido (protótipo: fixProject).
 * Diferente do protótipo, NÃO muta a entrada.
 */
export function normalizarProjeto(p: Projeto, gerarId: GeradorId): ProjetoNormalizado {
  return {
    ...p,
    settings: { ...CONFIG_PADRAO, ...(p.settings || {}) },
    room: { ...AMBIENTE_PADRAO, ...(p.room || {}) },
    client: { name: "", phone: "", addr: "", ...(p.client || {}) },
    modules: (p.modules || [])
      .filter((m) => ehTipoModulo(m.type))
      .map((m) => Object.assign(criarModulo(m.type, {}, gerarId), m, { ov: m.ov || {} })),
  };
}

/** Próximo x livre na mesma faixa (base/alto) — protótipo: nextX. SPEC-001 R2. */
export function proximoX(modulos: readonly Modulo[], tipo: TipoModulo): number {
  const T = TIPOS_MODULO[tipo];
  const mesmaFaixa = modulos.filter((m) => m.y > 1200 === T.y > 1200 && !m.top);
  return mesmaFaixa.reduce((a, m) => Math.max(a, m.x + (m.rot % 180 ? m.d : m.w)), 0);
}
