// Regras puras do perfil da empresa (SPEC-007 R24): documento (CPF/CNPJ), contraste da cor e inspeção da logo.
// Sem I/O, sem Buffer do Node: a imagem chega como Uint8Array e só o cabeçalho é lido (nada é decodificado).

const soDigitos = (s: string) => /^[0-9]+$/.test(s);

/** Dígito verificador módulo 11 com os pesos dados (regra comum a CPF e CNPJ). */
function dv(digitos: number[], pesos: number[]): number {
  let soma = 0;
  for (let i = 0; i < pesos.length; i++) soma += digitos[i]! * pesos[i]!;
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
}

const PESOS_CPF_1 = [10, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CPF_2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CNPJ_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CNPJ_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

/**
 * CPF (11 dígitos) ou CNPJ (14 dígitos), só números, com os dois dígitos verificadores conferidos.
 * Sequências repetidas (000…, 111…) passam no cálculo, mas não são documentos: são recusadas.
 */
export function validarDocumento(s: string): boolean {
  if (typeof s !== "string" || !soDigitos(s) || (s.length !== 11 && s.length !== 14)) return false;
  if (/^(\d)\1+$/.test(s)) return false;
  const d = [...s].map(Number);
  const [p1, p2] = s.length === 11 ? [PESOS_CPF_1, PESOS_CPF_2] : [PESOS_CNPJ_1, PESOS_CNPJ_2];
  return dv(d, p1) === d[p1.length] && dv(d, p2) === d[p2.length];
}

/** Contraste mínimo do texto branco sobre a cor principal (WCAG 2.x, AA para texto normal). */
export const CONTRASTE_MINIMO = 4.5;

const linear = (c8: number) => {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** Razão de contraste WCAG 2.x entre `#RRGGBB` e o branco (1 a 21). Cor fora do formato: null. */
export function contrasteComBranco(hex: string): number | null {
  if (typeof hex !== "string" || !/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  const [r, g, b] = [1, 3, 5].map((i) => linear(parseInt(hex.slice(i, i + 2), 16)));
  const l = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return 1.05 / (l + 0.05);
}

/** A cor serve de fundo para texto branco (R24)? */
export const corComContraste = (hex: string): boolean => (contrasteComBranco(hex) ?? 0) >= CONTRASTE_MINIMO;

export type TipoImagem = "image/png" | "image/jpeg" | "image/webp";
export interface InfoImagem { tipo: TipoImagem; largura: number; altura: number }

/** Limites da logo (R24). */
export const LOGO_MAX_BYTES = 256 * 1024;
export const LOGO_MAX_LADO = 1024;

const be16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const be32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const le16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const le24 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const ascii = (b: Uint8Array, i: number, s: string) => {
  for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false;
  return true;
};
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const LADO_MAX_PNG = 0x7fffffff;   // PNG: até 2^31 − 1

function png(b: Uint8Array): InfoImagem | null {
  // assinatura (8) + comprimento do IHDR (4) + "IHDR" (4) + largura (4) + altura (4)
  if (b.length < 24 || be32(b, 8) !== 13 || !ascii(b, 12, "IHDR")) return null;
  const largura = be32(b, 16), altura = be32(b, 20);
  if (largura === 0 || altura === 0 || largura > LADO_MAX_PNG || altura > LADO_MAX_PNG) return null;
  return { tipo: "image/png", largura, altura };
}

/** SOF0…SOF15, menos DHT (C4), JPG (C8) e DAC (CC), que usam a mesma faixa. */
const ehSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

function jpeg(b: Uint8Array): InfoImagem | null {
  let p = 2;
  while (p < b.length) {
    if (b[p] !== 0xff) return null;
    while (p < b.length && b[p] === 0xff) p++;   // bytes de preenchimento
    if (p >= b.length) return null;
    const m = b[p++]!;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) continue;   // marcadores sem segmento (TEM, RSTn, SOI)
    if (m === 0xd9 || m === 0xda) return null;               // fim ou dados antes do quadro: sem dimensões
    if (p + 2 > b.length) return null;
    const tam = be16(b, p);
    if (tam < 2 || p + tam > b.length) return null;
    if (ehSof(m)) {
      if (tam < 7) return null;
      const altura = be16(b, p + 3), largura = be16(b, p + 5);   // comprimento (2) + precisão (1) + altura + largura
      return largura && altura ? { tipo: "image/jpeg", largura, altura } : null;
    }
    p += tam;
  }
  return null;
}

function webp(b: Uint8Array): InfoImagem | null {
  if (b.length < 20 || !ascii(b, 8, "WEBP")) return null;
  const blocos = [["VP8 ", 30], ["VP8L", 25], ["VP8X", 30]] as const;
  const bloco = blocos.find(([nome, min]) => ascii(b, 12, nome) && b.length >= min);
  if (!bloco) return null;
  const d = 20;   // dados do primeiro bloco
  let largura: number, altura: number;
  if (bloco[0] === "VP8 ") {
    // quadro-chave: 3 bytes de cabeçalho + código de início 9D 01 2A + largura e altura (14 bits cada)
    if (b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a) return null;
    largura = le16(b, d + 6) & 0x3fff;
    altura = le16(b, d + 8) & 0x3fff;
  } else if (bloco[0] === "VP8L") {
    if (b[d] !== 0x2f) return null;
    largura = 1 + (b[d + 1]! | ((b[d + 2]! & 0x3f) << 8));
    altura = 1 + ((b[d + 2]! >> 6) | (b[d + 3]! << 2) | ((b[d + 4]! & 0x0f) << 10));
  } else {
    largura = 1 + le24(b, d + 4);
    altura = 1 + le24(b, d + 7);
  }
  return largura && altura ? { tipo: "image/webp", largura, altura } : null;
}

/**
 * Identifica PNG, JPEG ou WebP pelos *magic bytes* e lê largura e altura do cabeçalho.
 * Qualquer outra coisa (SVG, GIF, texto, arquivo truncado ou cabeçalho incoerente) devolve null.
 */
export function inspecionarImagem(bytes: Uint8Array): InfoImagem | null {
  if (!(bytes instanceof Uint8Array)) return null;
  if (bytes.length >= 8 && PNG.every((v, i) => bytes[i] === v)) return png(bytes);
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return jpeg(bytes);
  if (bytes.length >= 12 && ascii(bytes, 0, "RIFF")) return webp(bytes);
  return null;
}

/** A logo cabe nos limites de R24 (tamanho e maior lado)? */
export const logoDentroDosLimites = (bytes: number, info: InfoImagem) =>
  bytes <= LOGO_MAX_BYTES && info.largura <= LOGO_MAX_LADO && info.altura <= LOGO_MAX_LADO;
