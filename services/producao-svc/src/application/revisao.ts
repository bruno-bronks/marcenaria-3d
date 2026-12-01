// Caso de uso: revisão técnica determinística de um projeto (SPEC-006 R18/R19, F5.2). O ia-svc chama antes de pedir a
// revisão ao modelo, e os achados daqui nunca são removidos nem rebaixados pela IA (Z39). Não grava nada.
import {
  catalogoEfetivo, consolidar, itemDeCentavos, normalizarProjeto, revisarProjeto, validarModulo,
  type AchadoRevisao, type Ambiente, type ConfigProjeto, type Modulo,
} from "@esquadro/core";
import type { FonteProjetos } from "./exportacao";
import { CAMPOS_MODULO, type ViolacaoValidacao } from "./validacao";

export interface EntradaRevisao {
  ambiente: Partial<Ambiente>;
  modulos: Record<string, unknown>[];
  settings?: Partial<ConfigProjeto>;
}

export interface AproveitamentoGrupo {
  material: string;
  espessura: number;
  chapas: number;
  /** Área das peças ÷ área útil das chapas do grupo (0 a 1, três casas). */
  ocupacao: number;
}

export interface RespostaRevisao {
  achados: AchadoRevisao[];
  resumo: {
    modulos: number; pecas: number; chapas: number; temSobra: boolean; totalCentavos: number;
    aproveitamento: AproveitamentoGrupo[];
  };
}

export type ResultadoRevisao =
  | { ok: true; resposta: RespostaRevisao }
  | { ok: false; erro: "fonte-indisponivel" }
  | { ok: false; erro: "modulos-invalidos"; violacoes: ViolacaoValidacao[] }
  | { ok: false; erro: "nao-processavel" };

/**
 * A posição (x, y, z) não entra na pré-condição das peças: é justamente o que a revisão avalia (REV_FORA_DO_AMBIENTE).
 * Além disso, o editor deixa o canto de um módulo girado 90°/270° ficar negativo quando ele encosta na parede.
 */
const CAMPOS_DE_POSICAO = new Set(["x", "y", "z"]);

export function criarServicoRevisao(deps: { fonte: Pick<FonteProjetos, "catalogo"> }) {
  return async function revisar(entrada: EntradaRevisao, authorization: string): Promise<ResultadoRevisao> {
    // Catálogo da empresa primeiro (mesma ordem da validação): a falha não depende do conteúdo do corpo.
    let catalogo;
    try { catalogo = catalogoEfetivo((await deps.fonte.catalogo(authorization)).map(itemDeCentavos)); }
    catch { return { ok: false, erro: "fonte-indisponivel" }; }

    // O esquema da rota já garante tipo conhecido em todos os módulos: a normalização não descarta nenhum, e o
    // índice do achado é o índice na entrada.
    const brutos = entrada.modulos.map((b) =>
      Object.fromEntries(CAMPOS_MODULO.filter((c) => b[c] !== undefined).map((c) => [c, b[c]])) as unknown as Modulo);
    let n = 0;
    const projeto = normalizarProjeto({
      id: "revisao", name: "Revisão", modules: brutos, room: entrada.ambiente,
      ...(entrada.settings ? { settings: entrada.settings } : {}),
    }, () => `auto-${++n}`);

    const violacoes: ViolacaoValidacao[] = [];
    const ids = new Set<string>();
    projeto.modules.forEach((m, indice) => {
      const ref = { modulo: indice, moduloId: m.id };
      if (ids.has(m.id)) violacoes.push({ ...ref, codigo: "MODULO_ID_DUPLICADO", mensagem: "Dois módulos com o mesmo id.", campo: "id" });
      ids.add(m.id);
      try {
        for (const v of validarModulo(m)) {
          if (!v.campo || !CAMPOS_DE_POSICAO.has(v.campo)) violacoes.push({ ...ref, codigo: v.codigo, mensagem: v.mensagem, ...(v.campo ? { campo: v.campo } : {}) });
        }
      } catch {
        violacoes.push({ ...ref, codigo: "MODULO_NAO_PROCESSAVEL", mensagem: "O módulo tem valores que não puderam ser avaliados." });
      }
    });
    if (violacoes.length) return { ok: false, erro: "modulos-invalidos", violacoes };

    let r;
    try { r = consolidar(projeto, { catalogo }); }
    catch { return { ok: false, erro: "nao-processavel" }; }   // ex.: ajustes de peça (ov) malformados

    const util = (r.config.sheetL - 2 * r.config.trim) * (r.config.sheetW - 2 * r.config.trim);
    const aproveitamento = r.cut.map((g) => {
      const chapas = g.resultado.sheets.length;
      const area = g.resultado.sheets.reduce((a, s) => a + s.area, 0);
      return { material: g.mat, espessura: g.t, chapas, ocupacao: chapas && util > 0 ? Math.round((area / (chapas * util)) * 1000) / 1000 : 0 };
    });

    return {
      ok: true,
      resposta: {
        achados: revisarProjeto(projeto, r, { catalogo }),
        resumo: {
          modulos: projeto.modules.length,
          pecas: r.parts.length,
          chapas: aproveitamento.reduce((a, g) => a + g.chapas, 0),
          temSobra: r.temSobra,
          totalCentavos: r.centavos.total,
          aproveitamento,
        },
      },
    };
  };
}
