// Catálogo da empresa na nuvem (F2.4, SPEC-004 v1.1): leitura com ETag, cópia local para uso offline,
// importação em duas etapas (prévia → confirmação), item avulso (F5.6, SPEC-004 R11) e remoção. A API trafega centavos; o editor usa reais.
import { itemDeCentavos, itemParaCentavos, itensParaBrutos, type ItemCatalogo, type ItemCatalogoCentavos } from "@esquadro/core";
import type { Armazem } from "./persistencia";

export interface Previa { novos: string[]; atualizados: string[]; rejeitadas: { linha: number; motivo: string }[]; itens: ItemCatalogo[] }
export interface Aplicada { novos: string[]; atualizados: string[]; rejeitadas: { linha: number; motivo: string }[]; inalterados: number }

export type ErroCatalogo = { erro: "sem-rede" | "nao-autenticado" | "sem-permissao" | "invalido" | "servidor"; detalhe?: string };

interface CacheCatalogo { organizacao: string; etag: string; itens: ItemCatalogo[] }
const PREF = "catalogoEmpresa";

export function criarCatalogoNuvem(armazem: Armazem, f: typeof fetch = (...a) => fetch(...a)) {
  async function chamar<T>(metodo: string, url: string, corpo?: unknown, cab: Record<string, string> = {}): Promise<{ status: number; corpo: T; etag: string | null } | ErroCatalogo> {
    let r: Response;
    try {
      r = await f(url, {
        method: metodo, credentials: "same-origin",
        headers: { accept: "application/json", ...(corpo !== undefined ? { "content-type": "application/json" } : {}), ...cab },
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      });
    } catch { return { erro: "sem-rede" }; }
    if (r.status === 304 || r.status === 204) return { status: r.status, corpo: undefined as T, etag: r.headers.get("etag") };
    const j = await r.json().catch(() => ({}));
    if (r.ok) return { status: r.status, corpo: j as T, etag: r.headers.get("etag") };
    if (r.status === 401) return { erro: "nao-autenticado" };
    if (r.status === 403) return { erro: "sem-permissao" };
    if (r.status === 422) return { erro: "invalido", detalhe: (j as { detail?: string }).detail };
    return { erro: r.status >= 500 ? "sem-rede" : "servidor" };
  }
  const falhou = (x: unknown): x is ErroCatalogo => !!x && typeof x === "object" && "erro" in x;

  return {
    /** Cópia local da última leitura desta empresa (abre offline com os preços certos). */
    async emCache(organizacao: string): Promise<ItemCatalogo[] | null> {
      const c = await armazem.lerPreferencia<CacheCatalogo>(PREF);
      return c && c.organizacao === organizacao ? c.itens : null;
    },

    /** Sem conexão não se sabe quem está logado: usa a última cópia baixada neste navegador. */
    async ultimaCopia(): Promise<ItemCatalogo[] | null> {
      return (await armazem.lerPreferencia<CacheCatalogo>(PREF))?.itens ?? null;
    },

    /** Lê o catálogo da empresa; usa If-None-Match para não baixar de novo o que não mudou. */
    async carregar(organizacao: string): Promise<ItemCatalogo[] | ErroCatalogo> {
      const cache = await armazem.lerPreferencia<CacheCatalogo>(PREF);
      const meu = cache && cache.organizacao === organizacao ? cache : null;
      const r = await chamar<{ itens: ItemCatalogoCentavos[] }>("GET", "/v1/catalogo/itens", undefined, meu ? { "if-none-match": meu.etag } : {});
      if (falhou(r)) return r;
      if (r.status === 304 && meu) return meu.itens;
      const itens = r.corpo.itens.map(itemDeCentavos);
      await armazem.gravarPreferencia(PREF, { organizacao, etag: r.etag ?? "", itens } satisfies CacheCatalogo);
      return itens;
    },

    async previa(conteudo: string): Promise<Previa | ErroCatalogo> {
      const r = await chamar<Omit<Previa, "itens"> & { itens: ItemCatalogoCentavos[] }>("POST", "/v1/catalogo/importacoes", { conteudo, confirmar: false });
      return falhou(r) ? r : { ...r.corpo, itens: r.corpo.itens.map(itemDeCentavos) };
    },

    async aplicar(conteudo: string): Promise<Aplicada | ErroCatalogo> {
      const r = await chamar<Aplicada>("POST", "/v1/catalogo/importacoes", { conteudo, confirmar: true });
      return falhou(r) ? r : r.corpo;
    },

    /**
     * PUT /v1/catalogo/itens/{ref} (SPEC-004 R11): grava um item avulso, em centavos. 201 = criado, 200 = atualizado; o servidor
     * devolve o item já normalizado. `source` só "tabela" (manual) ou "ia-nao-verificado" (sugestão da IA conferida).
     */
    async gravarItem(item: ItemCatalogo): Promise<{ criado: boolean; item: ItemCatalogo } | ErroCatalogo> {
      const r = await chamar<ItemCatalogoCentavos>("PUT", `/v1/catalogo/itens/${encodeURIComponent(item.ref)}`, itemParaCentavos(item));
      if (falhou(r)) return r;
      return { criado: r.status === 201, item: r.corpo && typeof r.corpo === "object" && "ref" in r.corpo ? itemDeCentavos(r.corpo) : item };
    },

    async remover(ref: string): Promise<true | ErroCatalogo> {
      const r = await chamar("DELETE", `/v1/catalogo/itens/${encodeURIComponent(ref)}`);
      return falhou(r) ? r : true;
    },

    /** Itens antigos deste navegador → conteúdo de importação (mesmo caminho validado de uma planilha). */
    conteudoDosItensLocais: (itens: readonly ItemCatalogo[]) => JSON.stringify(itensParaBrutos(itens)),
  };
}

export type CatalogoNuvem = ReturnType<typeof criarCatalogoNuvem>;

export const MENSAGEM_ERRO: Record<ErroCatalogo["erro"], string> = {
  "sem-rede": "Sem conexão com o servidor agora.",
  "nao-autenticado": "Sua sessão expirou. Entre de novo.",
  "sem-permissao": "Seu papel não permite alterar o catálogo.",
  invalido: "Não foi possível ler o arquivo.",
  servidor: "Não foi possível concluir agora. Tente de novo.",
};

/** Mensagem de uma falha ao gravar um item avulso (o 422 traz o motivo do servidor). */
export function mensagemErroItem(e: ErroCatalogo): string {
  if (e.erro === "invalido") return `O item não foi aceito pelo servidor${e.detalhe ? `: ${e.detalhe.replace(/\.$/, "")}` : ""}. Confira os campos e tente de novo.`;
  if (e.erro === "sem-permissao") return "Seu papel não permite gravar no catálogo. Isso é do dono e dos projetistas.";
  return MENSAGEM_ERRO[e.erro];
}
