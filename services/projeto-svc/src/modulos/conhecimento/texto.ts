// Base de conhecimento (SPEC-006 R7, R21; ADR-0024): funções puras de texto, sem I/O.
// A MESMA normalização serve para gravar (texto_busca) e para consultar (termos da pergunta).

/** Limites da R7 (por documento e por empresa) e da divisão em trechos. */
export const LIMITES_CONHECIMENTO = {
  paginas: 200,
  caracteres: 400_000,
  documentosPorEmpresa: 100,
  titulo: 160,
  nomeArquivo: 200,
  numeroPagina: 10_000,
  trecho: 1200,
  /** Busca: termos de 2 a 40 caracteres, até 24 por pergunta; até 12 trechos e 5 itens de catálogo. */
  termoMin: 2, termoMax: 40, termos: 24,
  trechosPorBusca: 12, catalogoPorBusca: 5,
} as const;

/**
 * Texto para a busca: decomposição de compatibilidade (NFKD, que também desfaz ligaduras "ﬁ" comuns em PDF),
 * sem diacríticos e em minúsculas. "Dobradiça" → "dobradica".
 */
export function normalizarBusca(texto: string): string {
  return texto.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
}

/**
 * Termos da pergunta: só `[a-z0-9]` depois da normalização, de 2 a 40 caracteres, sem repetição, até 24.
 * Nenhum operador do usuário chega ao `to_tsquery`: tudo que não é letra ou dígito vira separador.
 */
export function termosDaPergunta(pergunta: string): string[] {
  const L = LIMITES_CONHECIMENTO;
  const vistos = new Set<string>();
  for (const t of normalizarBusca(pergunta).split(/[^a-z0-9]+/)) {
    if (t.length < L.termoMin || t.length > L.termoMax || vistos.has(t)) continue;
    vistos.add(t);
    if (vistos.size === L.termos) break;
  }
  return [...vistos];
}

/** Consulta do `to_tsquery('portuguese', $1)`: termos em OU. Vazia quando não há termo (a busca nem é feita). */
export const consultaTsquery = (termos: readonly string[]): string => termos.join(" | ");

/**
 * Normaliza os espaços de um texto extraído: quebras de linha unificadas, caracteres de controle (inclusive o NUL,
 * que o Postgres recusa em `text`) viram espaço, espaços repetidos viram um, e linhas em branco separam parágrafos.
 * Devolve os parágrafos não vazios; dentro de um parágrafo, a quebra de linha simples (linha do PDF) vira espaço.
 */
export function paragrafos(texto: string): string[] {
  return texto
    .replace(/\r\n?/g, "\n")
    // Formatação invisível (Cf: hífen opcional dos PDFs, largura zero, BOM) some; controles (Cc, menos a quebra de
    // linha) e separadores Unicode de linha e de parágrafo (Zl, Zp) viram espaço.
    .replace(/\p{Cf}/gu, "")
    .replace(/(?!\n)[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
    .split(/\n[^\S\n]*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 0);
}

/** Divide `texto` (sem quebra de linha) em pedaços ≤ `max`, no último espaço possível; sem espaço, corta seco. */
function porEspaco(texto: string, max: number): string[] {
  const saida: string[] = [];
  let resto = texto;
  while (resto.length > max) {
    const corte = resto.lastIndexOf(" ", max);
    if (corte > 0) { saida.push(resto.slice(0, corte)); resto = resto.slice(corte + 1); }
    else { saida.push(resto.slice(0, max)); resto = resto.slice(max); }
    resto = resto.trimStart();
  }
  if (resto) saida.push(resto);
  return saida;
}

/** Junta pedaços em ordem, com `sep`, enquanto couberem em `max`. Pedaço maior que `max` é quebrado por `quebrar`. */
function empacotar(pedacos: readonly string[], sep: string, max: number, quebrar: (p: string) => string[]): string[] {
  const saida: string[] = [];
  let atual = "";
  for (const p of pedacos) {
    if (p.length > max) {
      if (atual) { saida.push(atual); atual = ""; }
      const partes = quebrar(p);
      // A última parte do pedaço grande ainda pode receber o próximo pedaço.
      saida.push(...partes.slice(0, -1));
      atual = partes.at(-1) ?? "";
      continue;
    }
    if (!atual) atual = p;
    else if (atual.length + sep.length + p.length <= max) atual += sep + p;
    else { saida.push(atual); atual = p; }
  }
  if (atual) saida.push(atual);
  return saida;
}

/** Frases de um parágrafo: quebra depois de `.`, `!`, `?`, `…` ou `;` seguidos de espaço. */
const frases = (p: string) => p.split(/(?<=[.!?…;])\s+/).filter(Boolean);

/**
 * Trechos de uma página (R7): até `max` caracteres, quebrando primeiro em parágrafo, depois em frase, depois em
 * espaço. Espaços normalizados; trechos vazios descartados. Determinística.
 */
export function dividirEmTrechos(texto: string, max: number = LIMITES_CONHECIMENTO.trecho): string[] {
  const porFrase = (p: string) => empacotar(frases(p), " ", max, (f) => porEspaco(f, max));
  return empacotar(paragrafos(texto), "\n\n", max, porFrase).map((t) => t.trim()).filter((t) => t.length > 0);
}

// ---------------- documento enviado (R7, R21) ----------------

export interface PaginaRecebida { numero: number; texto: string }
export interface DocumentoRecebido { titulo: string; nomeArquivo: string; paginas: PaginaRecebida[] }
export interface TrechoNovo { ordem: number; pagina: number; texto: string; textoBusca: string }
export interface DocumentoPreparado { titulo: string; nomeArquivo: string; paginas: number; caracteres: number; trechos: TrechoNovo[] }

/** Título e nome de arquivo numa linha só, sem controles nem espaços repetidos. */
const linha = (s: string) => paragrafos(s).join(" ");

/**
 * Valida os limites da R7 e divide em trechos. Devolve o motivo (pt-BR) quando o documento não é aceito.
 * Caracteres = soma do comprimento do texto recebido em cada página (o que o navegador extraiu).
 * O texto de busca do trecho NÃO leva o título do documento: senão toda página casaria com uma palavra do título e
 * ocuparia os 12 lugares da busca.
 */
export function prepararDocumento(d: DocumentoRecebido): { ok: true; documento: DocumentoPreparado } | { ok: false; motivo: string } {
  const L = LIMITES_CONHECIMENTO;
  const titulo = linha(d.titulo), nomeArquivo = linha(d.nomeArquivo);
  if (!titulo || titulo.length > L.titulo) return { ok: false, motivo: `O título precisa ter de 1 a ${L.titulo} caracteres.` };
  if (!nomeArquivo || nomeArquivo.length > L.nomeArquivo) return { ok: false, motivo: `O nome do arquivo precisa ter de 1 a ${L.nomeArquivo} caracteres.` };
  if (d.paginas.length < 1 || d.paginas.length > L.paginas) return { ok: false, motivo: `O documento precisa ter de 1 a ${L.paginas} páginas.` };
  let caracteres = 0;
  for (const p of d.paginas) {
    if (!Number.isInteger(p.numero) || p.numero < 1 || p.numero > L.numeroPagina) return { ok: false, motivo: `Número de página inválido: ${p.numero}.` };
    caracteres += p.texto.length;
  }
  if (caracteres > L.caracteres) return { ok: false, motivo: `O texto passa de ${L.caracteres.toLocaleString("pt-BR")} caracteres.` };
  const trechos: TrechoNovo[] = [];
  for (const p of d.paginas) {
    for (const texto of dividirEmTrechos(p.texto)) {
      trechos.push({ ordem: trechos.length, pagina: p.numero, texto, textoBusca: normalizarBusca(texto) });
    }
  }
  if (!trechos.length) return { ok: false, motivo: "Este PDF não tem texto selecionável." };
  return { ok: true, documento: { titulo, nomeArquivo, paginas: d.paginas.length, caracteres, trechos } };
}

// ---------------- boas práticas globais (Markdown versionado) ----------------

export interface TrechoGlobal { ordem: number; titulo: string; texto: string; textoBusca: string }

/** Tira a marcação leve do Markdown (negrito, itálico de sublinhado, código) que não ajuda a busca nem a citação. */
const semMarcacao = (s: string) => s.replace(/\*\*|__|`/g, "");

/**
 * Trechos de um arquivo de boas práticas: o `# Título` é o título do arquivo; cada `## Seção` vira a fonte
 * "Boas práticas — Título › Seção". Seção maior que o limite é dividida como uma página (todas com o mesmo título).
 * Texto antes da primeira seção fica com o título do arquivo.
 */
export function trechosDoMarkdown(conteudo: string, arquivo: string): TrechoGlobal[] {
  const linhas = conteudo.replace(/\r\n?/g, "\n").split("\n");
  let tituloArquivo = arquivo.replace(/[.]md$/, "");
  const secoes: { titulo: string | null; linhas: string[] }[] = [{ titulo: null, linhas: [] }];
  for (const l of linhas) {
    const h1 = /^#\s+(.+?)\s*#*\s*$/.exec(l), h2 = /^##\s+(.+?)\s*#*\s*$/.exec(l);
    if (h1 && secoes.length === 1 && !secoes[0]!.linhas.some((x) => x.trim())) { tituloArquivo = semMarcacao(h1[1]!); continue; }
    if (h2) { secoes.push({ titulo: semMarcacao(h2[1]!), linhas: [] }); continue; }
    secoes.at(-1)!.linhas.push(l);
  }
  const base = `Boas práticas — ${tituloArquivo}`;
  const saida: TrechoGlobal[] = [];
  for (const s of secoes) {
    const titulo = (s.titulo ? `${base} › ${s.titulo}` : base).slice(0, 200);
    for (const texto of dividirEmTrechos(semMarcacao(s.linhas.join("\n")))) {
      saida.push({ ordem: saida.length, titulo, texto, textoBusca: normalizarBusca(`${titulo}\n${texto}`) });
    }
  }
  return saida;
}
