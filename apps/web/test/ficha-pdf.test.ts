// F5.3 — extração da ficha técnica no navegador (SPEC-006 R7, ADR-0024 §3): montagem e validações com um leitor de PDF falso.
import { describe, expect, it, vi } from "vitest";
import {
  MAX_BYTES_PDF, MAX_CARACTERES_PDF, MAX_PAGINAS_PDF, MENSAGEM_SEM_TEXTO, extrairFicha, montarTextoPagina, normalizarTextoPagina,
  temAssinaturaPdf, tituloDoArquivo, validarArquivo, type ArquivoPdf, type LeitorPdf, type PdfAberto,
} from "../src/lib/ficha-pdf";

const CABECALHO = new TextEncoder().encode("%PDF-1.7\n%conteudo\n");

function arquivo(nome = "Corrediça_Telescópica 450.pdf", o: Partial<{ type: string; size: number; bytes: Uint8Array }> = {}): ArquivoPdf {
  const bytes = o.bytes ?? CABECALHO;
  return { name: nome, type: o.type ?? "application/pdf", size: o.size ?? bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer };
}

/** Leitor falso: `paginas[i]` é o texto bruto da página i+1. */
function leitor(paginas: string[], extra: Partial<PdfAberto> = {}) {
  const textoDaPagina = vi.fn(async (n: number) => paginas[n - 1]!);
  const encerrar = vi.fn();
  const abrir = vi.fn(async () => ({ numPaginas: paginas.length, textoDaPagina, encerrar, ...extra }) as PdfAberto);
  const obter = vi.fn(async (): Promise<LeitorPdf> => ({ abrir }));
  return { obter, abrir, textoDaPagina, encerrar };
}

describe("montarTextoPagina", () => {
  it("junta os itens e quebra a linha onde hasEOL; ignora marcadores sem texto", () => {
    const itens = [{ str: "Carga " }, { str: "máxima: 30 kg", hasEOL: true }, { type: "beginMarkedContent", id: "x" }, { str: "Aço zincado", hasEOL: false }, { str: "", hasEOL: true }, { str: "Fim" }];
    expect(montarTextoPagina(itens)).toBe("Carga máxima: 30 kg\nAço zincado\nFim");
  });
});

describe("normalizarTextoPagina", () => {
  it("tira controles (inclusive NUL), junta espaços, apara linhas e limita as linhas em branco", () => {
    expect(normalizarTextoPagina("A\u0000B   C\t\tD \r\n  linha  \n\n\n\n\nfim\u0007 ")).toBe("AB C D\nlinha\n\nfim");
  });

  it("troca substitutos UTF-16 soltos e mantém pares válidos", () => {
    expect(normalizarTextoPagina("a\uD800b\uDC00c 😀")).toBe("a�b�c 😀");
  });
});

describe("título e arquivo", () => {
  it("título = nome sem .pdf, com espaços normalizados e no máximo 160 caracteres", () => {
    expect(tituloDoArquivo("Corrediça_Telescópica  450.PDF")).toBe("Corrediça Telescópica 450");
    expect(tituloDoArquivo("a".repeat(300) + ".pdf")).toHaveLength(160);
    expect(tituloDoArquivo(".pdf")).toBe("Ficha técnica");
  });

  it("recusa o que não é PDF, vazio e acima de 20 MB; aceita pela extensão ou pelo tipo", () => {
    expect(validarArquivo({ name: "foto.png", type: "image/png", size: 10 })).toContain("não é um PDF");
    expect(validarArquivo({ name: "ficha.PDF", type: "", size: 10 })).toBeNull();
    expect(validarArquivo({ name: "download", type: "application/pdf", size: 10 })).toBeNull();
    expect(validarArquivo({ name: "ficha.pdf", type: "application/pdf", size: 0 })).toContain("vazio");
    expect(validarArquivo({ name: "ficha.pdf", type: "application/pdf", size: MAX_BYTES_PDF })).toBeNull();
    expect(validarArquivo({ name: "ficha.pdf", type: "application/pdf", size: MAX_BYTES_PDF + 1 })).toContain("O limite é 20 MB");
  });

  it("assinatura %PDF- nos primeiros 1024 bytes", () => {
    expect(temAssinaturaPdf(CABECALHO)).toBe(true);
    expect(temAssinaturaPdf(new Uint8Array([0, 0, ...CABECALHO]))).toBe(true);
    expect(temAssinaturaPdf(new TextEncoder().encode("PK\u0003\u0004 não é PDF"))).toBe(false);
    expect(temAssinaturaPdf(new Uint8Array(0))).toBe(false);
  });
});

describe("extrairFicha", () => {
  it("monta título, nome do arquivo e as páginas com texto (a numeração original é mantida)", async () => {
    const l = leitor(["Dobradiça 110°\n\n  Carga: 8 kg  ", "   \n ", "Página três\u0000 com NUL"]);
    const progresso: [number, number][] = [];
    const r = await extrairFicha(arquivo(), l.obter, { aoProgresso: (p, t) => progresso.push([p, t]) });
    expect(r).toEqual({
      ok: true, caracteres: "Dobradiça 110°\n\nCarga: 8 kg".length + "Página três com NUL".length,
      ficha: { titulo: "Corrediça Telescópica 450", nomeArquivo: "Corrediça_Telescópica 450.pdf", paginas: [{ numero: 1, texto: "Dobradiça 110°\n\nCarga: 8 kg" }, { numero: 3, texto: "Página três com NUL" }] },
    });
    expect(progresso).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(l.encerrar).toHaveBeenCalledTimes(1);
  });

  it("arquivo que não é PDF: recusa sem baixar o pdf.js", async () => {
    const l = leitor(["x"]);
    const r = await extrairFicha(arquivo("planilha.xlsx", { type: "application/vnd.ms-excel" }), l.obter);
    expect(r).toEqual({ ok: false, mensagem: expect.stringContaining("não é um PDF") });
    expect(l.obter).not.toHaveBeenCalled();
  });

  it("extensão .pdf mas conteúdo de outro formato: recusa sem baixar o pdf.js", async () => {
    const l = leitor(["x"]);
    const r = await extrairFicha(arquivo("falso.pdf", { bytes: new TextEncoder().encode("PK zip") }), l.obter);
    expect(r).toEqual({ ok: false, mensagem: expect.stringContaining("não é um PDF") });
    expect(l.obter).not.toHaveBeenCalled();
  });

  it("mais de 20 MB: recusa sem ler o arquivo", async () => {
    const l = leitor(["x"]);
    const a = { ...arquivo(), size: MAX_BYTES_PDF + 1, arrayBuffer: vi.fn() };
    const r = await extrairFicha(a, l.obter);
    expect(r).toEqual({ ok: false, mensagem: expect.stringContaining("O limite é 20 MB") });
    expect(a.arrayBuffer).not.toHaveBeenCalled();
    expect(l.obter).not.toHaveBeenCalled();
  });

  it("mais de 200 páginas: recusa antes de extrair qualquer texto", async () => {
    const l = leitor(Array.from({ length: MAX_PAGINAS_PDF + 1 }, () => "texto"));
    const r = await extrairFicha(arquivo(), l.obter);
    expect(r).toEqual({ ok: false, mensagem: "Este PDF tem 201 páginas. O limite é 200 páginas por ficha." });
    expect(l.textoDaPagina).not.toHaveBeenCalled();
    expect(l.encerrar).toHaveBeenCalledTimes(1);
  });

  it("exatamente 200 páginas passa", async () => {
    const l = leitor(Array.from({ length: MAX_PAGINAS_PDF }, (_, i) => `página ${i + 1}`));
    const r = await extrairFicha(arquivo(), l.obter);
    expect(r.ok && r.ficha.paginas).toHaveLength(MAX_PAGINAS_PDF);
  });

  it("soma acima de 400 000 caracteres: recusa e para de ler as páginas seguintes", async () => {
    const l = leitor(["a".repeat(250_000), "b".repeat(150_001), "c", "d"]);
    const r = await extrairFicha(arquivo(), l.obter);
    expect(r).toEqual({ ok: false, mensagem: expect.stringContaining("400.000 caracteres") });
    expect(l.textoDaPagina).toHaveBeenCalledTimes(2);
  });

  it("exatamente 400 000 caracteres passa", async () => {
    const l = leitor(["a".repeat(250_000), "b".repeat(MAX_CARACTERES_PDF - 250_000)]);
    const r = await extrairFicha(arquivo(), l.obter);
    expect(r.ok && r.caracteres).toBe(MAX_CARACTERES_PDF);
  });

  it("PDF sem texto (digitalizado): mensagem fixa", async () => {
    const l = leitor(["", " \n ", "\u0000"]);
    const r = await extrairFicha(arquivo(), l.obter);
    expect(r).toEqual({ ok: false, mensagem: MENSAGEM_SEM_TEXTO });
    expect(MENSAGEM_SEM_TEXTO).toContain("Este PDF não tem texto selecionável");
    expect(l.encerrar).toHaveBeenCalledTimes(1);
  });

  it("PDF protegido ou danificado (o pdf.js falha ao abrir ou ao ler uma página)", async () => {
    const abrirFalha: LeitorPdf = { abrir: async () => { throw new Error("PasswordException"); } };
    expect(await extrairFicha(arquivo(), async () => abrirFalha)).toEqual({ ok: false, mensagem: expect.stringContaining("protegido por senha") });
    const l = leitor(["a", "b"], { textoDaPagina: async () => { throw new Error("boom"); } });
    expect(await extrairFicha(arquivo(), l.obter)).toEqual({ ok: false, mensagem: expect.stringContaining("protegido por senha") });
    expect(l.encerrar).toHaveBeenCalledTimes(1);
  });

  it("falha ao baixar o pdf.js também vira mensagem, sem exceção", async () => {
    const r = await extrairFicha(arquivo(), async () => { throw new Error("chunk"); });
    expect(r.ok).toBe(false);
  });

  it("cancelar entre as páginas interrompe a leitura", async () => {
    const c = new AbortController();
    const l = leitor(["um", "dois", "três"]);
    const r = await extrairFicha(arquivo(), l.obter, { sinal: c.signal, aoProgresso: (p) => { if (p === 2) c.abort(); } });
    expect(r).toEqual({ ok: false, cancelado: true, mensagem: "Leitura do PDF cancelada." });
    expect(l.textoDaPagina).toHaveBeenCalledTimes(2);   // a página 2 já estava em leitura; a 3 nunca começa
    expect(l.encerrar).toHaveBeenCalledTimes(1);
  });

  it("título longo e nome de arquivo longo são cortados nos limites do contrato", async () => {
    const nome = "x".repeat(250) + ".pdf";
    const r = await extrairFicha(arquivo(nome), leitor(["ok"]).obter);
    expect(r.ok && r.ficha.titulo).toHaveLength(160);
    expect(r.ok && r.ficha.nomeArquivo).toHaveLength(200);
  });
});
