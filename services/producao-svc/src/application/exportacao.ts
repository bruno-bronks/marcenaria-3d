// Caso de uso: gerar um arquivo a partir do projeto salvo no servidor (SPEC-005 R1 — fonte única) ou, para proposta e
// WhatsApp, a partir de uma versão de orçamento emitida (F3.1, SPEC-003 R13/R14), que é uma foto imutável.
import {
  buscarItem, catalogoEfetivo, consolidar, itemDeCentavos, verificarOrcamento,
  type ItemCatalogoCentavos, type ProjetoNormalizado, type SnapshotOrcamento,
} from "@esquadro/core";
import { podeExportarComercial, podeExportarProducao, type Identidade } from "@esquadro/identidade";
import { nomeArquivo, slug, type Arquivo, type Contexto } from "../exportadores/comum";
import { exportarCsv } from "../exportadores/csv";
import { exportarDxf } from "../exportadores/dxf";
import { exportarEtiquetas, type FormatoEtiqueta } from "../exportadores/etiquetas";
import { exportarProposta, exportarWhatsapp } from "../exportadores/comercial";

/** Orçamento emitido como o projeto-svc devolve em `GET /v1/orcamentos/{id}` (só os campos usados aqui são exigidos). */
export interface OrcamentoEmitido {
  id: string;
  projetoId: string;
  versao: number;
  projetoRev: number;
  hash: string;
  snapshot: SnapshotOrcamento;
  status?: string;
  emitidoEm?: string;
  validoAte?: string;
}

/** Porta de saída: lê o projeto no projeto-svc com a credencial do usuário (o RLS de lá isola as empresas). */
export interface FonteProjetos {
  obter(id: string, authorization: string): Promise<{ rev: number; projeto: ProjetoNormalizado } | null>;
  /** Itens do catálogo da EMPRESA (centavos, como no contrato); o base vem do @esquadro/core. */
  catalogo(authorization: string): Promise<ItemCatalogoCentavos[]>;
  /** Orçamento emitido (foto imutável); `null` se não existe ou é de outra empresa. */
  orcamento(id: string, authorization: string): Promise<OrcamentoEmitido | null>;
}

/** O projeto-svc recusou entregar a foto porque o hash dela não confere. */
export class OrcamentoAdulterado extends Error {}

export const TIPOS = ["csv", "dxf", "etiquetas", "proposta", "whatsapp"] as const;
export type TipoExportacao = (typeof TIPOS)[number];
/** Tipos que aceitam `orcamentoId` (versão emitida) como origem. */
export const COMERCIAIS: readonly TipoExportacao[] = ["proposta", "whatsapp"];
/** Arquivos de produção exigem plano sem sobra (SPEC-005 R2). */
const EXIGEM_PLANO: readonly TipoExportacao[] = ["csv", "dxf", "etiquetas"];
const NOME_TIPO: Record<TipoExportacao, string> = { csv: "lista-de-corte", dxf: "plano-de-corte", etiquetas: "etiquetas", proposta: "proposta", whatsapp: "whatsapp" };

export type Resultado =
  | { ok: true; arquivo: Arquivo; nome: string; rev: number; versao?: number }
  | { ok: false; erro: "sem-permissao" | "nao-encontrado" | "orcamento-nao-encontrado" | "orcamento-integridade" | "revisao-diferente" | "plano-com-sobra"; revAtual?: number; pecas?: string[] };

/** Origem do arquivo: o projeto vivo numa revisão OU uma versão de orçamento emitida (só proposta e WhatsApp). */
export type Origem =
  | { projetoId: string; rev: number; orcamentoId?: undefined }
  | { orcamentoId: string; projetoId?: undefined; rev?: undefined };

export type Pedido = Origem & {
  tipo: TipoExportacao; authorization: string; identidade: Identidade;
  agrupar?: boolean; formato?: FormatoEtiqueta;
};

export function criarServicoExportacao(deps: { fonte: FonteProjetos; appUrl: string; agora?: () => Date }) {
  async function doOrcamento(p: Pedido & { orcamentoId: string }): Promise<Resultado> {
    let o: OrcamentoEmitido | null;
    try { o = await deps.fonte.orcamento(p.orcamentoId, p.authorization); }
    catch (e) { if (e instanceof OrcamentoAdulterado) return { ok: false, erro: "orcamento-integridade" }; throw e; }
    if (!o) return { ok: false, erro: "orcamento-nao-encontrado" };

    // Nunca gera arquivo de uma foto que não confere (hash ou recálculo divergente).
    let integra: boolean;
    try { integra = !!o.snapshot && typeof o.hash === "string" && verificarOrcamento(o.snapshot, o.hash).ok; }
    catch { integra = false; }
    if (!integra) return { ok: false, erro: "orcamento-integridade" };

    // Só os itens congelados na foto: preços e projeto atuais não alteram uma versão já emitida.
    const s = o.snapshot;
    const itens = s.itens.map(itemDeCentavos);
    const resultado = consolidar(s.projeto, { catalogo: itens });
    const ctx: Contexto = {
      projeto: s.projeto, rev: s.projetoRev, resultado, appUrl: deps.appUrl, item: (ref) => buscarItem(itens, ref),
      orcamento: { versao: o.versao, emitidoEm: new Date(s.emitidoEmMs), validoAte: new Date(s.validoAteMs) },
    };
    const arquivo = p.tipo === "proposta" ? exportarProposta(ctx, ctx.orcamento!.emitidoEm) : exportarWhatsapp(ctx);
    return { ok: true, arquivo, nome: `${slug(s.projeto.name)}-${NOME_TIPO[p.tipo]}-v${o.versao}.${arquivo.extensao}`, rev: s.projetoRev, versao: o.versao };
  }

  return async function gerar(p: Pedido): Promise<Resultado> {
    const comercial = COMERCIAIS.includes(p.tipo);
    const permitido = comercial ? podeExportarComercial(p.identidade) : podeExportarProducao(p.identidade);
    if (!permitido) return { ok: false, erro: "sem-permissao" };

    if (p.orcamentoId !== undefined) {
      if (!comercial) throw new Error(`orcamentoId não se aplica a ${p.tipo}`);   // a rota já barra com 422
      return doOrcamento(p as Pedido & { orcamentoId: string });
    }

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
