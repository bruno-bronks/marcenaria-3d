// Projeto de exemplo — mesmo conteúdo do demoProject() do protótipo.
import { criarModulo, normalizarProjeto, type GeradorId } from "@esquadro/core";
import type { ProjetoEditor } from "@esquadro/editor-estado";

export function projetoExemplo(gerarId: GeradorId): ProjetoEditor {
  const m = (tipo: Parameters<typeof criarModulo>[0], over: Parameters<typeof criarModulo>[1]) => criarModulo(tipo, { s32: true, minifix: true, ...over }, gerarId);
  return normalizarProjeto({
    id: gerarId(),
    name: "Cozinha — exemplo",
    settings: { corte: "otimizada-v1" }, // projetos novos já nascem com o corte otimizado (SPEC-002 R14)
    client: { name: "", phone: "", addr: "" },
    room: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" },
    modules: [
      m("gaveteiro", { x: 0, nome: "Gaveteiro" }),
      m("balcao", { x: 450, nome: "Balcão pia" }),
      m("balcao", { x: 1250, nome: "Balcão cooktop", w: 800 }),
      m("tampo", { x: 0, w: 2050, nome: "Bancada" }),
      m("torre", { x: 2050, nome: "Torre quente", doors: 2, drawers: 2, d: 600 }),
      m("aereo", { x: 0, w: 450, doors: 1, nome: "Aéreo 1 porta" }),
      m("aereo", { x: 450, nome: "Aéreo pia" }),
      m("aereo", { x: 1250, nome: "Aéreo cooktop" }),
    ],
  }, gerarId);
}

export function projetoVazio(gerarId: GeradorId, nome: string): ProjetoEditor {
  return normalizarProjeto({ id: gerarId(), name: nome, settings: { corte: "otimizada-v1" }, modules: [] }, gerarId);
}
