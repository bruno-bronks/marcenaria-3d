// SPEC-007 R24 — documento, contraste da cor e inspeção da logo pelos magic bytes (bytes mínimos montados aqui).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CONTRASTE_MINIMO, LOGO_MAX_BYTES, LOGO_MAX_LADO, contrasteComBranco, corComContraste, inspecionarImagem, logoDentroDosLimites, validarDocumento,
} from "../src";

// ---------- montadores de imagens mínimas ----------
const txt = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be16 = (n: number) => [(n >> 8) & 255, n & 255];
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const le32 = (n: number) => [...le24(n), (n >>> 24) & 255];
const u8 = (...partes: (number | number[])[]) => Uint8Array.from(partes.flat());

const ASSINATURA_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (w: number, h: number, tamIhdr = 13) => u8(ASSINATURA_PNG, be32(tamIhdr), txt("IHDR"), be32(w), be32(h), [8, 6, 0, 0, 0], be32(0));

const segmento = (marcador: number, dados: number[]) => [0xff, marcador, ...be16(dados.length + 2), ...dados];
const sof = (marcador: number, w: number, h: number) => segmento(marcador, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const APP0 = segmento(0xe0, [...txt("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const DQT = segmento(0xdb, [0, ...new Array<number>(64).fill(1)]);
const DHT = segmento(0xc4, [0, ...new Array<number>(16).fill(0)]);
const jpeg = (w: number, h: number, marcador = 0xc0, antes: number[] = []) =>
  u8([0xff, 0xd8], APP0, antes, DQT, sof(marcador, w, h), segmento(0xda, [1, 1, 0, 0, 0x3f, 0]), [0x12, 0x34, 0xff, 0xd9]);

const riff = (bloco: string, dados: number[]) => u8(txt("RIFF"), le32(4 + 8 + dados.length), txt("WEBP"), txt(bloco), le32(dados.length), dados);
const webpVp8 = (w: number, h: number, inicio = [0x9d, 0x01, 0x2a]) => riff("VP8 ", [0x10, 0x02, 0x00, ...inicio, ...le16(w), ...le16(h), 0, 0]);
const webpVp8l = (w: number, h: number, assinatura = 0x2f) => {
  const bits = (w - 1) | ((h - 1) << 14);   // 14 + 14 bits, depois alfa (1) e versão (3)
  return riff("VP8L", [assinatura, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]);
};
const webpVp8x = (w: number, h: number) => riff("VP8X", [0x10, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

describe("validarDocumento (CPF/CNPJ)", () => {
  it.each(["52998224725", "11144477735", "11222333000181", "33000167000101", "06990590000123"])("válido: %s", (d) => {
    expect(validarDocumento(d)).toBe(true);
  });

  it.each([
    ["52998224724", "segundo dígito do CPF errado"], ["52998224715", "primeiro dígito do CPF errado"],
    ["11222333000182", "segundo dígito do CNPJ errado"], ["11222333000171", "primeiro dígito do CNPJ errado"],
    ["00000000000", "CPF repetido"], ["11111111111", "CPF repetido"], ["99999999999", "CPF repetido"],
    ["00000000000000", "CNPJ repetido"], ["22222222222222", "CNPJ repetido"],
    ["529.982.247-25", "com pontuação"], ["5299822472", "10 dígitos"], ["529982247250", "12 dígitos"], ["112223330001811", "15 dígitos"],
    ["", "vazio"], ["5299822472a", "letra"], [" 52998224725", "espaço"],
  ])("inválido: %s (%s)", (d) => {
    expect(validarDocumento(d)).toBe(false);
  });

  it("não aceita o que não é texto", () => {
    expect(validarDocumento(52998224725 as unknown as string)).toBe(false);
  });

  it("propriedade: alterar um único dígito de um documento válido o torna inválido", () => {
    fc.assert(fc.property(fc.constantFrom("52998224725", "11222333000181"), fc.nat(), fc.integer({ min: 1, max: 9 }), (doc, pos, delta) => {
      const i = pos % doc.length;
      const trocado = doc.slice(0, i) + String((Number(doc[i]) + delta) % 10) + doc.slice(i + 1);
      expect(validarDocumento(trocado)).toBe(false);
    }));
  });
});

describe("contraste com texto branco (WCAG 2.x)", () => {
  it("extremos: preto 21:1, branco 1:1", () => {
    expect(contrasteComBranco("#000000")).toBeCloseTo(21, 5);
    expect(contrasteComBranco("#ffffff")).toBeCloseTo(1, 5);
  });

  it("valores de referência e a regra dos 4,5", () => {
    expect(contrasteComBranco("#767676")).toBeCloseTo(4.54, 2);   // cinza mínimo AA conhecido
    expect(contrasteComBranco("#777777")).toBeCloseTo(4.48, 2);
    expect(contrasteComBranco("#0000FF")).toBeCloseTo(8.59, 2);
    expect(contrasteComBranco("#ff0000")).toBeCloseTo(4, 2);
    expect(CONTRASTE_MINIMO).toBe(4.5);
    expect(corComContraste("#767676")).toBe(true);
    expect(corComContraste("#777777")).toBe(false);
    expect(corComContraste("#1d4ed8")).toBe(true);
    expect(corComContraste("#facc15")).toBe(false);   // amarelo: texto branco ilegível
  });

  it.each(["", "#fff", "1d4ed8", "#1d4ed8ff", "#gggggg", "red", "#1D4ED8 "])("formato inválido: %j", (c) => {
    expect(contrasteComBranco(c)).toBeNull();
    expect(corComContraste(c)).toBe(false);
  });

  it("não aceita o que não é texto", () => {
    expect(contrasteComBranco(0 as unknown as string)).toBeNull();
  });

  it("propriedade: a razão fica entre 1 e 21 e não depende de maiúsculas", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 0xffffff }), (n) => {
      const hex = `#${n.toString(16).padStart(6, "0")}`;
      const r = contrasteComBranco(hex)!;
      expect(r).toBeGreaterThanOrEqual(1 - 1e-9);
      expect(r).toBeLessThanOrEqual(21 + 1e-9);
      expect(contrasteComBranco(hex.toUpperCase())).toBe(r);
    }));
  });
});

describe("inspecionarImagem: formatos aceitos", () => {
  it("PNG pelo IHDR", () => {
    expect(inspecionarImagem(png(640, 480))).toEqual({ tipo: "image/png", largura: 640, altura: 480 });
    expect(inspecionarImagem(png(1, 1))).toEqual({ tipo: "image/png", largura: 1, altura: 1 });
  });

  it("JPEG baseline (SOF0), estendido (SOF1) e progressivo (SOF2), pulando APP0, DQT e DHT", () => {
    expect(inspecionarImagem(jpeg(800, 600))).toEqual({ tipo: "image/jpeg", largura: 800, altura: 600 });
    expect(inspecionarImagem(jpeg(300, 200, 0xc1))).toEqual({ tipo: "image/jpeg", largura: 300, altura: 200 });
    expect(inspecionarImagem(jpeg(1024, 768, 0xc2, DHT))).toEqual({ tipo: "image/jpeg", largura: 1024, altura: 768 });
  });

  it("JPEG com bytes de preenchimento e marcadores sem segmento antes do quadro", () => {
    const b = u8([0xff, 0xd8], [0xff, 0xff, 0xff, 0x01], [0xff, 0xd0], APP0, sof(0xc0, 50, 40));
    expect(inspecionarImagem(b)).toEqual({ tipo: "image/jpeg", largura: 50, altura: 40 });
  });

  it("WebP com perda (VP8), sem perda (VP8L) e estendido (VP8X)", () => {
    expect(inspecionarImagem(webpVp8(320, 240))).toEqual({ tipo: "image/webp", largura: 320, altura: 240 });
    expect(inspecionarImagem(webpVp8(16383, 1))).toEqual({ tipo: "image/webp", largura: 16383, altura: 1 });
    expect(inspecionarImagem(webpVp8l(1000, 500))).toEqual({ tipo: "image/webp", largura: 1000, altura: 500 });
    expect(inspecionarImagem(webpVp8l(16384, 16384))).toEqual({ tipo: "image/webp", largura: 16384, altura: 16384 });
    expect(inspecionarImagem(webpVp8l(1, 1))).toEqual({ tipo: "image/webp", largura: 1, altura: 1 });
    expect(inspecionarImagem(webpVp8x(1024, 77))).toEqual({ tipo: "image/webp", largura: 1024, altura: 77 });
  });

  it("aceita Uint8Array que é visão de um buffer maior (como o Buffer do Node)", () => {
    const grande = new Uint8Array(100);
    grande.set(png(10, 20), 30);
    expect(inspecionarImagem(grande.subarray(30, 30 + 33))).toEqual({ tipo: "image/png", largura: 10, altura: 20 });
  });
});

describe("inspecionarImagem: entradas maliciosas ou estranhas devolvem null", () => {
  const svg = u8(txt('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(document.cookie)</script></svg>'));
  it.each<[string, Uint8Array]>([
    ["SVG com <script>", svg],
    ["SVG sem declaração", u8(txt("<svg onload=alert(1)></svg>"))],
    ["GIF", u8(txt("GIF89a"), le16(10), le16(10), 0, 0, 0)],
    ["texto", u8(txt("olá, não sou imagem"))],
    ["HTML", u8(txt("<!doctype html><script>fetch('/x')</script>"))],
    ["vazio", u8()],
    ["só a assinatura PNG", u8(ASSINATURA_PNG)],
    ["PNG truncado no IHDR", png(10, 10).slice(0, 23)],
    ["PNG com IHDR de tamanho errado", png(10, 10, 14)],
    ["PNG sem IHDR primeiro", u8(ASSINATURA_PNG, be32(13), txt("IDAT"), be32(10), be32(10), [8, 6, 0, 0, 0])],
    ["PNG com largura zero", png(0, 10)],
    ["PNG com altura zero", png(10, 0)],
    ["PNG com largura absurda (2^32 − 1)", png(0xffffffff, 10)],
    ["PNG com altura acima de 2^31 − 1", png(10, 0x80000000)],
    ["JPEG só com SOI", u8([0xff, 0xd8, 0xff])],
    ["JPEG truncado antes do quadro", jpeg(10, 10).slice(0, 30)],
    ["JPEG truncado dentro do SOF", u8([0xff, 0xd8], sof(0xc0, 10, 10).slice(0, 8))],
    ["JPEG com dados (SOS) antes do quadro", u8([0xff, 0xd8], APP0, segmento(0xda, [1, 1, 0]), sof(0xc0, 10, 10))],
    ["JPEG que termina (EOI) sem quadro", u8([0xff, 0xd8], APP0, [0xff, 0xd9])],
    ["JPEG com segmento de tamanho absurdo", u8([0xff, 0xd8], [0xff, 0xe1, 0xff, 0xff, 0, 0, 0])],
    ["JPEG com segmento de tamanho menor que 2", u8([0xff, 0xd8], [0xff, 0xe0, 0x00, 0x01], sof(0xc0, 10, 10))],
    ["JPEG com lixo onde deveria haver marcador", u8([0xff, 0xd8], [0x00, 0xc0], sof(0xc0, 10, 10))],
    ["JPEG que acaba em preenchimento", u8([0xff, 0xd8], [0xff, 0xff, 0xff])],
    ["JPEG sem bytes do tamanho", u8([0xff, 0xd8], [0xff, 0xe0, 0x00])],
    ["JPEG com SOF curto demais", u8([0xff, 0xd8], segmento(0xc0, [8, 0, 10, 0]), [0, 0, 0, 0])],
    ["JPEG com largura zero", jpeg(0, 10)],
    ["JPEG com altura zero (DNL)", jpeg(10, 0)],
    ["RIFF que não é WebP (WAVE)", u8(txt("RIFF"), le32(100), txt("WAVE"), txt("fmt "), le32(16), new Array<number>(16).fill(0))],
    ["RIFF curto", u8(txt("RIFF"), le32(4), txt("WEBP"))],
    ["WebP com bloco desconhecido", riff("ALPH", new Array<number>(20).fill(0))],
    ["WebP VP8 truncado", webpVp8(10, 10).slice(0, 28)],
    ["WebP VP8 sem código de início", webpVp8(10, 10, [0x9d, 0x01, 0x2b])],
    ["WebP VP8 sem código de início (1º byte)", webpVp8(10, 10, [0x9c, 0x01, 0x2a])],
    ["WebP VP8 sem código de início (2º byte)", webpVp8(10, 10, [0x9d, 0x02, 0x2a])],
    ["WebP VP8 com largura zero", webpVp8(0, 10)],
    ["WebP VP8 com altura zero", webpVp8(10, 0)],
    ["WebP VP8L sem assinatura", webpVp8l(10, 10, 0x2e)],
    ["WebP VP8L truncado", webpVp8l(10, 10).slice(0, 24)],
    ["WebP VP8X truncado", webpVp8x(10, 10).slice(0, 29)],
  ])("%s", (_nome, bytes) => {
    expect(inspecionarImagem(bytes)).toBeNull();
  });

  it("o que não é Uint8Array", () => {
    expect(inspecionarImagem("\x89PNG" as unknown as Uint8Array)).toBeNull();
    expect(inspecionarImagem([...png(1, 1)] as unknown as Uint8Array)).toBeNull();
  });

  it("propriedade: bytes quaisquer nunca lançam e, se reconhecidos, têm lados positivos", () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 64 }), fc.constantFrom(ASSINATURA_PNG, [0xff, 0xd8, 0xff], txt("RIFF")), fc.boolean(), (resto, cab, comCab) => {
      const r = inspecionarImagem(comCab ? u8(cab, [...resto]) : resto);
      if (r) { expect(r.largura).toBeGreaterThan(0); expect(r.altura).toBeGreaterThan(0); }
    }), { numRuns: 2000 });
  });

  it("propriedade: qualquer corte de uma imagem válida antes das dimensões devolve null", () => {
    for (const [img, minimo] of [[png(10, 10), 24], [jpeg(10, 10), 2 + APP0.length + DQT.length + sof(0xc0, 10, 10).length], [webpVp8(10, 10), 30], [webpVp8l(10, 10), 25], [webpVp8x(10, 10), 30]] as const) {
      for (let n = 0; n < minimo; n++) expect(inspecionarImagem(img.slice(0, n)), `corte em ${n}`).toBeNull();
      expect(inspecionarImagem(img.slice(0, minimo))).not.toBeNull();
    }
  });
});

describe("limites da logo (R24)", () => {
  it("256 KB e 1024 px no maior lado", () => {
    expect(LOGO_MAX_BYTES).toBe(262144);
    expect(LOGO_MAX_LADO).toBe(1024);
    const ok = { tipo: "image/png" as const, largura: 1024, altura: 1024 };
    expect(logoDentroDosLimites(LOGO_MAX_BYTES, ok)).toBe(true);
    expect(logoDentroDosLimites(LOGO_MAX_BYTES + 1, ok)).toBe(false);
    expect(logoDentroDosLimites(100, { ...ok, largura: 1025 })).toBe(false);
    expect(logoDentroDosLimites(100, { ...ok, altura: 1025 })).toBe(false);
  });
});
