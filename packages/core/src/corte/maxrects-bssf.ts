import type { EstrategiaCorte, PecaCorte, ResultadoCorte } from "./estrategia";
import { empacotarCom, ordenarPorArea } from "./heuristicas";

function criar(nome: string, kerfEntrePecas: boolean): EstrategiaCorte {
  return {
    nome,
    empacotar<T>(pecas: readonly PecaCorte<T>[], SW: number, SH: number, kerf: number): ResultadoCorte<T> {
      return empacotarCom(ordenarPorArea(pecas), SW, SH, kerf, "bssf", kerfEntrePecas);
    },
  };
}

/**
 * MaxRects com Best Short Side Fit — estratégia "rápida" padrão. SPEC-002 R4–R9 e R13.
 * Satisfaz Z7–Z13 (verificado por testes de propriedade).
 */
export const maxRectsBSSF: EstrategiaCorte = criar("maxrects-bssf", true);

/**
 * Cópia fiel do `packSheets` do protótipo, mantida SOMENTE para os testes de caracterização.
 * Não usar em produção: pode violar Z11 (peças encostadas sem kerf).
 * kerfEntrePecas = false: a peça entra no retângulo livre sem sobrar o kerf até o vizinho (violação de Z11 encontrada na Fase F0).
 */
export const maxRectsBSSFLegado: EstrategiaCorte = criar("maxrects-bssf-legado", false);
