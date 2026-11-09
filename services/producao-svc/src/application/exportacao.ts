// Caso de uso: gerar um arquivo a partir do projeto salvo no servidor (SPEC-005 R1 — fonte única).
import { buscarItem, catalogoEfetivo, consolidar, itemDeCentavos, type ItemCatalogoCentavos, type ProjetoNormalizado } from "@esquadro/core";
import { podeExportarComercial, podeExportarProducao, type Identidade } from "@esquadro/identidade";
import { nomeArquivo, type Arquivo, type Contexto } from "../exportadores/comum";
import { exportarCsv } from "../exportadores/csv";
import { exportarDxf } from "../exportadores/dxf";
import { exportarEtiquetas, type FormatoEtiqueta } from "../exportadores/etiquetas";
import { exportarProposta, exportarWhatsapp } from "../exportadores/comercial";

/** Porta de saída: lê o projeto no projeto-svc com a credencial do usuário (o RLS de lá isola as empresas). */
export interface FonteProjetos {
  obter(id: string, authorization: string): Promise<{ rev: number; projeto: ProjetoNormalizado } | null>;
  /** Itens do catálogo da EMPRESA (centavos, como no contrato); o base vem do @esquadro/core. */
  catalogo(authorization: string): Promise<ItemCatalogoCentavos[]>;
}

export const TIPOS = ["csv", "dxf", "etiquetas", "proposta", "whatsapp"] as const;
export type TipoExportacao = (typeof TIPOS)[number];
const COMERCIAIS: readonly TipoExportacao[] = ["proposta", "whatsapp"];
/** Arquivos de produção exigem plano sem sobra (SPEC-005 R2). */
const EXIGEM_PLANO: readonly TipoExportacao[] = ["csv", "dxf", "etiquetas"];
const NOME_TIPO: Record<TipoExportacao, string> = { csv: "lista-de-corte", dxf: "plano-de-corte", etiquetas: "etiquetas", proposta: "proposta", whatsapp: "whatsapp" };

export type Resultado =
  | { ok: true; arquivo: Arquivo; nome: string; rev: number }
  | { ok: false; erro: "sem-permissao" | "nao-encontrado" | "revisao-diferente" | "plano-com-sobra"; revAtual?: number; pecas?: string[] };

export interface Pedido {
  tipo: TipoExportacao; projetoId: string; rev: number; authorization: string; identidade: Identidade;
  agrupar?: boolean; formato?: FormatoEtiqueta;
}

export function criarServicoExportacao(deps: { fonte: FonteProjetos; appUrl: string; agora?: () => Date }) {
  return async function gerar(p: Pedido): Promise<Resultado> {
    const permitido = COMERCIAIS.includes(p.tipo) ? podeExportarComercial(p.identidade) : podeExportarProducao(p.identidade);
    if (!permitido) return { ok: false, erro: "sem-permissao" };

    const atual = await deps.fonte.obter(p.projetoId, p.authorization);
    if (!atual) return { ok: false, erro: "nao-encontrado" };
    if (atual.rev !== p.rev) return { ok: false, erro: "revisao-diferente", revAtual: atual.rev };

    // Catálogo efetivo da empresa (F2.4): itens próprios corrigem os do base com a mesma referência.
    const catalogo = catalogoEfetivo((await deps.fonte.catalogo(p.authorization)).map(itemDeCentavos));
    const resultado = consolidar(atual.projeto, { catalogo });
    if (EXIGEM_PLANO.includes(p.tipo) && resultado.temSobra) {
      const pecas = resultado.cut.flatMap((g) => g.resultado.over.map((o) => o.part.code));
      return { ok: false, erro: "plano-com-sobra", pecas };
    }

    const ctx: Contexto = { projeto: atual.projeto, rev: atual.rev, resultado, appUrl: deps.appUrl, item: (ref) => buscarItem(catalogo, ref) };
    const arquivo = ((): Arquivo => {
      switch (p.tipo) {
        case "csv": return exportarCsv(ctx, { agrupar: p.agrupar });
        case "dxf": return exportarDxf(ctx);
        case "etiquetas": return exportarEtiquetas(ctx, p.formato);
        case "proposta": return exportarProposta(ctx, (deps.agora ?? (() => new Date()))());
        case "whatsapp": return exportarWhatsapp(ctx);
      }
    })();
    return { ok: true, arquivo, nome: nomeArquivo(atual.projeto.name, NOME_TIPO[p.tipo], atual.rev, arquivo.extensao), rev: atual.rev };
  };
}
