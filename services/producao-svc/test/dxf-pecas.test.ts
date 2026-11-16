// SPEC-005 v1.4 §4 — DXF por peça (T-SPEC-005-07…09) e o ZIP determinístico que os empacota.
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { CATALOGO_BASE, buscarItem, consolidar, criarModulo, normalizarProjeto, type ProjetoNormalizado } from "@esquadro/core";
import type { Contexto } from "../src/exportadores/comum";
import { camadaDe, dxfDaPeca, exportarDxfPecas, nomeDaEntrada } from "../src/exportadores/dxf-pecas";
import { criarZip } from "../src/exportadores/zip";

/** Leitor de ZIP independente do código testado: diretório central + cabeçalhos locais, CRC pelo zlib do Node. */
function lerZip(b: Uint8Array): { nome: string; dados: Uint8Array; crcOk: boolean; metodo: number; data: number }[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let fim = b.length - 22;
  while (fim >= 0 && v.getUint32(fim, true) !== 0x06054b50) fim--;
  if (fim < 0) throw new Error("sem fim de diretório central");
  const n = v.getUint16(fim + 10, true);
  let p = v.getUint32(fim + 16, true);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("diretório central inválido");
    const metodo = v.getUint16(p + 10, true), data = v.getUint16(p + 14, true), crc = v.getUint32(p + 16, true), tam = v.getUint32(p + 20, true);
    const ln = v.getUint16(p + 28, true), le = v.getUint16(p + 30, true), lc = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const nome = new TextDecoder().decode(b.subarray(p + 46, p + 46 + ln));
    if (v.getUint32(off, true) !== 0x04034b50) throw new Error("cabeçalho local inválido");
    const inicio = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
    const dados = b.subarray(inicio, inicio + tam);
    out.push({ nome, dados, crcOk: crc32(dados) >>> 0 === crc, metodo, data });
    p += 46 + ln + le + lc;
  }
  return out;
}

let k = 0;
const id = () => `m${++k}`;
const contexto = (projeto: ProjetoNormalizado): Contexto => ({ projeto, rev: 3, resultado: consolidar(projeto), appUrl: "https://e.x", item: (ref) => buscarItem(CATALOGO_BASE, ref) });
const pares = (dxf: string) => dxf.split("\r\n");
/** Entidades (tipo + camada) de um DXF R12 deste exportador. */
const entidades = (dxf: string) => {
  const ps = pares(dxf), out: { tipo: string; camada: string; i: number }[] = [];
  for (let i = 0; i < ps.length - 3; i += 2) if (ps[i] === "0" && ["LINE", "CIRCLE", "TEXT"].includes(ps[i + 1]!) && ps[i + 2] === "8") out.push({ tipo: ps[i + 1]!, camada: ps[i + 3]!, i });
  return out;
};

describe("ZIP (sem compressão, determinístico)", () => {
  it("entradas na ordem dada, CRC certo, método 0 (store) e data fixa 1980-01-01", () => {
    const z = criarZip([{ nome: "a.txt", dados: new TextEncoder().encode("olá") }, { nome: "b/c.dxf", dados: new Uint8Array([0, 1, 2, 255]) }]);
    const e = lerZip(z);
    expect(e.map((x) => x.nome)).toEqual(["a.txt", "b/c.dxf"]);
    expect(e.every((x) => x.crcOk && x.metodo === 0 && x.data === ((0 << 9) | (1 << 5) | 1))).toBe(true);
    expect(new TextDecoder().decode(e[0]!.dados)).toBe("olá");
    expect(lerZip(criarZip([]))).toEqual([]);
  });
});

describe("DXF por peça (T-SPEC-005-07…09)", () => {
  const estante = () => normalizarProjeto({ id: "est", name: "Estante Sala", modules: [criarModulo("estante", { s32: true, minifix: true }, id)] }, id);

  it("camadas: diâmetro, profundidade com _ no lugar do ponto, face B e topo", () => {
    expect(camadaDe({ k: "furo", x: 0, y: 0, d: 35 })).toBe("FURO_35");
    expect(camadaDe({ k: "furo", x: 0, y: 0, d: 15, prof: 13.5 })).toBe("FURO_15_P13_5");
    expect(camadaDe({ k: "furo", x: 0, y: 0, d: 5, prof: 12, face: "B" })).toBe("FURO_5_P12_B");
    expect(camadaDe({ k: "furo", x: 0, y: 0, d: 8, prof: 34, face: "L1" })).toBe("TOPO_L1_FURO_8_P34");
    expect(camadaDe({ k: "rasgo", x: 0, y: 0, len: 100, wid: 4, prof: 8, dir: "L" })).toBe("RASGO_4_P8");
    for (const c of ["FURO_15_P13_5", "TOPO_L1_FURO_8_P34", "FURO_5_P12_B"]) expect(c).toMatch(/^[A-Z0-9_$-]+$/);   // R12
  });

  it("T-SPEC-005-08: base da estante com minifix — tambores, topos, pinos e contorno 964 × 314", () => {
    const ctx = contexto(estante());
    const base = ctx.resultado.parts.find((p) => p.key === "base")!;
    const dxf = dxfDaPeca(ctx, base);
    const conta = (camada: string, tipo: string) => entidades(dxf).filter((e) => e.camada === camada && e.tipo === tipo).length;
    expect(conta("FURO_15_P13_5", "CIRCLE")).toBe(4);
    expect(conta("TOPO_L1_FURO_8_P34", "LINE")).toBe(2);
    expect(conta("TOPO_L2_FURO_8_P34", "LINE")).toBe(2);
    expect(conta("FURO_5_P11", "CIRCLE")).toBe(2);
    expect(conta("CONTORNO", "LINE")).toBe(4);
    const ps = pares(dxf);
    const xs = entidades(dxf).filter((e) => e.camada === "CONTORNO").flatMap((e) => [Number(ps[e.i + 5]), Number(ps[e.i + 11])]);
    const ys = entidades(dxf).filter((e) => e.camada === "CONTORNO").flatMap((e) => [Number(ps[e.i + 7]), Number(ps[e.i + 13])]);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([0, 964, 0, 314]);
    // furo de topo em L2 entra da borda x = L para dentro, com o comprimento da profundidade
    const l2 = entidades(dxf).find((e) => e.camada === "TOPO_L2_FURO_8_P34")!;
    expect([ps[l2.i + 5], ps[l2.i + 11]]).toEqual(["964", "930"]);
    expect(ps[ps.indexOf("$INSUNITS") + 2]).toBe("4");
    expect(/[^\x09\x0a\x0d\x20-\x7e]/.test(dxf)).toBe(false);
    // toda camada usada está declarada na tabela LAYER
    const declaradas = new Set(ps.flatMap((l, i) => (l === "LAYER" && ps[i + 1] === "2" ? [ps[i + 2]!] : [])));
    for (const e of entidades(dxf)) expect(declaradas.has(e.camada)).toBe(true);
  });

  it("T-SPEC-005-07: ZIP com uma entrada por peça, P1…Pn na ordem, cada uma o DXF da peça", () => {
    const ctx = contexto(estante());
    const a = exportarDxfPecas(ctx);
    expect([a.tipoMime, a.extensao]).toEqual(["application/zip", "zip"]);
    const e = lerZip(a.conteudo as Uint8Array);
    expect(e.map((x) => x.nome)).toEqual(ctx.resultado.parts.map((p) => nomeDaEntrada(p)));
    expect(e[0]!.nome).toMatch(/^P1-[a-z0-9-]+\.dxf$/);
    expect(e.every((x) => x.crcOk)).toBe(true);
    const p1 = ctx.resultado.parts[0]!;
    expect(new TextDecoder().decode(e[0]!.dados)).toBe(dxfDaPeca(ctx, p1));
  });

  it("T-SPEC-005-09: duas execuções, SHA-256 iguais", () => {
    const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
    expect(sha(exportarDxfPecas(contexto(estante())).conteudo as Uint8Array)).toBe(sha(exportarDxfPecas(contexto(estante())).conteudo as Uint8Array));
  });

  it("nome da entrada: código e nome em ASCII", () => {
    const ctx = contexto(estante());
    const lat = ctx.resultado.parts.find((p) => p.key === "lat-e")!;
    expect(nomeDaEntrada(lat)).toBe(`${lat.code}-lateral-esquerda.dxf`);
  });
});
