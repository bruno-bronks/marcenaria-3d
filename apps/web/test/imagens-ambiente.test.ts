// F5.7 (SPEC-006 R27 item 1; ADR-0028 §2): preparo das imagens no navegador. O jsdom não tem canvas que codifique JPEG, então o
// navegador entra simulado; a codificação real (redimensionamento e ausência de EXIF) é coberta no E2E (e2e/rascunho-fotos.spec.ts).
import { describe, expect, it, vi } from "vitest";
import {
  BASE64_MAX, FOTO_MAX_BYTES, LADO_MAX, LADO_MIN, MAX_IMAGENS, base64ParaBytes, bytesParaBase64, codificarAteCaber, dimensoesJpeg, ehArquivoFoto,
  ehArquivoVideo, ehJpeg, extrairQuadros, instantesDosQuadros, marcadoresJpeg, minutosSegundos, prepararFoto, tamanhoBase64, temMetadados, vagas,
  type Fonte, type NavegadorFotos, type NavegadorVideo, type VideoAberto,
} from "../src/lib/imagens-ambiente";

/** JPEG mínimo bem formado (SOI, APP0 JFIF, [APP1 EXIF], SOF0, SOS, dados, EOI) com `preenchimento` bytes de dados. */
function jpeg(o: { largura?: number; altura?: number; exif?: boolean; preenchimento?: number } = {}): Uint8Array {
  const seg = (m: number, corpo: number[]) => [0xff, m, ((corpo.length + 2) >> 8) & 0xff, (corpo.length + 2) & 0xff, ...corpo];
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const l = o.largura ?? 640, a = o.altura ?? 480;
  // EXIF com IFD0 (orientação 1) e um texto que imita a posição GPS.
  const tiff = [...ascii("MM"), 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0];
  const cabeca = [
    0xff, 0xd8,
    ...seg(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...(o.exif ? seg(0xe1, [...ascii("Exif"), 0, 0, ...tiff, ...ascii("GPS -23.5505,-46.6333")]) : []),
    ...seg(0xc0, [8, (a >> 8) & 0xff, a & 0xff, (l >> 8) & 0xff, l & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    ...seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]),
  ];
  const n = o.preenchimento ?? 32;
  const out = new Uint8Array(cabeca.length + n + 2);
  out.set(cabeca);
  out.fill(0x55, cabeca.length, cabeca.length + n);
  out.set([0xff, 0xd9], cabeca.length + n);
  return out;
}
/** Blob de JPEG que só monta os bytes se forem lidos (o tamanho vem antes): fotos "pesadas" sem gastar memória no teste. */
const jpegPreguicoso = (o: Parameters<typeof jpeg>[0], tipo = "image/jpeg") => {
  const size = jpeg({ ...o, preenchimento: 0 }).length + (o?.preenchimento ?? 32);
  return { size, type: tipo, arrayBuffer: async () => jpeg(o).buffer } as unknown as Blob;
};
const blobJpeg = (b: Uint8Array) => new Blob([b as BlobPart], { type: "image/jpeg" });
const arq = (bytes: number, type: string, name = "foto.jpg") => Object.assign(new Blob([new Uint8Array(bytes)], { type }), { name });

/**
 * Navegador simulado: o JPEG "codificado" tem tamanho proporcional aos pixels e à qualidade, sem EXIF
 * (como o canvas real). `comExif` imita um navegador que copiasse metadados: tem de ser recusado.
 */
function nav(largura: number, altura: number, o: { bytesPorPixel?: number; comExif?: boolean; falhaAbrir?: boolean; tipo?: string } = {}) {
  const fechar = vi.fn();
  const pedidos: { largura: number; altura: number; qualidade: number }[] = [];
  const n: NavegadorFotos<Fonte> = {
    abrir: async () => (o.falhaAbrir ? null : { largura, altura, fechar }),
    codificar: async (_f, l, a, qualidade) => {
      pedidos.push({ largura: l, altura: a, qualidade });
      const preenchimento = Math.ceil(l * a * (o.bytesPorPixel ?? 0.1) * qualidade);
      return jpegPreguicoso({ largura: l, altura: a, exif: o.comExif, preenchimento }, o.tipo);
    },
  };
  return { n, pedidos, fechar };
}

describe("lógica pura", () => {
  it("tamanho em base64 com preenchimento", () => {
    expect([tamanhoBase64(0), tamanhoBase64(1), tamanhoBase64(3), tamanhoBase64(4), tamanhoBase64(524_999)]).toEqual([0, 4, 4, 8, 700_000]);
  });

  it("instantes dos quadros: no meio de cada fatia, nunca no 0 nem no fim", () => {
    expect(instantesDosQuadros(60, 6)).toEqual([5, 15, 25, 35, 45, 55]);
    expect(instantesDosQuadros(3, 2)).toEqual([0.75, 2.25]);
    expect(instantesDosQuadros(Number.NaN, 6)).toEqual([]);
    expect(instantesDosQuadros(Infinity, 6)).toEqual([]);
    expect(instantesDosQuadros(10, 0)).toEqual([]);
    expect(minutosSegundos(5)).toBe("0:05");
    expect(minutosSegundos(61.6)).toBe("1:02");
  });

  it("marcadores do JPEG, SOI e EXIF", () => {
    const comExif = jpeg({ exif: true });
    const semExif = jpeg();
    expect(ehJpeg(comExif)).toBe(true);
    expect(ehJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(marcadoresJpeg(comExif)).toEqual([0xe0, 0xe1, 0xc0, 0xda]);
    expect(marcadoresJpeg(semExif)).toEqual([0xe0, 0xc0, 0xda]);
    expect(marcadoresJpeg(new Uint8Array([1, 2, 3]))).toEqual([]);
    expect(temMetadados(comExif)).toBe(true);
    expect(temMetadados(semExif)).toBe(false);
    // "Exif" escondido fora de um APP1 também é recusado
    const escondido = new Uint8Array([...semExif.slice(0, -2), 0x45, 0x78, 0x69, 0x66, 0, 0, 0xff, 0xd9]);
    expect(temMetadados(escondido)).toBe(true);
    expect(dimensoesJpeg(jpeg({ largura: 1280, altura: 960 }))).toEqual({ largura: 1280, altura: 960 });
    expect(dimensoesJpeg(new Uint8Array([0, 1, 2]))).toBeNull();
  });

  it("base64 ida e volta (inclusive acima de 32 KB)", () => {
    const b = new Uint8Array(100_000).map((_, i) => (i * 31) & 0xff);
    expect(base64ParaBytes(bytesParaBase64(b))).toEqual(b);
  });

  it("tipos de arquivo e vagas", () => {
    expect(ehArquivoFoto({ type: "image/jpeg" })).toBe(true);
    expect(ehArquivoFoto({ type: "", name: "IMG_0001.HEIC" })).toBe(true);
    expect(ehArquivoFoto({ type: "image/svg+xml", name: "planta.svg" })).toBe(false);
    expect(ehArquivoFoto({ type: "application/pdf", name: "a.pdf" })).toBe(false);
    expect(ehArquivoVideo({ type: "video/mp4" })).toBe(true);
    expect(ehArquivoVideo({ type: "", name: "obra.MOV" })).toBe(true);
    expect(ehArquivoVideo({ type: "image/jpeg" })).toBe(false);
    expect([vagas(0), vagas(4), vagas(6), vagas(9)]).toEqual([MAX_IMAGENS, 2, 0, 0]);
  });
});

const FONTE: Fonte = { largura: 0, altura: 0, fechar: () => {} };

describe("codificarAteCaber", () => {
  it("foto grande: 1280 px no maior lado, qualidade 0,8, mantendo a proporção", async () => {
    const { n, pedidos } = nav(4000, 3000);
    const r = await codificarAteCaber(FONTE, 4000, 3000, n);
    expect(r).toMatchObject({ largura: LADO_MAX, altura: 960 });
    expect(pedidos[0]).toEqual({ largura: 1280, altura: 960, qualidade: 0.8 });
    const bytes = base64ParaBytes(r!.dados);
    expect(ehJpeg(bytes)).toBe(true);
    expect(temMetadados(bytes)).toBe(false);
    expect(dimensoesJpeg(bytes)).toEqual({ largura: 1280, altura: 960 });
  });

  it("foto pequena não é ampliada", async () => {
    const { n } = nav(800, 600);
    expect(await codificarAteCaber(FONTE, 800, 600, n)).toMatchObject({ largura: 800, altura: 600 });
  });

  it("pesada: baixa a qualidade e depois o lado até caber em 700 000 caracteres", async () => {
    const { n, pedidos } = nav(4000, 3000, { bytesPorPixel: 0.9 });
    const r = await codificarAteCaber(FONTE, 4000, 3000, n);
    expect(r).not.toBeNull();
    expect(r!.dados.length).toBeLessThanOrEqual(BASE64_MAX);
    expect(pedidos.slice(0, 4).map((p) => p.qualidade)).toEqual([0.8, 0.7, 0.6, 0.5]);
    expect(r!.largura).toBeLessThan(1280);
    expect(r!.largura).toBeGreaterThanOrEqual(LADO_MIN);
  });

  it("nada cabe nem no lado mínimo: null", async () => {
    const { n, pedidos } = nav(4000, 3000, { bytesPorPixel: 50 });
    expect(await codificarAteCaber(FONTE, 4000, 3000, n)).toBeNull();
    expect(Math.min(...pedidos.map((p) => Math.max(p.largura, p.altura)))).toBe(LADO_MIN);
  });

  it("navegador que devolvesse EXIF ou outro formato: não envia (falha fechada)", async () => {
    expect(await codificarAteCaber(FONTE, 2000, 1500, nav(2000, 1500, { comExif: true }).n)).toBeNull();
    const png: NavegadorFotos<Fonte> = { abrir: async () => null, codificar: async () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0])], { type: "image/png" }) };
    expect(await codificarAteCaber(FONTE, 100, 100, png)).toBeNull();
    const falha: NavegadorFotos<Fonte> = { abrir: async () => null, codificar: async () => { throw new Error("canvas"); } };
    expect(await codificarAteCaber(FONTE, 100, 100, falha)).toBeNull();
  });
});

describe("prepararFoto", () => {
  it("foto de celular com EXIF vira JPEG de até 1280 px sem EXIF; o nome do arquivo não é guardado", async () => {
    const { n, fechar } = nav(4032, 3024);
    const original = Object.assign(blobJpeg(jpeg({ largura: 4032, altura: 3024, exif: true, preenchimento: 5000 })), { name: "IMG_20261203_casa-da-cliente.jpg" });
    const r = await prepararFoto(original, n, "img-1", "Foto 1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.imagem).toMatchObject({ id: "img-1", tipo: "image/jpeg", largura: 1280, altura: 960, origem: "foto", rotulo: "Foto 1", legenda: "" });
    expect(JSON.stringify(r.imagem)).not.toContain("IMG_20261203");
    const bytes = base64ParaBytes(r.imagem.dados);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect(temMetadados(bytes)).toBe(false);
    expect(new TextDecoder("latin1").decode(bytes)).not.toContain("Exif");
    expect(fechar).toHaveBeenCalled();
  });

  it("recusa o que não é foto, vazio, gigante, que não abre e bomba de pixels", async () => {
    expect(await prepararFoto(arq(100, "application/pdf", "orcamento.pdf"), nav(10, 10).n, "x", "Foto 1")).toMatchObject({ ok: false, mensagem: expect.stringMatching(/não é uma foto/) });
    expect(await prepararFoto(arq(100, "image/svg+xml", "planta.svg"), nav(10, 10).n, "x", "Foto 1")).toMatchObject({ ok: false, mensagem: expect.stringMatching(/não é uma foto/) });
    expect(await prepararFoto(arq(0, "image/jpeg"), nav(10, 10).n, "x", "Foto 1")).toMatchObject({ ok: false, mensagem: expect.stringMatching(/vazio/) });
    expect(await prepararFoto(arq(FOTO_MAX_BYTES + 1, "image/jpeg"), nav(10, 10).n, "x", "Foto 1")).toMatchObject({ ok: false, mensagem: expect.stringMatching(/40 MB/) });
    expect(await prepararFoto(arq(100, "image/heic", "IMG.HEIC"), nav(1, 1, { falhaAbrir: true }).n, "x", "Foto 1")).toMatchObject({ ok: false, mensagem: expect.stringMatching(/HEIC/) });
    const bomba = nav(20_000, 20_000);
    expect(await prepararFoto(arq(100, "image/png", "a.png"), bomba.n, "x", "Foto 1")).toMatchObject({ ok: false, mensagem: expect.stringMatching(/pixels demais/) });
    expect(bomba.pedidos).toEqual([]);
    expect(bomba.fechar).toHaveBeenCalled();
    expect(await prepararFoto(arq(100, "image/png", "a.png"), nav(0, 0).n, "x", "Foto 1")).toMatchObject({ ok: false, mensagem: expect.stringMatching(/dimensões/) });
    expect(await prepararFoto(arq(100, "image/png", "a.png"), nav(3000, 3000, { bytesPorPixel: 50 }).n, "x", "Foto 1")).toMatchObject({ ok: false, mensagem: expect.stringMatching(/preparar a foto/) });
  });
});

describe("extrairQuadros", () => {
  function video(duracao: number, o: { largura?: number; altura?: number; falhaIrPara?: number[]; falhaAbrir?: boolean } = {}) {
    const fechar = vi.fn();
    const instantes: number[] = [];
    const n: NavegadorVideo<VideoAberto> = {
      abrirVideo: async () => (o.falhaAbrir ? null : {
        duracao, largura: o.largura ?? 1920, altura: o.altura ?? 1080, fechar,
        irPara: async (t) => { instantes.push(t); return !(o.falhaIrPara ?? []).includes(instantes.length); },
      }),
      codificar: async (_v, l, a, q) => jpegPreguicoso({ largura: l, altura: a, preenchimento: Math.ceil(l * a * 0.05 * q) }),
    };
    return { n, fechar, instantes };
  }
  let k = 0;
  const id = () => `q${++k}`;
  const mp4 = arq(5_000_000, "video/mp4", "obra.mp4");

  it("vídeo de 30 s: 6 quadros espaçados, 1280 px, sem EXIF; o vídeo não vira imagem", async () => {
    const { n, fechar, instantes } = video(30);
    const r = await extrairQuadros(mp4, n, 6, id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(instantes).toEqual([2.5, 7.5, 12.5, 17.5, 22.5, 27.5]);
    expect(r.imagens).toHaveLength(6);
    expect(r.imagens[0]).toMatchObject({ origem: "video", largura: 1280, altura: 720, rotulo: "Quadro em 0:03", tipo: "image/jpeg" });
    expect(r.imagens.every((i) => !temMetadados(base64ParaBytes(i.dados)))).toBe(true);
    expect(fechar).toHaveBeenCalled();
  });

  it("só as vagas que sobram; quadro que não desenha é pulado", async () => {
    const { n, instantes } = video(20, { falhaIrPara: [2] });
    const r = await extrairQuadros(mp4, n, 3, id);
    expect(instantes).toHaveLength(3);
    expect(r).toMatchObject({ ok: true, imagens: [{}, {}] });
  });

  it("recusa: mais de 60 s, sem duração, sem vagas, não é vídeo, não abre, nenhum quadro", async () => {
    const longo = video(75);
    expect(await extrairQuadros(mp4, longo.n, 6, id)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/1:15.*60 segundos/) });
    expect(longo.fechar).toHaveBeenCalled();
    expect(await extrairQuadros(mp4, video(60.3).n, 6, id)).toMatchObject({ ok: true });   // tolerância de arredondamento
    expect(await extrairQuadros(mp4, video(Infinity).n, 6, id)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/duração/) });
    expect(await extrairQuadros(mp4, video(10).n, 0, id)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/Remova alguma/) });
    expect(await extrairQuadros(arq(10, "image/jpeg", "a.jpg"), video(10).n, 6, id)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/não é um vídeo/) });
    expect(await extrairQuadros(arq(0, "video/mp4", "a.mp4"), video(10).n, 6, id)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/vazio/) });
    expect(await extrairQuadros(mp4, video(10, { falhaAbrir: true }).n, 6, id)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/Não foi possível abrir o vídeo/) });
    expect(await extrairQuadros(mp4, video(10, { largura: 0 }).n, 6, id)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/dimensões/) });
    expect(await extrairQuadros(mp4, video(10, { falhaIrPara: [1, 2, 3, 4, 5, 6] }).n, 6, id)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/extrair quadros/) });
  });
});

// F7.3b (SPEC-008 R17): o "móvel na foto" reaproveita o preparo com outro limite (2048 px) e outro limite de tamanho.
describe("opções de preparo (móvel na foto)", () => {
  const opcoes = { ladoMax: 2048, base64Max: 8_000_000, finalidade: "a marcação" };

  it("sem opções, vale o limite do rascunho (1280 px); com ladoMax 2048, a foto de 4000 × 3000 sai com 2048 × 1536", async () => {
    const padrao = nav(4000, 3000);
    const a = await prepararFoto(arq(100, "image/jpeg", "a.jpg"), padrao.n, "x", "Foto");
    expect(a).toMatchObject({ ok: true, imagem: { largura: LADO_MAX, altura: 960 } });
    const grande = nav(4000, 3000);
    const b = await prepararFoto(arq(100, "image/jpeg", "a.jpg"), grande.n, "x", "Foto", opcoes);
    expect(b).toMatchObject({ ok: true, imagem: { largura: 2048, altura: 1536 } });
    expect(grande.pedidos[0]).toMatchObject({ largura: 2048, altura: 1536 });
  });

  it("nunca amplia: uma foto de 1600 px continua com 1600 px", async () => {
    const n = nav(1600, 1200);
    expect(await prepararFoto(arq(100, "image/jpeg", "a.jpg"), n.n, "x", "Foto", opcoes)).toMatchObject({ ok: true, imagem: { largura: 1600, altura: 1200 } });
  });

  it("o limite de base64 também vem das opções: o que não cabe em 700 mil caracteres cabe em 8 milhões", async () => {
    const pesada = () => nav(2048, 1536, { bytesPorPixel: 0.5 });   // ≈ 1,2 MB a 0,8 → base64 > 700 mil
    const r1 = await prepararFoto(arq(100, "image/jpeg", "a.jpg"), pesada().n, "x", "Foto");
    expect(r1).toMatchObject({ ok: true });
    if (r1.ok) expect(r1.imagem.largura).toBeLessThan(2048);   // sem opções, reduz para caber no contrato
    const r2 = await prepararFoto(arq(100, "image/jpeg", "a.jpg"), pesada().n, "x", "Foto", opcoes);
    expect(r2).toMatchObject({ ok: true, imagem: { largura: 2048 } });
  });

  it("a finalidade aparece na mensagem de falha; o padrão continua “o envio”", async () => {
    const impossivel = () => nav(3000, 3000, { bytesPorPixel: 50 }).n;
    expect(await prepararFoto(arq(100, "image/png", "a.png"), impossivel(), "x", "Foto")).toMatchObject({ mensagem: expect.stringMatching(/para o envio\./) });
    expect(await prepararFoto(arq(100, "image/png", "a.png"), impossivel(), "x", "Foto", { finalidade: "a marcação" })).toMatchObject({ mensagem: expect.stringMatching(/para a marcação\./) });
  });

  it("os quadros do vídeo também respeitam o lado máximo das opções", async () => {
    const n: NavegadorVideo<VideoAberto> = {
      abrirVideo: async () => ({ duracao: 12, largura: 3840, altura: 2160, fechar: () => {}, irPara: async () => true }),
      codificar: async (_v, l, a, q) => jpegPreguicoso({ largura: l, altura: a, preenchimento: Math.ceil(l * a * 0.05 * q) }),
    };
    const r = await extrairQuadros(arq(100, "video/mp4", "v.mp4"), n, 6, () => "q", opcoes);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.imagens.every((i) => i.largura === 2048 && i.altura === 1152)).toBe(true);
  });
});
