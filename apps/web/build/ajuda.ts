// Páginas de ajuda geradas no build a partir de docs/ajuda/*.md (F6.2): /ajuda e /ajuda/<tema>.
// Mesmo caminho das páginas legais (markdown.ts → HTML estático, sem JavaScript, CSP sem origem externa).
// Funções puras (sem Node): o plugin do Vite lê os arquivos e chama estas; os testes chamam direto.
import { comSumario, escaparHtml, markdownParaHtml, tituloDoDocumento } from "./markdown.ts";

/**
 * Temas da ajuda, na ordem em que aparecem no menu e nos botões "Anterior" e "Próximo".
 * Todo arquivo de docs/ajuda precisa estar aqui, e todo item daqui precisa existir (um teste confere os dois lados).
 */
export const ARQUIVOS_AJUDA = [
  "index.md",
  "primeiros-passos.md",
  "ambiente-e-modulos.md",
  "catalogo.md",
  "plano-de-corte.md",
  "orcamento-e-proposta.md",
  "producao-e-arquivos.md",
  "equipe-e-plano.md",
  "assistente-de-ia.md",
  "ver-no-meu-espaco.md",
  "movel-na-foto.md",
  "offline-e-sincronizacao.md",
  "perguntas-frequentes.md",
] as const;

export type ArquivoAjuda = (typeof ARQUIVOS_AJUDA)[number];

const INDICE: ArquivoAjuda = "index.md";
const TITULO_DO_SITE = "Ajuda do Esquadro 3D";

export const ehArquivoAjuda = (nome: string): nome is ArquivoAjuda => (ARQUIVOS_AJUDA as readonly string[]).includes(nome);

/** "catalogo.md" → "catalogo"; o índice vira "". */
export const slugDoArquivo = (arquivo: ArquivoAjuda): string => (arquivo === INDICE ? "" : arquivo.replace(/\.md$/, ""));
/** Rota pública: "/ajuda" (índice) ou "/ajuda/catalogo". */
export const rotaDoArquivo = (arquivo: ArquivoAjuda): string => (arquivo === INDICE ? "/ajuda" : `/ajuda/${slugDoArquivo(arquivo)}`);
/** Arquivo gerado em dist: "ajuda.html" (índice) ou "ajuda/catalogo.html". */
export const saidaDoArquivo = (arquivo: ArquivoAjuda): string => (arquivo === INDICE ? "ajuda.html" : `ajuda/${slugDoArquivo(arquivo)}.html`);

/** Rota pedida ("/ajuda", "/ajuda/", "/ajuda/catalogo", com ou sem .html) → arquivo do tema, ou null. */
export function arquivoDaRota(caminho: string): ArquivoAjuda | null {
  const m = /^\/ajuda(?:\/([a-z0-9-]+)(?:\.html)?|\.html|\/)?$/.exec(caminho);
  if (!m) return null;
  if (m[1] === undefined) return INDICE;
  const arquivo = `${m[1]}.md`;
  return ehArquivoAjuda(arquivo) && arquivo !== INDICE ? arquivo : null;
}

/** Link entre temas: "catalogo.md" (com ou sem âncora) → "/ajuda/catalogo". Destino desconhecido fica como está (o teste acusa). */
export function resolverLinkAjuda(destino: string): string {
  const [arquivo = "", ancora] = destino.split("#");
  const nome = arquivo.replace(/^\.\//, "");
  return ehArquivoAjuda(nome) ? rotaDoArquivo(nome) + (ancora ? `#${ancora}` : "") : destino;
}

export interface TemaAjuda {
  arquivo: ArquivoAjuda;
  rota: string;
  saida: string;
  titulo: string;
  /** Corpo do tema já convertido (HTML escapado). */
  conteudo: string;
}

export function converterTema(arquivo: ArquivoAjuda, md: string): TemaAjuda {
  const html = markdownParaHtml(md, { resolverLink: resolverLinkAjuda });
  return {
    arquivo,
    rota: rotaDoArquivo(arquivo),
    saida: saidaDoArquivo(arquivo),
    titulo: tituloDoDocumento(md) ?? TITULO_DO_SITE,
    conteudo: arquivo === INDICE ? html : comSumario(html),   // o índice já é uma lista de links
  };
}

/** Texto do tema no menu: o índice aparece como "Início". */
const rotuloNoMenu = (t: TemaAjuda) => (t.arquivo === INDICE ? "Início" : t.titulo);

/** Menu de temas; o tema aberto leva aria-current="page". */
export function menuDeTemas(temas: readonly TemaAjuda[], atual: ArquivoAjuda): string {
  const itens = temas.map((t) => `<li><a href="${escaparHtml(t.rota)}"${t.arquivo === atual ? ' aria-current="page"' : ""}>${escaparHtml(rotuloNoMenu(t))}</a></li>`);
  return `<ul>${itens.join("")}</ul>`;
}

/** "Anterior" e "Próximo" no fim da página (vazio se só houver um tema). */
export function passosEntreTemas(temas: readonly TemaAjuda[], atual: ArquivoAjuda): string {
  const i = temas.findIndex((t) => t.arquivo === atual);
  const ant = i > 0 ? temas[i - 1] : undefined;
  const prox = i >= 0 ? temas[i + 1] : undefined;
  if (!ant && !prox) return "";
  const link = (t: TemaAjuda, classe: string, rotulo: string) =>
    `<a class="${classe}" href="${escaparHtml(t.rota)}" rel="${classe}"><small>${rotulo}</small><span>${escaparHtml(rotuloNoMenu(t))}</span></a>`;
  return `<nav class="ajuda-passos" aria-label="Navegação entre temas">${ant ? link(ant, "prev", "Anterior") : "<span></span>"}${prox ? link(prox, "next", "Próximo") : "<span></span>"}</nav>`;
}

/** Título da aba: o tema seguido do nome da ajuda (o índice usa só o nome). */
export const tituloDaPagina = (t: TemaAjuda): string => (t.arquivo === INDICE ? TITULO_DO_SITE : `${t.titulo} — ${TITULO_DO_SITE}`);

/** Preenche o modelo ajuda.html com um tema. As marcas [[…]] são texto puro: sobrevivem ao processamento do Vite. */
export function preencherModeloAjuda(modelo: string, tema: TemaAjuda, temas: readonly TemaAjuda[]): string {
  const titulo = tituloDaPagina(tema);
  const troca: Record<string, string> = {
    "[[AJUDA_CONTEUDO]]": tema.conteudo,
    "[[AJUDA_MENU]]": menuDeTemas(temas, tema.arquivo),
    "[[AJUDA_PASSOS]]": passosEntreTemas(temas, tema.arquivo),
    "[[AJUDA_TITULO]]": escaparHtml(titulo),
    "[[AJUDA_INDICE_ATUAL]]": tema.arquivo === INDICE ? "page" : "false",
  };
  let saida = modelo;
  for (const [marca, valor] of Object.entries(troca)) saida = saida.split(marca).join(valor);
  return saida;
}

/** Rotas do site, fora da ajuda, para as quais um tema pode apontar. */
const ROTAS_DO_SITE = new Set(["/", "/cadastro", "/termos", "/privacidade"]);

const idsDoHtml = (html: string): string[] => [...html.matchAll(/\bid="([^"]*)"/g)].map((m) => m[1]!);

/**
 * Confere os links e os ids dos temas já convertidos e devolve um texto por problema (lista vazia = tudo certo):
 *  - link para /ajuda/<tema> que não existe, ou para uma âncora que o tema não tem;
 *  - link para outro arquivo .md que não está em ARQUIVOS_AJUDA (ficou sem reescrever);
 *  - âncora "#x" sem título correspondente na própria página;
 *  - qualquer outro destino que não seja uma rota do site, http(s) ou mailto;
 *  - dois títulos com o mesmo id na mesma página (as âncoras ficariam ambíguas).
 */
export function problemasDeLinks(temas: readonly TemaAjuda[]): string[] {
  const ids = new Map(temas.map((t) => [t.rota, idsDoHtml(t.conteudo)] as const));
  const problemas: string[] = [];
  for (const t of temas) {
    const meus = ids.get(t.rota)!;
    for (const id of new Set(meus.filter((x, i) => meus.indexOf(x) !== i))) problemas.push(`${t.arquivo}: título repetido com o mesmo id "${id}"`);
    for (const m of t.conteudo.matchAll(/\bhref="([^"]*)"/g)) {
      const destino = m[1]!.replace(/&amp;/g, "&");
      const onde = `${t.arquivo}: link "${destino}"`;
      if (/^(https?:\/\/|mailto:)/i.test(destino)) continue;
      const [caminho = "", ancora] = destino.split("#");
      if (caminho === "") {
        if (ancora !== undefined && !meus.includes(ancora)) problemas.push(`${onde} aponta para uma âncora que não existe nesta página`);
        continue;
      }
      if (ROTAS_DO_SITE.has(caminho)) continue;
      if (!caminho.startsWith("/ajuda")) { problemas.push(`${onde} não é um tema da ajuda (use o nome do arquivo, como "catalogo.md")`); continue; }
      const alvo = arquivoDaRota(caminho);
      if (!alvo) { problemas.push(`${onde} aponta para um tema que não existe`); continue; }
      if (ancora !== undefined && !(ids.get(rotaDoArquivo(alvo)) ?? []).includes(ancora)) problemas.push(`${onde} aponta para uma âncora que não existe em ${alvo}`);
    }
  }
  return problemas;
}

export interface PaginaAjuda { tema: TemaAjuda; saida: string; html: string }

/** Todas as páginas, na ordem dos temas. `fontes` mapeia o nome do arquivo (ex.: "catalogo.md") ao Markdown. */
export function montarPaginasAjuda(fontes: Readonly<Record<string, string>>, modelo: string): PaginaAjuda[] {
  const faltando = ARQUIVOS_AJUDA.filter((a) => fontes[a] === undefined);
  if (faltando.length) throw new Error(`Temas da ajuda sem arquivo em docs/ajuda: ${faltando.join(", ")}`);
  const sobrando = Object.keys(fontes).filter((a) => !ehArquivoAjuda(a));
  if (sobrando.length) throw new Error(`Arquivos de docs/ajuda fora da lista ARQUIVOS_AJUDA (build/ajuda.ts): ${sobrando.join(", ")}`);
  const temas = ARQUIVOS_AJUDA.map((a) => converterTema(a, fontes[a]!));
  const problemas = problemasDeLinks(temas);
  if (problemas.length) throw new Error(`Problemas nos links da ajuda (docs/ajuda):\n- ${problemas.join("\n- ")}`);
  return temas.map((tema) => ({ tema, saida: tema.saida, html: preencherModeloAjuda(modelo, tema, temas) }));
}
