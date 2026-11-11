// Prepara a logo NO NAVEGADOR antes do envio (SPEC-007 R24): qualquer imagem comum (inclusive SVG) vira PNG, WebP ou JPEG
// de até 1024 px e 256 KB. O servidor continua validando tudo; aqui só se evita recusar o arquivo que a pessoa tem.
// SVG é desenhado num canvas e sai como imagem rasterizada: nenhum script do SVG chega ao servidor.
import { LOGO_MAX_BYTES, LOGO_MAX_LADO } from "@esquadro/core";

export type TipoSaida = "image/png" | "image/webp" | "image/jpeg";
const ACEITOS_DIRETO: readonly string[] = ["image/png", "image/jpeg", "image/webp"];
/** Arquivo de origem acima disso nem é aberto (protege a aba de imagens gigantes). */
export const ORIGEM_MAX_BYTES = 15 * 1024 * 1024;
/** Mais pixels que isso na imagem de origem: recusada (bomba de descompressão). */
export const ORIGEM_MAX_PIXELS = 40_000_000;
/** Lado usado para SVG sem dimensões declaradas. */
export const LADO_SVG_SEM_TAMANHO = 1024;
const LADO_MINIMO = 128;

export interface ImagemAberta { largura: number; altura: number; fechar(): void }
/** O que o navegador faz (injetável nos testes). */
export interface Navegador<I extends ImagemAberta = ImagemAberta> {
  abrir(arquivo: Blob): Promise<I | null>;
  /** Desenha a imagem em largura × altura (fundo branco quando `fundoBranco`) e codifica; null se o navegador não codifica o tipo. */
  codificar(img: I, largura: number, altura: number, tipo: TipoSaida, qualidade: number, fundoBranco: boolean): Promise<Blob | null>;
}

export type Preparo =
  | { ok: true; arquivo: Blob; tipo: TipoSaida; largura: number; altura: number; reduzida: boolean }
  | { ok: false; mensagem: string };

export const ehSvg = (a: { type: string; name?: string }) => a.type.toLowerCase() === "image/svg+xml" || /\.svgz?$/i.test(a.name ?? "");
const ehImagem = (a: { type: string; name?: string }) => a.type.toLowerCase().startsWith("image/") || ehSvg(a) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(a.name ?? "");

/** Maior tamanho que cabe em `max` mantendo a proporção (nunca aumenta). */
export function encaixar(largura: number, altura: number, max: number): { largura: number; altura: number } {
  const f = Math.min(1, max / Math.max(largura, altura));
  return { largura: Math.max(1, Math.round(largura * f)), altura: Math.max(1, Math.round(altura * f)) };
}

/** Mesma proporção com o maior lado = `lado` (pode ampliar; usado para SVG). */
export function escalar(largura: number, altura: number, lado: number): { largura: number; altura: number } {
  const f = lado / Math.max(largura, altura);
  return { largura: Math.max(1, Math.round(largura * f)), altura: Math.max(1, Math.round(altura * f)) };
}

const kb = (n: number) => `${Math.ceil(n / 1024)} KB`;

export async function prepararLogo<I extends ImagemAberta>(arquivo: Blob & { name?: string }, nav: Navegador<I>): Promise<Preparo> {
  if (!ehImagem(arquivo)) return { ok: false, mensagem: "Escolha um arquivo de imagem (PNG, JPEG, WebP, SVG…)." };
  if (arquivo.size <= 0) return { ok: false, mensagem: "O arquivo está vazio." };
  if (arquivo.size > ORIGEM_MAX_BYTES) return { ok: false, mensagem: `O arquivo tem ${kb(arquivo.size)}; o limite para abrir é 15 MB.` };

  const img = await nav.abrir(arquivo).catch(() => null);
  if (!img) return { ok: false, mensagem: "Não foi possível abrir esta imagem. Tente salvar a logo em PNG ou JPEG." };
  try {
    const svg = ehSvg(arquivo);
    let { largura, altura } = img;
    if (svg && (!largura || !altura)) ({ largura, altura } = { largura: LADO_SVG_SEM_TAMANHO, altura: LADO_SVG_SEM_TAMANHO });
    if (!(largura > 0 && altura > 0)) return { ok: false, mensagem: "Não foi possível ler as dimensões desta imagem." };
    if (!svg && largura * altura > ORIGEM_MAX_PIXELS) return { ok: false, mensagem: "A imagem tem pixels demais para ser usada como logo. Reduza e tente de novo." };

    // Já serve como está: não recodifica (mantém a qualidade original).
    const tipoOrigem = arquivo.type.toLowerCase();
    if (!svg && ACEITOS_DIRETO.includes(tipoOrigem) && arquivo.size <= LOGO_MAX_BYTES && Math.max(largura, altura) <= LOGO_MAX_LADO)
      return { ok: true, arquivo, tipo: tipoOrigem as TipoSaida, largura, altura, reduzida: false };

    // Tenta do maior lado permitido para baixo; em cada tamanho: PNG (sem perda, com transparência), WebP, JPEG (fundo branco).
    let lado = svg ? LOGO_MAX_LADO : Math.min(LOGO_MAX_LADO, Math.max(largura, altura));
    while (lado >= LADO_MINIMO) {
      // SVG é vetor: desenha no tamanho-alvo (amplia se preciso, fica nítido); imagem comum só reduz.
      const d = svg ? escalar(largura, altura, lado) : encaixar(largura, altura, lado);
      const tentativas: [TipoSaida, number, boolean][] = [
        ["image/png", 1, false],
        ["image/webp", 0.9, false], ["image/webp", 0.8, false], ["image/webp", 0.7, false],
        ["image/jpeg", 0.9, true], ["image/jpeg", 0.8, true], ["image/jpeg", 0.7, true],
      ];
      for (const [tipo, q, branco] of tentativas) {
        const b = await nav.codificar(img, d.largura, d.altura, tipo, q, branco);
        if (b && b.type === tipo && b.size > 0 && b.size <= LOGO_MAX_BYTES) return { ok: true, arquivo: b, tipo, largura: d.largura, altura: d.altura, reduzida: true };
      }
      lado = Math.floor(lado * 0.75);
    }
    return { ok: false, mensagem: "Não foi possível deixar esta logo com até 256 KB. Tente uma imagem mais simples." };
  } finally { img.fechar(); }
}

// ---------- implementação real (navegador) ----------
interface ImagemDom extends ImagemAberta { el: HTMLImageElement; url: string }

export const navegadorReal: Navegador<ImagemDom> = {
  abrir(arquivo) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(arquivo);
      const el = new Image();
      el.decoding = "async";
      el.onload = () => resolve({ el, url, largura: el.naturalWidth, altura: el.naturalHeight, fechar: () => URL.revokeObjectURL(url) });
      el.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      el.src = url;   // <img> nunca executa scripts de SVG
    });
  },
  codificar(img, largura, altura, tipo, qualidade, fundoBranco) {
    const canvas = document.createElement("canvas");
    canvas.width = largura; canvas.height = altura;
    const ctx = canvas.getContext("2d");
    if (!ctx) return Promise.resolve(null);
    if (fundoBranco) { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, largura, altura); }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img.el, 0, 0, largura, altura);
    return new Promise((resolve) => canvas.toBlob((b) => resolve(b), tipo, qualidade));
  },
};
