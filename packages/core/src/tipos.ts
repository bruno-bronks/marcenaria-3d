// Tipos do domínio. Medidas em mm (convenções §1); dinheiro em reais (number) nos cálculos
// herdados do protótipo e em centavos inteiros na borda (ResultadoProjeto.centavos).

export type Mm = number;
export type Ref = string;
export type Bit = 0 | 1;
/** Fita por borda: [C1, C2, L1, L2]; C1 = borda frontal/aparente. */
export type Edges = [Bit, Bit, Bit, Bit] | number[];

export type TipoModulo = "balcao" | "aereo" | "gaveteiro" | "torre" | "estante" | "nicho" | "painel" | "tampo";
export type Papel = "corpo" | "frente" | "fundo" | "gaveta";
export type GeradorId = () => string;

/** Face ou topo por onde a ferramenta entra (SPEC-001 R27); ausente = "A". */
export type Face = "A" | "B" | "C1" | "C2" | "L1" | "L2";
export type Operacao =
  | { k: "furo"; x: number; y: number; d: number; prof?: number; face?: Face; auto?: boolean }
  | { k: "rasgo"; x: number; y: number; len: number; wid: number; prof?: number; dir?: "L" | "W"; face?: Face; auto?: boolean };

export interface OverridePeca { mat?: Ref; edges?: Edges; ops?: Operacao[] }

export interface PadraoTipo {
  nome: string; w: Mm; h: Mm; d: Mm; y: Mm;
  doors?: number; drawers?: number; shelves?: number; div?: number;
  feet?: boolean; drawerPos?: "topo" | "base"; panel?: boolean; top?: boolean;
}

export interface Modulo {
  id: string; type: TipoModulo; nome: string;
  x: Mm; y: Mm; z: Mm; rot: number;
  w: Mm; h: Mm; d: Mm; t: Mm;
  doors: number; drawers: number; shelves: number; div: number;
  drawerPos: "topo" | "base"; feet: boolean; panel: boolean; top: boolean;
  mat: Ref; matF: Ref; matB: Ref;
  hinge: Ref; slide: Ref; handle: Ref;
  ov: Record<string, OverridePeca>;
  /** Uso das prateleiras (carga da validação estrutural, SPEC-001 R20); sem o campo, vale o padrão do tipo. */
  uso?: "livros" | "louca" | "roupas" | "decoracao";
  /** Sistema 32 (SPEC-001 R15) e furação de minifix (R26). Ausentes = desligados (R28). */
  s32?: boolean;
  minifix?: boolean;
}

export interface Peca {
  key: string; nome: string; role: Papel; mod: string;
  x0: Mm; y0: Mm; z0: Mm; sx: Mm; sy: Mm; sz: Mm;
  L: Mm; W: Mm; t: Mm;
  edges: Edges; mat: Ref; ops: Operacao[]; grain: boolean;
  door?: { left: boolean }; handle?: boolean; shelf?: boolean; drawer?: number; slide?: Mm;
}

export interface PecaConsolidada extends Peca { code: string; modName: string }

export type TipoItem = "chapa" | "fundo" | "dobradica" | "corredica" | "puxador" | "acessorio";
export interface ItemCatalogo {
  ref: Ref; fab: string; nome: string; tipo: TipoItem | string; cor: string; tex?: "liso" | "madeira" | string;
  precos?: Record<string | number, number>; preco?: number; fita?: number; source?: string;
  /** Módulo de elasticidade da chapa, MPa (ficha do fabricante); sem ele, vale o padrão do substrato (SPEC-001 R21). */
  moduloElasticidade?: number;
}

export interface ConfigProjeto {
  sheetL: Mm; sheetW: Mm; kerf: Mm; trim: Mm; chargeMode: "inteira" | "area" | string; perdaFita: number;
  moM2: number; instalacao: number; frete: number; margem: number; impostos: number; descontoVista: number;
  parcelas: number; prazo: number; validade: number; garantia: number;
  /** Estratégia do plano de corte (SPEC-002 R14): "rapida" | "otimizada-v1"; ausente = rápida. */
  corte?: string;
}

export interface Ambiente {
  w: Mm; d: Mm; h: Mm; wallR: boolean; floor: string;
  /** true: medidas estimadas por fotos (rascunho da IA) e ainda não conferidas na obra. Ausente = false. Bloqueia a
   *  emissão de orçamento e a exportação de produção (SPEC-006 R27, Z44). Opcional para não mudar projetos antigos. */
  medidasEstimadas?: boolean;
}
export interface Cliente { name: string; phone: string; addr: string }

export interface Projeto {
  id: string; name: string;
  client?: Partial<Cliente>; room?: Partial<Ambiente>; settings?: Partial<ConfigProjeto>;
  modules: Modulo[];
}

export interface Violacao { campo?: string; invariante?: string; codigo: string; mensagem: string }
