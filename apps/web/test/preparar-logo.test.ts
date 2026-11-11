// Preparo da logo no navegador (SPEC-007 R24): reduz, converte e recusa o que não dá para usar.
import { describe, expect, it, vi } from "vitest";
import { ORIGEM_MAX_BYTES, encaixar, prepararLogo, type ImagemAberta, type Navegador, type TipoSaida } from "../src/lib/preparar-logo";

const arq = (bytes: number, type: string, name = "logo") => Object.assign(new Blob([new Uint8Array(bytes)], { type }), { name });

/**
 * Navegador simulado: o tamanho do arquivo codificado é proporcional aos pixels e cai com a qualidade;
 * `semWebp` imita o Safari (devolve PNG quando pedem WebP).
 */
function nav(largura: number, altura: number, o: { bytesPorPixel?: number; semWebp?: boolean; falhaAbrir?: boolean } = {}) {
  const fechar = vi.fn();
  const pedidos: { largura: number; altura: number; tipo: TipoSaida; qualidade: number; fundoBranco: boolean }[] = [];
  const n: Navegador<ImagemAberta> = {
    abrir: async () => (o.falhaAbrir ? null : { largura, altura, fechar }),
    codificar: async (_i, l, a, tipo, qualidade, fundoBranco) => {
      pedidos.push({ largura: l, altura: a, tipo, qualidade, fundoBranco });
      const real: TipoSaida = tipo === "image/webp" && o.semWebp ? "image/png" : tipo;
      const fator = real === "image/png" ? 1 : qualidade * 0.25;
      return new Blob([new Uint8Array(Math.ceil(l * a * (o.bytesPorPixel ?? 0.1) * fator))], { type: real });
    },
  };
  return { n, pedidos, fechar };
}

describe("encaixar", () => {
  it("mantém a proporção e nunca aumenta", () => {
    expect(encaixar(3000, 1500, 1024)).toEqual({ largura: 1024, altura: 512 });
    expect(encaixar(500, 2000, 1024)).toEqual({ largura: 256, altura: 1024 });
    expect(encaixar(300, 200, 1024)).toEqual({ largura: 300, altura: 200 });
  });
});

describe("prepararLogo", () => {
  it("PNG pequeno dentro dos limites vai como está (sem recodificar)", async () => {
    const { n, pedidos, fechar } = nav(400, 200);
    const a = arq(50_000, "image/png");
    const r = await prepararLogo(a, n);
    expect(r).toMatchObject({ ok: true, arquivo: a, tipo: "image/png", largura: 400, altura: 200, reduzida: false });
    expect(pedidos).toEqual([]);
    expect(fechar).toHaveBeenCalled();
  });

  it("imagem grande é reduzida para 1024 px no maior lado e fica até 256 KB", async () => {
    const { n, pedidos } = nav(3000, 1500);
    const r = await prepararLogo(arq(900_000, "image/png"), n);
    expect(r).toMatchObject({ ok: true, tipo: "image/png", largura: 1024, altura: 512, reduzida: true });
    if (r.ok) expect(r.arquivo.size).toBeLessThanOrEqual(262_144);
    expect(pedidos[0]).toMatchObject({ largura: 1024, altura: 512, tipo: "image/png" });
  });

  it("dimensões ok mas arquivo pesado: tenta PNG, depois WebP (mantém transparência)", async () => {
    const { n, pedidos } = nav(1000, 800, { bytesPorPixel: 0.5 });   // PNG = 400 KB; WebP 0,9 = 90 KB
    const r = await prepararLogo(arq(400_000, "image/png"), n);
    expect(r).toMatchObject({ ok: true, tipo: "image/webp", largura: 1000, altura: 800, reduzida: true });
    expect(pedidos.map((p) => p.tipo)).toEqual(["image/png", "image/webp"]);
    expect(pedidos.every((p) => !p.fundoBranco)).toBe(true);
  });

  it("navegador sem WebP (Safari): cai para JPEG com fundo branco", async () => {
    const { n, pedidos } = nav(1000, 800, { bytesPorPixel: 0.5, semWebp: true });
    const r = await prepararLogo(arq(400_000, "image/png"), n);
    expect(r).toMatchObject({ ok: true, tipo: "image/jpeg", reduzida: true });
    expect(pedidos.at(-1)).toMatchObject({ tipo: "image/jpeg", fundoBranco: true });
  });

  it("se nada cabe no tamanho, diminui o lado em etapas", async () => {
    const { n, pedidos } = nav(1024, 1024, { bytesPorPixel: 3 });
    const r = await prepararLogo(arq(3_000_000, "image/png"), n);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.largura).toBeLessThan(1024); expect(r.arquivo.size).toBeLessThanOrEqual(262_144); }
    expect(new Set(pedidos.map((p) => p.largura)).size).toBeGreaterThan(1);
  });

  it("SVG é desenhado e enviado como imagem (nunca como SVG); sem tamanho declarado usa 1024 px", async () => {
    const { n } = nav(0, 0);
    const r = await prepararLogo(arq(2_000, "image/svg+xml", "marca.svg"), n);
    expect(r).toMatchObject({ ok: true, tipo: "image/png", largura: 1024, altura: 1024, reduzida: true });
    const { n: n2 } = nav(200, 100);
    expect(await prepararLogo(arq(2_000, "", "marca.SVG"), n2)).toMatchObject({ ok: true, tipo: "image/png", largura: 1024, altura: 512 });
  });

  it("GIF e outros formatos de imagem são convertidos", async () => {
    const { n } = nav(300, 100);
    expect(await prepararLogo(arq(5_000, "image/gif", "a.gif"), n)).toMatchObject({ ok: true, tipo: "image/png", largura: 300, reduzida: true });
  });

  it("recusa o que não é imagem, vazio, origem gigante, bomba de pixels e imagem que não abre", async () => {
    expect(await prepararLogo(arq(100, "application/pdf", "a.pdf"), nav(10, 10).n)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/arquivo de imagem/) });
    expect(await prepararLogo(arq(0, "image/png"), nav(10, 10).n)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/vazio/) });
    expect(await prepararLogo(arq(ORIGEM_MAX_BYTES + 1, "image/png"), nav(10, 10).n)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/15 MB/) });
    const bomba = nav(20_000, 20_000);
    expect(await prepararLogo(arq(1_000, "image/png"), bomba.n)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/pixels demais/) });
    expect(bomba.pedidos).toEqual([]);
    expect(bomba.fechar).toHaveBeenCalled();
    expect(await prepararLogo(arq(1_000, "image/png"), nav(1, 1, { falhaAbrir: true }).n)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/Não foi possível abrir/) });
  });

  it("codificador que falha em tudo: mensagem clara, sem enviar", async () => {
    const n: Navegador = { abrir: async () => ({ largura: 2000, altura: 2000, fechar: () => {} }), codificar: async () => null };
    expect(await prepararLogo(arq(500_000, "image/png"), n)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/256 KB/) });
  });
});
