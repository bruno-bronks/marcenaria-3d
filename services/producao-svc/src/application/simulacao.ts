// Caso de uso: simulação de um projeto SALVO para o servidor MCP (SPEC-006 R13/R25, F5.5; Z42). O ia-svc chama com o token
// do usuário e decide por ferramenta quais partes mostrar. NUNCA grava: só lê (projeto, catálogo e mapa) e calcula.
// Mesmo caminho das exportações e da revisão: catálogo efetivo + consolidar() + revisarProjeto() do core.
import {
  arestasValidas, catalogoEfetivo, consolidar, itemDeCentavos, paraCentavos, revisarProjeto,
  type AchadoRevisao, type Aresta, type ItemCatalogo,
} from "@esquadro/core";
import type { FonteProjetos } from "./exportacao";

export interface ChapaSimulada {
  /** Referência do material no catálogo. */
  material: string;
  nome: string;
  /** mm. */
  espessura: number;
  /** Chapas inteiras do plano de corte (não a quantidade cobrada). */
  quantidade: number;
  /** Área das peças ÷ área útil das chapas do grupo (0 a 1, três casas). */
  aproveitamento: number;
}

/** Retalho reutilizável da última chapa de um grupo (SPEC-002 R12), em mm. */
export interface RetalhoSimulado { material: string; espessura: number; comprimento: number; largura: number }

export interface CorteSimulado {
  totalChapas: number;
  chapas: ChapaSimulada[];
  pecas: number;
  /** Uma casa decimal, já com a perda de fita do projeto. */
  metrosFita: number;
  retalhos: RetalhoSimulado[];
  /** Há peça maior que a chapa (o plano não a encaixa): `totalChapas` não cobre o projeto inteiro. */
  temSobra: boolean;
}

export interface OrcamentoSimulado {
  /** Preço de venda (com margem e impostos), em centavos. */
  totalCentavos: number;
  /** Custos diretos por grupo, em centavos, ANTES de margem e impostos. */
  grupos: { grupo: string; centavos: number }[];
  config: { margem: number; impostos: number; descontoVista: number; parcelas: number; validade: number };
}

export interface RespostaSimulacao {
  projeto: { id: string; nome: string; revisao: number };
  corte: CorteSimulado;
  /** `null` para quem não vê valores no resto do sistema (só dono e projetista). */
  orcamento: OrcamentoSimulado | null;
  revisao: AchadoRevisao[];
}

export type ResultadoSimulacao =
  | { ok: true; resposta: RespostaSimulacao }
  | { ok: false; erro: "nao-encontrado" | "fonte-indisponivel" | "nao-processavel" };

/** Limite da lista de retalhos (a resposta fica pequena mesmo com muitos materiais). */
export const RETALHOS_MAX = 50;

const arredondar = (n: number, casas: number) => { const f = 10 ** casas; return Math.round(n * f) / f; };

export function criarServicoSimulacao(deps: { fonte: Pick<FonteProjetos, "obter" | "catalogo" | "compatibilidade"> }) {
  return async function simular(
    entrada: { projetoId: string; comOrcamento: boolean }, authorization: string,
  ): Promise<ResultadoSimulacao> {
    let atual: Awaited<ReturnType<FonteProjetos["obter"]>>;
    let catalogo: ItemCatalogo[];
    let arestas: Aresta[];
    try {
      const [p, itens, mapa] = await Promise.all([
        deps.fonte.obter(entrada.projetoId, authorization), deps.fonte.catalogo(authorization), deps.fonte.compatibilidade(authorization),
      ]);
      atual = p;
      catalogo = catalogoEfetivo(itens.map(itemDeCentavos));
      arestas = mapa;
    } catch { return { ok: false, erro: "fonte-indisponivel" }; }
    if (!atual) return { ok: false, erro: "nao-encontrado" };

    try {
      const { projeto } = atual;
      const r = consolidar(projeto, { catalogo });
      const util = (r.config.sheetL - 2 * r.config.trim) * (r.config.sheetW - 2 * r.config.trim);
      const chapas: ChapaSimulada[] = r.cut.map((g) => {
        const n = g.resultado.sheets.length;
        const area = g.resultado.sheets.reduce((a, s) => a + s.area, 0);
        return {
          material: g.mat, nome: g.item?.nome ?? g.mat, espessura: g.t, quantidade: n,
          aproveitamento: n && util > 0 ? arredondar(area / (n * util), 3) : 0,
        };
      });
      const retalhos = r.cut.flatMap((g) => g.retalhos.map((x) => ({
        material: g.mat, espessura: g.t, comprimento: Math.round(x.w), largura: Math.round(x.h),
      }))).slice(0, RETALHOS_MAX);
      const corte: CorteSimulado = {
        totalChapas: chapas.reduce((a, c) => a + c.quantidade, 0),
        chapas,
        pecas: r.parts.length,
        metrosFita: arredondar(r.lines.reduce((a, l) => a + l.fitaM, 0), 1),
        retalhos,
        temSobra: r.temSobra,
      };
      const orcamento: OrcamentoSimulado | null = entrada.comOrcamento ? {
        totalCentavos: r.centavos.total,
        grupos: [
          { grupo: "Chapas", centavos: paraCentavos(r.matCost) },
          { grupo: "Fita de borda", centavos: paraCentavos(r.fitaCost) },
          { grupo: "Ferragens", centavos: paraCentavos(r.hwCost) },
          { grupo: "Mão de obra", centavos: paraCentavos(r.mo) },
          { grupo: "Instalação", centavos: paraCentavos(+r.config.instalacao) },
          { grupo: "Frete", centavos: paraCentavos(+r.config.frete) },
        ],
        config: {
          margem: r.config.margem, impostos: r.config.impostos, descontoVista: r.config.descontoVista,
          parcelas: r.config.parcelas, validade: r.config.validade,
        },
      } : null;
      const revisao = revisarProjeto(projeto, r, { catalogo, compatibilidade: arestasValidas(arestas, catalogo) });
      return { ok: true, resposta: { projeto: { id: projeto.id, nome: projeto.name, revisao: atual.rev }, corte, orcamento, revisao } };
    } catch { return { ok: false, erro: "nao-processavel" }; }   // ex.: ajustes de peça (ov) malformados num projeto salvo
  };
}
