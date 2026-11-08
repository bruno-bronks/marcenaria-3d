import type { ConfigProjeto, PadraoTipo, TipoModulo } from "../tipos";

/** Tabela de padrões por tipo de módulo (protótipo: TYPES). SPEC-001 R1. */
export const TIPOS_MODULO: Readonly<Record<TipoModulo, PadraoTipo>> = {
  balcao: { nome: "Balcão", w: 800, h: 720, d: 560, y: 100, doors: 2, drawers: 1, shelves: 1, div: 0, feet: true, drawerPos: "topo" },
  aereo: { nome: "Aéreo", w: 800, h: 700, d: 350, y: 1500, doors: 2, drawers: 0, shelves: 1, div: 0 },
  gaveteiro: { nome: "Gaveteiro", w: 450, h: 720, d: 560, y: 100, doors: 0, drawers: 4, shelves: 0, div: 0, feet: true, drawerPos: "topo" },
  torre: { nome: "Torre / roupeiro", w: 900, h: 2300, d: 600, y: 0, doors: 2, drawers: 2, shelves: 3, div: 0, drawerPos: "base" },
  estante: { nome: "Estante", w: 1000, h: 1800, d: 320, y: 0, doors: 0, drawers: 0, shelves: 4, div: 1 },
  nicho: { nome: "Nicho", w: 600, h: 300, d: 300, y: 1400, doors: 0, drawers: 0, shelves: 0, div: 0 },
  painel: { nome: "Painel", w: 1800, h: 1000, d: 18, y: 900, panel: true },
  tampo: { nome: "Tampo / bancada", w: 1600, h: 36, d: 600, y: 820, top: true },
};

export const ehTipoModulo = (t: unknown): t is TipoModulo =>
  typeof t === "string" && Object.prototype.hasOwnProperty.call(TIPOS_MODULO, t);

/** Configurações padrão de chapa e comerciais (protótipo: DEF_SETTINGS). */
export const CONFIG_PADRAO: Readonly<ConfigProjeto> = {
  sheetL: 2750, sheetW: 1850, kerf: 4, trim: 10, chargeMode: "inteira", perdaFita: 10,
  moM2: 135, instalacao: 450, frete: 180, margem: 35, impostos: 6, descontoVista: 5, parcelas: 10,
  prazo: 30, validade: 15, garantia: 12,
};

/** Constantes de geração (SPEC-001 §4). */
export const ESPESSURA_FUNDO = 6;
export const FOLGA_FRENTE = 3;
