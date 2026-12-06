// Caso de uso: gerar um arquivo a partir do projeto salvo no servidor (SPEC-005 R1 — fonte única) ou, para proposta e
// WhatsApp, a partir de uma versão de orçamento emitida (F3.1, SPEC-003 R13/R14), que é uma foto imutável, ou, para os
// arquivos de produção, a partir de uma ordem de produção (F3.3, ADR-0019): a base técnica congelada, sem preços.
import {
  CONFIG_PADRAO, buscarItem, catalogoEfetivo, consolidar, itemDeCentavos, verificarOrcamento,
  type Aresta, type ConfigProjeto, type ItemCatalogo, type ItemCatalogoCentavos, type ProjetoNormalizado, type SnapshotOrcamento,
} from "@esquadro/core";
import { podeExportarComercial, podeExportarProducao, type Identidade } from "@esquadro/identidade";
import { nomeArquivo, slug, type Arquivo, type Contexto, type IdentidadeEmpresa } from "../exportadores/comum";
import { exportarCsv } from "../exportadores/csv";
import { exportarDxf } from "../exportadores/dxf";
import { exportarDxfPecas } from "../exportadores/dxf-pecas";
import { exportarBook } from "../exportadores/book";
import { exportarCortecloud } from "../exportadores/cortecloud";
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

/** Campos da configuração que a base de produção traz: só os técnicos (chapa, serra, refilo, fita). */
/** Parâmetros técnicos que a base de produção traz; `corte` (SPEC-002 R14) garante que a ordem corta como foi orçado. */
export const CONFIG_TECNICA = ["sheetL", "sheetW", "kerf", "trim", "chargeMode", "perdaFita", "corte"] as const;
type CampoTecnico = (typeof CONFIG_TECNICA)[number];
/** Campos de item que a base de produção traz: nada de preço. */
type CampoItemTecnico = "ref" | "nome" | "fab" | "tipo" | "cor" | "tex";

/**
 * Base de produção como o projeto-svc devolve em `GET /v1/ordens/{id}/base-producao` (ADR-0019): projeto congelado da
 * versão aprovada, sem `client` e com `settings` só técnicos, e os itens usados sem preços.
 */
export interface BaseProducao {
  ordemId: string;
  /** Código legível da ordem, por empresa (`OP-0001`). */
  codigo: string;
  projetoRev: number;
  projeto: Omit<ProjetoNormalizado, "client" | "settings"> & { settings: Pick<ConfigProjeto, CampoTecnico> };
  itens: Pick<ItemCatalogoCentavos, CampoItemTecnico>[];
}

/** Perfil da empresa já validado pelo adaptador (`GET /v1/empresa`): textos aparados ou null, cor e documento no formato do contrato. */
export type PerfilEmpresa = Omit<IdentidadeEmpresa, "logo">;
/** Empresa lida do projeto-svc: perfil, se há logo válida a buscar e avisos de campos descartados por estarem fora do formato. */
export interface EmpresaLida { perfil: PerfilEmpresa; temLogo: boolean; avisos: string[] }
/** Logo como o projeto-svc a entrega (`GET /v1/empresa/logo`): tipo na lista aceita e até 256 KB. */
export interface LogoLida { tipo: string; bytes: Uint8Array }

/** O projeto-svc recusou a credencial (401) ou o papel (403); repassado ao usuário com o mesmo status. */
export class FonteRecusou extends Error {
  constructor(readonly status: 401 | 403) { super(`projeto-svc respondeu ${status}`); }
}

/** Porta de saída: lê o projeto no projeto-svc com a credencial do usuário (o RLS de lá isola as empresas). */
export interface FonteProjetos {
  obter(id: string, authorization: string): Promise<{ rev: number; projeto: ProjetoNormalizado } | null>;
  /** Itens do catálogo da EMPRESA (centavos, como no contrato); o base vem do @esquadro/core. */
  catalogo(authorization: string): Promise<ItemCatalogoCentavos[]>;
  /**
   * Arestas do mapa de compatibilidade da empresa (`GET /v1/catalogo/compatibilidade`; SPEC-006 R8), como gravadas: o
   * core revalida cada uma contra o catálogo efetivo antes de usar (arestasValidas). Lança se o projeto-svc falha.
   */
  compatibilidade(authorization: string): Promise<Aresta[]>;
  /** Orçamento emitido (foto imutável); `null` se não existe ou é de outra empresa. */
  orcamento(id: string, authorization: string): Promise<OrcamentoEmitido | null>;
  /** Base técnica de uma ordem de produção (sem preços); `null` se não existe ou é de outra empresa. */
  baseProducao(id: string, authorization: string): Promise<BaseProducao | null>;
  /** Identidade da empresa (F3.4b); `null` se não há. Lança se o projeto-svc falha ou responde fora do formato. */
  empresa(authorization: string): Promise<EmpresaLida | null>;
  /** Imagem da logo da empresa; `null` se não há. */
  logoEmpresa(authorization: string): Promise<LogoLida | null>;
}

/** O projeto-svc recusou entregar a foto porque o hash dela não confere. */
export class OrcamentoAdulterado extends Error {}

export const TIPOS = ["csv", "dxf", "dxf-pecas", "etiquetas", "book", "cortecloud", "proposta", "whatsapp"] as const;
export type TipoExportacao = (typeof TIPOS)[number];
/** Tipos que aceitam `orcamentoId` (versão emitida) como origem. */
export const COMERCIAIS: readonly TipoExportacao[] = ["proposta", "whatsapp"];
/** Tipos de produção: aceitam `ordemId` (ordem de produção) como origem e exigem plano sem sobra (SPEC-005 R2). */
export const DE_PRODUCAO: readonly TipoExportacao[] = ["csv", "dxf", "dxf-pecas", "etiquetas", "book", "cortecloud"];
const EXIGEM_PLANO = DE_PRODUCAO;
const NOME_TIPO: Record<TipoExportacao, string> = { csv: "lista-de-corte", dxf: "plano-de-corte", "dxf-pecas": "dxf-pecas", etiquetas: "etiquetas", book: "book-tecnico", cortecloud: "cortecloud", proposta: "proposta", whatsapp: "whatsapp" };

export type Resultado =
  | { ok: true; arquivo: Arquivo; nome: string; rev: number; versao?: number; ordem?: string }
  | {
    ok: false;
    erro: "nao-autenticado" | "sem-permissao" | "nao-encontrado" | "orcamento-nao-encontrado" | "orcamento-integridade" | "ordem-nao-encontrada" | "revisao-diferente" | "plano-com-sobra" | "medidas-estimadas";
    revAtual?: number; pecas?: string[];
  };

/**
 * Origem do arquivo, exatamente uma: o projeto vivo numa revisão, uma versão de orçamento emitida (só proposta e
 * WhatsApp) ou uma ordem de produção (só CSV, DXF e etiquetas).
 */
export type Origem =
  | { projetoId: string; rev: number; orcamentoId?: undefined; ordemId?: undefined }
  | { orcamentoId: string; projetoId?: undefined; rev?: undefined; ordemId?: undefined }
  | { ordemId: string; projetoId?: undefined; rev?: undefined; orcamentoId?: undefined };

export type Pedido = Origem & {
  tipo: TipoExportacao; authorization: string; identidade: Identidade;
  agrupar?: boolean; formato?: FormatoEtiqueta;
  /** Onde registrar avisos (ex.: identidade da empresa indisponível). */
  log?: { warn(obj: object, msg: string): void };
};

/** Código da ordem só entra no nome do arquivo se tiver o formato esperado (o cabeçalho Content-Disposition é sensível). */
const CODIGO_ORDEM = /^OP-\d{1,10}$/;

/**
 * Projeto e catálogo de trabalho a partir da base de produção. Copia SÓ os campos técnicos (defesa em profundidade: se o
 * projeto-svc um dia mandar preço ou cliente, nada disso chega aos exportadores). A configuração comercial que o cálculo
 * exige fica com os padrões do core e os itens ficam sem preço (custo 0): nenhum desses valores sai nos arquivos de produção.
 */
function projetoDaBase(b: BaseProducao): { projeto: ProjetoNormalizado; itens: ItemCatalogo[] } {
  const tecnica = Object.fromEntries(CONFIG_TECNICA.flatMap((k) => (b.projeto.settings[k] === undefined ? [] : [[k, b.projeto.settings[k]]]))) as Pick<ConfigProjeto, CampoTecnico>;
  const { id, name, room, modules } = b.projeto;
  const projeto: ProjetoNormalizado = { id, name, room, modules, settings: { ...CONFIG_PADRAO, ...tecnica }, client: { name: "", phone: "", addr: "" } };
  const itens: ItemCatalogo[] = b.itens.map(({ ref, nome, fab, tipo, cor, tex }) => ({ ref, nome, fab, tipo, cor, ...(tex !== undefined ? { tex } : {}) }));
  return { projeto, itens };
}

function arquivoDeProducao(ctx: Contexto, p: Pedido): Arquivo {
  switch (p.tipo) {
    case "csv": return exportarCsv(ctx, { agrupar: p.agrupar });
    case "dxf": return exportarDxf(ctx);
    case "dxf-pecas": return exportarDxfPecas(ctx);
    case "etiquetas": return exportarEtiquetas(ctx, p.formato);
    case "book": return exportarBook(ctx);
    case "cortecloud": return exportarCortecloud(ctx);
    default: throw new Error(`${p.tipo} não é arquivo de produção`);
  }
}

export function criarServicoExportacao(deps: { fonte: FonteProjetos; appUrl: string; agora?: () => Date }) {
  /**
   * Identidade da empresa para proposta e WhatsApp (SPEC-007 R26): perfil ATUAL, mesmo numa versão emitida. Falha em ler
   * a empresa ou a logo nunca impede o arquivo: sai sem a parte que faltou e registra aviso.
   */
  async function identidadeDaEmpresa(p: Pedido, comLogo: boolean): Promise<IdentidadeEmpresa | undefined> {
    let lida: EmpresaLida | null;
    try { lida = await deps.fonte.empresa(p.authorization); }
    catch (e) {
      p.log?.warn({ err: e instanceof Error ? e.message : String(e) }, "empresa.indisponivel: arquivo gerado sem a identidade da empresa");
      return undefined;
    }
    if (!lida) return undefined;
    if (lida.avisos.length) p.log?.warn({ avisos: lida.avisos }, "empresa.campos_descartados: campos fora do formato ignorados");
    let logo: IdentidadeEmpresa["logo"] = null;
    if (comLogo && lida.temLogo) {
      try {
        const l = await deps.fonte.logoEmpresa(p.authorization);
        if (l) logo = { tipo: l.tipo, base64: Buffer.from(l.bytes).toString("base64") };
      } catch (e) {
        p.log?.warn({ err: e instanceof Error ? e.message : String(e) }, "empresa.logo_indisponivel: proposta gerada sem a logo");
      }
    }
    return { ...lida.perfil, logo };
  }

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
    // Identidade é apresentação (R26): vem do perfil atual; preços e condições seguem só da foto.
    const empresa = await identidadeDaEmpresa(p, p.tipo === "proposta");
    const ctx: Contexto = {
      projeto: s.projeto, rev: s.projetoRev, resultado, appUrl: deps.appUrl, item: (ref) => buscarItem(itens, ref),
      orcamento: { versao: o.versao, emitidoEm: new Date(s.emitidoEmMs), validoAte: new Date(s.validoAteMs) },
      ...(empresa ? { empresa } : {}),
    };
    const arquivo = p.tipo === "proposta" ? exportarProposta(ctx, ctx.orcamento!.emitidoEm) : exportarWhatsapp(ctx);
    return { ok: true, arquivo, nome: `${slug(s.projeto.name)}-${NOME_TIPO[p.tipo]}-v${o.versao}.${arquivo.extensao}`, rev: s.projetoRev, versao: o.versao };
  }

  async function daOrdem(p: Pedido & { ordemId: string }): Promise<Resultado> {
    let b: BaseProducao | null;
    try { b = await deps.fonte.baseProducao(p.ordemId, p.authorization); }
    catch (e) { if (e instanceof FonteRecusou) return { ok: false, erro: e.status === 401 ? "nao-autenticado" : "sem-permissao" }; throw e; }
    if (!b) return { ok: false, erro: "ordem-nao-encontrada" };
    if (b.ordemId !== p.ordemId) throw new Error(`base de produção de outra ordem: pedida ${p.ordemId}, recebida ${b.ordemId}`);

    // Só a base congelada: projeto vivo e catálogo atual da empresa NÃO entram (ADR-0019 §4).
    const { projeto, itens } = projetoDaBase(b);
    const resultado = consolidar(projeto, { catalogo: itens });
    if (resultado.temSobra) return { ok: false, erro: "plano-com-sobra", pecas: resultado.cut.flatMap((g) => g.resultado.over.map((o) => o.part.code)) };

    const codigo = CODIGO_ORDEM.test(b.codigo) ? b.codigo : null;
    const ctx: Contexto = {
      projeto, rev: b.projetoRev, resultado, appUrl: deps.appUrl, item: (ref) => buscarItem(itens, ref),
      ...(codigo ? { ordem: { codigo } } : {}),
    };
    const arquivo = arquivoDeProducao(ctx, p);
    const nome = `${codigo ?? "ordem"}-${slug(projeto.name)}-${NOME_TIPO[p.tipo]}.${arquivo.extensao}`;
    return { ok: true, arquivo, nome, rev: b.projetoRev, ...(codigo ? { ordem: codigo } : {}) };
  }

  return async function gerar(p: Pedido): Promise<Resultado> {
    const comercial = COMERCIAIS.includes(p.tipo);
    const permitido = comercial ? podeExportarComercial(p.identidade) : podeExportarProducao(p.identidade);
    if (!permitido) return { ok: false, erro: "sem-permissao" };

    if (p.orcamentoId !== undefined) {
      if (!comercial) throw new Error(`orcamentoId não se aplica a ${p.tipo}`);   // a rota já barra com 422
      return doOrcamento(p as Pedido & { orcamentoId: string });
    }
    if (p.ordemId !== undefined) {
      if (!DE_PRODUCAO.includes(p.tipo)) throw new Error(`ordemId não se aplica a ${p.tipo}`);   // a rota já barra com 422
      return daOrdem(p as Pedido & { ordemId: string });
    }

    const atual = await deps.fonte.obter(p.projetoId, p.authorization);
    if (!atual) return { ok: false, erro: "nao-encontrado" };
    if (atual.rev !== p.rev) return { ok: false, erro: "revisao-diferente", revAtual: atual.rev };
    // Z44 (SPEC-005 R1 v1.7): medidas estimadas por fotos e não conferidas na obra não viram arquivo a partir do projeto,
    // nem de produção nem comercial (proposta e WhatsApp levam preço: "confirmar antes de orçar"). Ordem de produção e
    // orçamento emitido (acima) já passaram pela conferência, porque a emissão a exige.
    if (atual.projeto.room?.medidasEstimadas === true) return { ok: false, erro: "medidas-estimadas" };

    // Catálogo efetivo da empresa (F2.4): itens próprios corrigem os do base com a mesma referência.
    const catalogo = catalogoEfetivo((await deps.fonte.catalogo(p.authorization)).map(itemDeCentavos));
    const resultado = consolidar(atual.projeto, { catalogo });
    if (EXIGEM_PLANO.includes(p.tipo) && resultado.temSobra) {
      const pecas = resultado.cut.flatMap((g) => g.resultado.over.map((o) => o.part.code));
      return { ok: false, erro: "plano-com-sobra", pecas };
    }

    const empresa = comercial ? await identidadeDaEmpresa(p, p.tipo === "proposta") : undefined;
    const ctx: Contexto = {
      projeto: atual.projeto, rev: atual.rev, resultado, appUrl: deps.appUrl, item: (ref) => buscarItem(catalogo, ref),
      ...(empresa ? { empresa } : {}),
    };
    const arquivo = p.tipo === "proposta" ? exportarProposta(ctx, (deps.agora ?? (() => new Date()))())
      : p.tipo === "whatsapp" ? exportarWhatsapp(ctx)
      : arquivoDeProducao(ctx, p);
    return { ok: true, arquivo, nome: nomeArquivo(atual.projeto.name, NOME_TIPO[p.tipo], atual.rev, arquivo.extensao), rev: atual.rev };
  };
}
