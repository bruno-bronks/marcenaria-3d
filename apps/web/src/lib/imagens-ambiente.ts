// Imagens do rascunho por fotos (F5.7, SPEC-006 R27 item 1; ADR-0028 §2): tudo é preparado NO NAVEGADOR antes do envio.
// Cada foto é decodificada, reduzida para no máximo 1280 px no lado maior (sem ampliar), desenhada num canvas com fundo
// branco e recodificada em JPEG. O canvas não copia metadados: EXIF (com a posição GPS), XMP e comentários ficam para trás.
// Um vídeo de até 60 s vira até 6 quadros espaçados, extraídos aqui; o arquivo de vídeo nunca sai do navegador.
// A lógica (limites, tamanhos, instantes, conferência dos bytes) é pura e testável; o navegador entra por interfaces.
import { encaixar } from "./preparar-logo";

export const MAX_IMAGENS = 6;
export const LADO_MAX = 1280;
/** Abaixo disso a foto perde detalhe demais para a estimativa: não reduz mais para caber. */
export const LADO_MIN = 480;
/** Limite do contrato (`ImagemAmbiente.dados`), em caracteres base64. */
export const BASE64_MAX = 700_000;
export const QUALIDADES = [0.8, 0.7, 0.6, 0.5] as const;
export const LEGENDA_MAX = 120;
/** Foto acima disso nem é aberta (protege a aba). Fotos de celular ficam bem abaixo. */
export const FOTO_MAX_BYTES = 40 * 1024 * 1024;
/** Mais pixels que isso: recusada (bomba de descompressão). Cobre câmeras de 108 MP. */
export const FOTO_MAX_PIXELS = 120_000_000;
export const VIDEO_MAX_SEGUNDOS = 60;
/** O vídeo é lido do disco por URL `blob:` e nunca enviado; o limite só evita arquivos absurdos. */
export const VIDEO_MAX_BYTES = 1024 * 1024 * 1024;

export interface ImagemPreparada {
  /** Identificador local (lista e remoção); não vai ao servidor. */
  id: string;
  tipo: "image/jpeg";
  /** JPEG em base64 (sem o prefixo `data:`), até `BASE64_MAX` caracteres. */
  dados: string;
  largura: number;
  altura: number;
  origem: "foto" | "video";
  /** Rótulo só da tela ("Foto 1", "Quadro em 0:12"); o nome do arquivo nunca é guardado nem enviado. */
  rotulo: string;
  legenda: string;
}

export type ResultadoFoto = { ok: true; imagem: ImagemPreparada } | { ok: false; mensagem: string };
export type ResultadoVideo = { ok: true; imagens: ImagemPreparada[] } | { ok: false; mensagem: string };

// ---------- lógica pura ----------

/** Tamanho em base64 de `bytes` bytes (com preenchimento). */
export const tamanhoBase64 = (bytes: number) => 4 * Math.ceil(bytes / 3);

/** `n` instantes (s) espaçados, no meio de cada fatia: evita o primeiro quadro (muitas vezes escuro) e o fim. */
export function instantesDosQuadros(duracao: number, n: number): number[] {
  if (!(duracao > 0) || !Number.isFinite(duracao) || n < 1) return [];
  const passo = duracao / n;
  return Array.from({ length: n }, (_, i) => Math.round((passo * (i + 0.5)) * 1000) / 1000);
}

/** "0:05", "1:00". */
export function minutosSegundos(s: number): string {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

/** Começa com o marcador SOI do JPEG (FF D8 FF). */
export const ehJpeg = (b: Uint8Array) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/** Marcadores dos segmentos do cabeçalho JPEG, do SOI até o SOS (onde começam os dados da imagem). */
export function marcadoresJpeg(b: Uint8Array): number[] {
  const out: number[] = [];
  if (!ehJpeg(b)) return out;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) break;
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; }   // preenchimento
    out.push(m);
    if (m === 0xda || m === 0xd9) break;  // SOS / EOI
    if (m >= 0xd0 && m <= 0xd7) { i += 2; continue; }
    const tam = (b[i + 2]! << 8) | b[i + 3]!;
    if (tam < 2) break;
    i += 2 + tam;
  }
  return out;
}

const ASSINATURA_EXIF = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];   // "Exif\0\0"
const contem = (b: Uint8Array, s: readonly number[]) => {
  outer: for (let i = 0; i + s.length <= b.length; i++) {
    for (let j = 0; j < s.length; j++) if (b[i + j] !== s[j]) continue outer;
    return true;
  }
  return false;
};

/** O JPEG traz EXIF/XMP (segmento APP1) ou a assinatura "Exif" em qualquer ponto? Conferência antes do envio. */
export const temMetadados = (b: Uint8Array) => marcadoresJpeg(b).includes(0xe1) || contem(b, ASSINATURA_EXIF);

export function bytesParaBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64ParaBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Largura e altura de um JPEG pelo segmento SOF (para conferir o que vai ser enviado). */
export function dimensoesJpeg(b: Uint8Array): { largura: number; altura: number } | null {
  if (!ehJpeg(b)) return null;
  let i = 2;
  while (i + 8 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; }
    const tam = (b[i + 2]! << 8) | b[i + 3]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { altura: (b[i + 5]! << 8) | b[i + 6]!, largura: (b[i + 7]! << 8) | b[i + 8]! };
    if (m === 0xda || tam < 2) return null;
    i += 2 + tam;
  }
  return null;
}

const EXT_FOTO = /\.(jpe?g|png|webp|heic|heif|gif|bmp|avif)$/i;
const EXT_VIDEO = /\.(mp4|m4v|mov|webm|3gp|ogv)$/i;
type Arquivo = { type: string; name?: string };
export const ehSvg = (a: Arquivo) => a.type.toLowerCase().startsWith("image/svg") || /\.svgz?$/i.test(a.name ?? "");
export const ehArquivoFoto = (a: Arquivo) => !ehSvg(a) && (a.type.toLowerCase().startsWith("image/") || EXT_FOTO.test(a.name ?? ""));
export const ehArquivoVideo = (a: Arquivo) => a.type.toLowerCase().startsWith("video/") || EXT_VIDEO.test(a.name ?? "");

/** Quantas imagens ainda cabem. */
export const vagas = (atuais: number) => Math.max(0, MAX_IMAGENS - atuais);

const mb = (n: number) => `${Math.round(n / (1024 * 1024))} MB`;
const nomeCurto = (a: { name?: string }) => {
  const n = (a.name ?? "").trim();
  return n ? `"${n.length > 40 ? `${n.slice(0, 37)}…` : n}"` : "escolhido";
};

// ---------- navegador (injetável) ----------

export interface Fonte { largura: number; altura: number; fechar(): void }
/** Desenha a fonte em largura × altura sobre fundo branco e codifica em JPEG; null se não conseguiu. */
export interface Codificador<F> { codificar(fonte: F, largura: number, altura: number, qualidade: number): Promise<Blob | null> }
export interface NavegadorFotos<F extends Fonte = Fonte> extends Codificador<F> { abrir(arquivo: Blob): Promise<F | null> }
/**
 * Limites do preparo. Sem opções valem os do rascunho por fotos (1280 px, `BASE64_MAX`); o "móvel na foto" (SPEC-008 R17)
 * usa 2048 px e fica na memória do aparelho, sem o limite do contrato de envio.
 */
export interface OpcoesPreparo {
  /** Maior lado, em px (padrão `LADO_MAX`). */
  ladoMax?: number;
  /** Maior tamanho do JPEG em base64 (padrão `BASE64_MAX`). */
  base64Max?: number;
  /** Para onde a foto vai, nas mensagens de erro: "para {finalidade}" (padrão "o envio"). */
  finalidade?: string;
}

export interface VideoAberto extends Fonte {
  /** Segundos; pode vir `Infinity`/`NaN` se o navegador não souber. */
  duracao: number;
  /** Vai até o instante e espera o quadro ficar pronto para desenhar; false se não conseguiu. */
  irPara(segundos: number): Promise<boolean>;
}
export interface NavegadorVideo<V extends VideoAberto = VideoAberto> extends Codificador<V> { abrirVideo(arquivo: Blob): Promise<V | null> }

/**
 * Codifica do maior lado permitido para baixo, e em cada lado da qualidade 0,8 para baixo, até caber em `BASE64_MAX`.
 * O resultado precisa ser JPEG de verdade (SOI) e sem metadados; se o navegador devolver outra coisa, não é enviado.
 */
export async function codificarAteCaber<F>(fonte: F, largura: number, altura: number, c: Codificador<F>, opcoes: OpcoesPreparo = {}): Promise<{ dados: string; largura: number; altura: number } | null> {
  const base64Max = opcoes.base64Max ?? BASE64_MAX;
  let lado = Math.min(opcoes.ladoMax ?? LADO_MAX, Math.max(largura, altura));
  for (;;) {
    const d = encaixar(largura, altura, lado);
    for (const q of QUALIDADES) {
      const blob = await c.codificar(fonte, d.largura, d.altura, q).catch(() => null);
      if (!blob || blob.size <= 0 || tamanhoBase64(blob.size) > base64Max) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!ehJpeg(bytes) || temMetadados(bytes)) return null;
      return { dados: bytesParaBase64(bytes), largura: d.largura, altura: d.altura };
    }
    if (lado <= LADO_MIN) return null;
    lado = Math.max(LADO_MIN, Math.floor(lado * 0.8));
  }
}

export async function prepararFoto<F extends Fonte>(arquivo: Blob & { name?: string }, nav: NavegadorFotos<F>, id: string, rotulo: string, opcoes: OpcoesPreparo = {}): Promise<ResultadoFoto> {
  if (!ehArquivoFoto(arquivo)) return { ok: false, mensagem: `O arquivo ${nomeCurto(arquivo)} não é uma foto. Use JPEG, PNG ou WebP.` };
  if (arquivo.size <= 0) return { ok: false, mensagem: `O arquivo ${nomeCurto(arquivo)} está vazio.` };
  if (arquivo.size > FOTO_MAX_BYTES) return { ok: false, mensagem: `A foto ${nomeCurto(arquivo)} tem ${mb(arquivo.size)}; o limite para abrir é ${mb(FOTO_MAX_BYTES)}.` };
  const img = await nav.abrir(arquivo).catch(() => null);
  if (!img) return { ok: false, mensagem: `Não foi possível abrir a foto ${nomeCurto(arquivo)}. Se for HEIC do iPhone, salve em JPEG (ou use "Mais compatível" na câmera) e tente de novo.` };
  try {
    const { largura, altura } = img;
    if (!(largura > 0 && altura > 0)) return { ok: false, mensagem: `Não foi possível ler as dimensões da foto ${nomeCurto(arquivo)}.` };
    if (largura * altura > FOTO_MAX_PIXELS) return { ok: false, mensagem: `A foto ${nomeCurto(arquivo)} tem pixels demais. Reduza e tente de novo.` };
    const r = await codificarAteCaber(img, largura, altura, nav, opcoes);
    if (!r) return { ok: false, mensagem: `Não foi possível preparar a foto ${nomeCurto(arquivo)} para ${opcoes.finalidade ?? "o envio"}. Tente outra foto.` };
    return { ok: true, imagem: { id, tipo: "image/jpeg", ...r, origem: "foto", rotulo, legenda: "" } };
  } finally { img.fechar(); }
}

/**
 * Extrai até `n` quadros espaçados de um vídeo local de até 60 s. `gerarId` dá o id de cada quadro.
 * Quadros que o navegador não consegue desenhar são pulados; nenhum quadro → mensagem.
 */
export async function extrairQuadros<V extends VideoAberto>(arquivo: Blob & { name?: string }, nav: NavegadorVideo<V>, n: number, gerarId: () => string, opcoes: OpcoesPreparo = {}): Promise<ResultadoVideo> {
  if (!ehArquivoVideo(arquivo)) return { ok: false, mensagem: `O arquivo ${nomeCurto(arquivo)} não é um vídeo. Use MP4, MOV ou WebM.` };
  if (n < 1) return { ok: false, mensagem: `Já há ${MAX_IMAGENS} imagens. Remova alguma para extrair quadros do vídeo.` };
  if (arquivo.size <= 0) return { ok: false, mensagem: `O arquivo ${nomeCurto(arquivo)} está vazio.` };
  if (arquivo.size > VIDEO_MAX_BYTES) return { ok: false, mensagem: `O vídeo tem ${mb(arquivo.size)}; o limite é ${mb(VIDEO_MAX_BYTES)}. Use um vídeo mais curto.` };
  const v = await nav.abrirVideo(arquivo).catch(() => null);
  if (!v) return { ok: false, mensagem: `Não foi possível abrir o vídeo ${nomeCurto(arquivo)} neste navegador. Tente em MP4 ou escolha fotos.` };
  try {
    if (!Number.isFinite(v.duracao) || v.duracao <= 0) return { ok: false, mensagem: "Não foi possível ler a duração do vídeo. Tente em MP4 ou escolha fotos." };
    if (v.duracao > VIDEO_MAX_SEGUNDOS + 0.5)
      return { ok: false, mensagem: `O vídeo tem ${minutosSegundos(v.duracao)}; o limite é de ${VIDEO_MAX_SEGUNDOS} segundos. Corte o vídeo ou escolha fotos.` };
    if (!(v.largura > 0 && v.altura > 0)) return { ok: false, mensagem: "Não foi possível ler as dimensões do vídeo." };
    const imagens: ImagemPreparada[] = [];
    for (const t of instantesDosQuadros(v.duracao, Math.min(n, MAX_IMAGENS))) {
      if (!(await v.irPara(t).catch(() => false))) continue;
      const r = await codificarAteCaber(v, v.largura, v.altura, nav, opcoes);
      if (r) imagens.push({ id: gerarId(), tipo: "image/jpeg", ...r, origem: "video", rotulo: `Quadro em ${minutosSegundos(t)}`, legenda: "" });
    }
    if (!imagens.length) return { ok: false, mensagem: "Não foi possível extrair quadros deste vídeo. Tente em MP4 ou escolha fotos." };
    return { ok: true, imagens };
  } finally { v.fechar(); }
}

// ---------- implementação real (navegador) ----------

function desenhar(fonte: CanvasImageSource, largura: number, altura: number, qualidade: number): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = largura; canvas.height = altura;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, largura, altura);   // PNG com transparência não vira preto no JPEG
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(fonte, 0, 0, largura, altura);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", qualidade));
}

interface FonteDom extends Fonte { el: CanvasImageSource }

/** Fotos: `createImageBitmap` aplica a orientação do EXIF nos pixels antes de o EXIF ser descartado. */
export const navegadorFotosReal: NavegadorFotos<FonteDom> = {
  async abrir(arquivo) {
    if (typeof createImageBitmap === "function") {
      try {
        const bmp = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
        return { el: bmp, largura: bmp.width, altura: bmp.height, fechar: () => bmp.close() };
      } catch { /* formato que o bitmap não abre: tenta pelo <img> */ }
    }
    return new Promise((resolve) => {
      const url = URL.createObjectURL(arquivo);
      const el = new Image();
      el.decoding = "async";
      el.onload = () => resolve({ el, largura: el.naturalWidth, altura: el.naturalHeight, fechar: () => URL.revokeObjectURL(url) });
      el.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      el.src = url;
    });
  },
  codificar: (f, l, a, q) => desenhar(f.el, l, a, q),
};

interface VideoDom extends VideoAberto { el: HTMLVideoElement }

const esperar = (el: HTMLElement, eventos: string[], ms: number) => new Promise<boolean>((resolve) => {
  const fim = (ok: boolean) => { clearTimeout(t); for (const e of eventos) el.removeEventListener(e, ouvir); el.removeEventListener("error", falhou); resolve(ok); };
  const ouvir = () => fim(true);
  const falhou = () => fim(false);
  const t = setTimeout(() => fim(false), ms);
  for (const e of eventos) el.addEventListener(e, ouvir, { once: true });
  el.addEventListener("error", falhou, { once: true });
});

/** Vídeo: elemento <video> fora do documento, sem som, lido por URL `blob:` (CSP `media-src blob:`). */
export const navegadorVideoReal: NavegadorVideo<VideoDom> = {
  async abrirVideo(arquivo) {
    const url = URL.createObjectURL(arquivo);
    const el = document.createElement("video");
    const fechar = () => { el.removeAttribute("src"); el.load(); URL.revokeObjectURL(url); };
    el.muted = true; el.playsInline = true; el.preload = "auto";
    const pronto = esperar(el, ["loadeddata"], 15_000);
    el.src = url;
    if (!(await pronto) || !el.videoWidth) { fechar(); return null; }
    let duracao = el.duration;
    if (!Number.isFinite(duracao)) {
      // WebM gravado no navegador pode vir sem duração: pular para o fim faz o navegador descobri-la.
      const achou = esperar(el, ["durationchange", "seeked"], 5_000);
      el.currentTime = Number.MAX_SAFE_INTEGER;
      await achou;
      duracao = el.duration;
    }
    return {
      el, duracao, largura: el.videoWidth, altura: el.videoHeight, fechar,
      async irPara(s) {
        if (Math.abs(el.currentTime - s) < 0.001 && el.readyState >= 2) return true;
        const ok = esperar(el, ["seeked"], 8_000);
        el.currentTime = s;
        return (await ok) && el.readyState >= 2;
      },
    };
  },
  codificar: (v, l, a, q) => desenhar(v.el, l, a, q),
};
