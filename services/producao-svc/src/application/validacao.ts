// Caso de uso: validar, de forma determinística, módulos propostos por um modelo de IA (SPEC-006 R3/R17, ADR-0023 §5).
// Não grava nada e nunca confia na entrada: campo faltando vira o padrão do tipo, valor absurdo vira violação.
import {
  catalogoEfetivo, consolidar, ehTipoModulo, itemDeCentavos, normalizarProjeto, validarModulo,
  type AvisoEstrutural, type Modulo, type ConfigProjeto, type Ambiente,
} from "@esquadro/core";
import type { FonteProjetos } from "./exportacao";

/** Limites do ambiente (SPEC-006 R3), em mm. */
export const AMBIENTE_MIN = 800;
export const AMBIENTE_MAX = 20_000;
/** Máximo de módulos por chamada (limite herdado do protótipo, SPEC-006 R3). */
export const MODULOS_MAX = 40;

/** Campos de módulo aceitos: o resto é descartado antes de tocar o core (a entrada vem de um modelo). */
export const CAMPOS_MODULO = [
  "id", "type", "nome", "x", "y", "z", "rot", "w", "h", "d", "t", "doors", "drawers", "shelves", "div", "drawerPos",
  "feet", "panel", "top", "mat", "matF", "matB", "hinge", "slide", "handle", "ov", "uso", "s32", "minifix",
] as const;

export interface EntradaValidacao {
  ambiente?: Partial<Ambiente>;
  modulos: Record<string, unknown>[];
  settings?: Partial<ConfigProjeto>;
}

export interface ViolacaoValidacao {
  /** Índice do módulo na entrada; `null` para problemas do ambiente ou do projeto como um todo. */
  modulo: number | null;
  moduloId?: string;
  codigo: string;
  mensagem: string;
  campo?: string;
}

export interface RespostaValidacao {
  valido: boolean;
  violacoes: ViolacaoValidacao[];
  avisosEstruturais: AvisoEstrutural[];
  resumo: { modulos: number; pecas: number; chapas: number; temSobra: boolean; totalCentavos: number };
}

export type ResultadoValidacao = { ok: true; resposta: RespostaValidacao } | { ok: false; erro: "fonte-indisponivel" };

export function criarServicoValidacao(deps: { fonte: Pick<FonteProjetos, "catalogo"> }) {
  return async function validar(entrada: EntradaValidacao, authorization: string): Promise<ResultadoValidacao> {
    // Catálogo da empresa primeiro: sem ele o preço não é fiel, e a falha não pode depender do conteúdo do corpo.
    let catalogo;
    try { catalogo = catalogoEfetivo((await deps.fonte.catalogo(authorization)).map(itemDeCentavos)); }
    catch { return { ok: false, erro: "fonte-indisponivel" }; }

    const violacoes: ViolacaoValidacao[] = [];
    const global = (codigo: string, mensagem: string, campo?: string) => violacoes.push({ modulo: null, codigo, mensagem, ...(campo ? { campo } : {}) });

    for (const campo of ["w", "d", "h"] as const) {
      const v = entrada.ambiente?.[campo];
      if (v !== undefined && !(Number.isFinite(v) && v >= AMBIENTE_MIN && v <= AMBIENTE_MAX)) {
        global("AMBIENTE_FORA_DOS_LIMITES", `A medida do ambiente (${campo}) precisa estar entre ${AMBIENTE_MIN} e ${AMBIENTE_MAX} mm.`, `ambiente.${campo}`);
      }
    }

    // Só entram na normalização os módulos de tipo conhecido (o core descartaria os outros em silêncio, e queremos a violação).
    const entram: { indice: number; bruto: Partial<Modulo> }[] = [];
    entrada.modulos.forEach((bruto, indice) => {
      const m = Object.fromEntries(CAMPOS_MODULO.filter((c) => bruto[c] !== undefined).map((c) => [c, bruto[c]])) as Partial<Modulo>;
      if (!ehTipoModulo(m.type)) {
        violacoes.push({ modulo: indice, ...(typeof m.id === "string" ? { moduloId: m.id } : {}), codigo: "MODULO_TIPO_DESCONHECIDO", mensagem: "Tipo de módulo desconhecido.", campo: "type" });
      } else entram.push({ indice, bruto: m });
    });

    let n = 0;
    const normalizado = normalizarProjeto({
      id: "validacao", name: "Validação", modules: entram.map((e) => e.bruto as Modulo),
      ...(entrada.settings ? { settings: entrada.settings } : {}), ...(entrada.ambiente ? { room: entrada.ambiente } : {}),
    }, () => `auto-${++n}`);

    const indiceDoId = new Map<string, number>();
    const validos: { indice: number; modulo: Modulo }[] = [];
    normalizado.modules.forEach((modulo, i) => {
      const indice = entram[i]!.indice;
      const achadas: ViolacaoValidacao[] = [];
      const ref = { modulo: indice, moduloId: modulo.id };
      if (indiceDoId.has(modulo.id)) achadas.push({ ...ref, codigo: "MODULO_ID_DUPLICADO", mensagem: "Dois módulos com o mesmo id.", campo: "id" });
      else indiceDoId.set(modulo.id, indice);
      if (modulo.drawerPos !== "topo" && modulo.drawerPos !== "base") achadas.push({ ...ref, codigo: "MODULO_PARAMETRO_INVALIDO", mensagem: "A posição das gavetas precisa ser topo ou base.", campo: "drawerPos" });
      try { for (const v of validarModulo(modulo)) achadas.push({ ...ref, codigo: v.codigo, mensagem: v.mensagem, ...(v.campo ? { campo: v.campo } : {}) }); }
      catch { achadas.push({ ...ref, codigo: "MODULO_NAO_PROCESSAVEL", mensagem: "O módulo tem valores que não puderam ser avaliados." }); }
      if (achadas.length) violacoes.push(...achadas); else validos.push({ indice, modulo });
    });

    // Plano de corte e preço só com os módulos que passaram (valores absurdos não chegam ao gerador de peças).
    let pecas = 0, chapas = 0, temSobra = false, totalCentavos = 0;
    let avisosEstruturais: AvisoEstrutural[] = [];
    if (validos.length) {
      try {
        const r = consolidar({ ...normalizado, modules: validos.map((v) => v.modulo) }, { catalogo });
        pecas = r.parts.length;
        chapas = r.cut.reduce((a, g) => a + g.resultado.sheets.length, 0);
        temSobra = r.temSobra;
        totalCentavos = r.centavos.total;
        avisosEstruturais = r.estrutura;
        if (temSobra) {
          const doModulo = new Map<string, string[]>();
          for (const g of r.cut) for (const o of g.resultado.over) doModulo.set(o.part.mod, [...(doModulo.get(o.part.mod) ?? []), o.part.code]);
          for (const [moduloId, codigos] of doModulo) {
            violacoes.push({ modulo: indiceDoId.get(moduloId) ?? null, moduloId, codigo: "PRODUCAO_PLANO_COM_SOBRA", mensagem: `Há peças maiores que a chapa (${codigos.join(", ")}). Reduza as medidas do módulo.` });
          }
        }
      } catch {
        global("PROJETO_NAO_PROCESSAVEL", "Os módulos têm valores que o cálculo de peças e corte não conseguiu avaliar (confira os ajustes de peça em ov).");
      }
    }

    return {
      ok: true,
      resposta: {
        valido: violacoes.length === 0 && !temSobra,
        violacoes, avisosEstruturais,
        resumo: { modulos: entrada.modulos.length, pecas, chapas, temSobra, totalCentavos },
      },
    };
  };
}
