/** Peça a empacotar: L no sentido do veio/comprimento da chapa; `part` carrega a origem. */
export interface PecaCorte<T = unknown> { L: number; W: number; canRot: boolean; part: T }
export interface Retangulo { x: number; y: number; w: number; h: number }
/** Colocação na área útil (coordenadas relativas ao refilo). w/h SEM kerf. */
export interface Colocacao<T = unknown> extends Retangulo { rot: boolean; p: PecaCorte<T> }
export interface Chapa<T = unknown> { free: Retangulo[]; used: Colocacao<T>[]; area: number }
export interface ResultadoCorte<T = unknown> {
  sheets: Chapa<T>[]; over: PecaCorte<T>[];
  /** Só na estratégia otimizada (SPEC-002 R16): chapas e área da última chapa da rápida, no mesmo grupo. */
  referencia?: { estrategia: string; chapas: number; area: number };
}

/** Strategy de empacotamento (SPEC-002 R6, R10). SW/SH = área útil; kerf = espessura do corte. */
export interface EstrategiaCorte {
  readonly nome: string;
  empacotar<T>(pecas: readonly PecaCorte<T>[], SW: number, SH: number, kerf: number): ResultadoCorte<T>;
}
