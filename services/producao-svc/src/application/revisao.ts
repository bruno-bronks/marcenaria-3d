// Caso de uso: revisão técnica determinística de um projeto (SPEC-006 R18/R19, F5.2; R22/R24, F5.4). O ia-svc chama antes
// de pedir a revisão ao modelo, e os achados daqui nunca são removidos nem rebaixados pela IA (Z39). Não grava nada.
import {
  arestasValidas, buscarItem, catalogoEfetivo, consolidar, itemDeCentavos, normalizarProjeto, refsDoModulo, revisarProjeto, validarModulo,
  type AchadoRevisao, type Ambiente, type Aresta, type ConfigProjeto, type ItemCatalogo, type Modulo, type NovaAresta, type RequisitoFerragem,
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

/**
 * O mapa de compatibilidade de uma referência usada no projeto (SPEC-006 R24), para a IA comentar ferragens e
 * substituições. Só as arestas que o catálogo efetivo de agora valida. `nota` é texto da empresa: a IA o recebe como dado.
 */
export interface MapaDaRef {
  ref: string;
  nome: string;
  /** Arestas `substitui` cadastradas com `de = ref`, em ordem de cadastro (não é a função `substitutos` do core, por módulo). */
  substitutos: { ref: string; nome: string; motivo: "cadastrado"; nota?: string }[];
  /** Arestas `incompativel_com` em que a referência aparece (de qualquer lado), em ordem de cadastro. */
  incompativelCom: { ref: string; nome: string; nota?: string }[];
  /** Exigências da ferragem (no máximo uma por tipo de requisito). */
  exige: (RequisitoFerragem & { nota?: string })[];
}

/** Limites da lista `compatibilidade` (a resposta e o contexto da IA ficam pequenos mesmo com 2000 arestas). */
export const LIMITES_MAPA_REVISAO = { referencias: 100, substitutos: 20, incompativelCom: 50 } as const;

export interface RespostaRevisao {
  achados: AchadoRevisao[];
  resumo: {
    modulos: number; pecas: number; chapas: number; temSobra: boolean; totalCentavos: number;
    aproveitamento: AproveitamentoGrupo[];
  };
  /** Só as referências usadas no projeto (refsDoModulo) que têm alguma aresta válida, na ordem em que aparecem. */
  compatibilidade: MapaDaRef[];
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

/** Mapa das referências usadas (R24): vizinhança de 1 salto de cada referência, só com as arestas válidas. */
export function mapaDasRefs(modulos: readonly Modulo[], validas: readonly NovaAresta[], catalogo: readonly ItemCatalogo[]): MapaDaRef[] {
  const L = LIMITES_MAPA_REVISAO;
  const nome = (ref: string) => buscarItem(catalogo, ref)?.nome ?? ref;
  const nota = (a: NovaAresta) => (a.nota ? { nota: a.nota } : {});
  const usadas: string[] = [];
  const vistas = new Set<string>();
  for (const m of modulos) for (const r of refsDoModulo(m)) if (!vistas.has(r)) { vistas.add(r); usadas.push(r); }
  const saida: MapaDaRef[] = [];
  for (const ref of usadas) {
    const doItem = validas.filter((a) => a.de === ref || a.para === ref);
    if (!doItem.length) continue;
    const exige: MapaDaRef["exige"] = [];
    for (const a of doItem) if (a.tipo === "exige" && !exige.some((e) => e.tipo === a.requisito!.tipo)) exige.push({ ...a.requisito!, ...nota(a) });
    const substitutos = doItem.filter((a) => a.tipo === "substitui" && a.de === ref)
      .map((a) => ({ ref: a.para!, nome: nome(a.para!), motivo: "cadastrado" as const, ...nota(a) }));
    const incompativelCom = doItem.filter((a) => a.tipo === "incompativel_com").map((a) => {
      const outra = a.de === ref ? a.para! : a.de;
      return { ref: outra, nome: nome(outra), ...nota(a) };
    });
    if (!substitutos.length && !incompativelCom.length && !exige.length) continue;   // só é destino de um `substitui`
    saida.push({
      ref, nome: nome(ref),
      substitutos: substitutos.slice(0, L.substitutos), incompativelCom: incompativelCom.slice(0, L.incompativelCom), exige,
    });
    if (saida.length >= L.referencias) break;
  }
  return saida;
}

export function criarServicoRevisao(deps: { fonte: Pick<FonteProjetos, "catalogo" | "compatibilidade"> }) {
  return async function revisar(entrada: EntradaRevisao, authorization: string): Promise<ResultadoRevisao> {
    // Catálogo e mapa da empresa primeiro (mesma ordem da validação): a falha não depende do conteúdo do corpo. Sem o
    // mapa, a revisão sairia sem as regras dele (R22), como se o projeto estivesse limpo: trata como catálogo indisponível.
    let catalogo: ItemCatalogo[];
    let arestas: Aresta[];
    try {
      const [itens, mapa] = await Promise.all([deps.fonte.catalogo(authorization), deps.fonte.compatibilidade(authorization)]);
      catalogo = catalogoEfetivo(itens.map(itemDeCentavos));
      arestas = mapa;
    } catch { return { ok: false, erro: "fonte-indisponivel" }; }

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

    const validas = arestasValidas(arestas, catalogo);
    return {
      ok: true,
      resposta: {
        achados: revisarProjeto(projeto, r, { catalogo, compatibilidade: validas }),
        resumo: {
          modulos: projeto.modules.length,
          pecas: r.parts.length,
          chapas: aproveitamento.reduce((a, g) => a + g.chapas, 0),
          temSobra: r.temSobra,
          totalCentavos: r.centavos.total,
          aproveitamento,
        },
        compatibilidade: mapaDasRefs(projeto.modules, validas, catalogo),
      },
    };
  };
}
