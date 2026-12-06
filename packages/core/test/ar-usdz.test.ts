// SPEC-008 R9 / T-SPEC-008-04: o USDZ lido de volta — zip sem compressão, dados alinhados em 64 bytes, CRC e `.usda`.
import { describe, expect, it } from "vitest";
import projetos from "./caracterizacao/projetos.golden.json";
import {
  CATALOGO_BASE, buscarItem, cenaAr, criarModulo, escreverGlb, escreverUsda, escreverUsdz, NOME_ARQUIVO_USDZ,
  type CenaAr, type EntradaAr, type Modulo, type Projeto,
} from "../src/index";
import { crc32 } from "../src/ar/bytes";
import { zipSemCompressao } from "../src/ar/usdz";

const cor: EntradaAr["cor"] = (ref) => {
  const it = buscarItem(CATALOGO_BASE, ref);
  return it ? { cor: it.cor, tex: it.tex } : undefined;
};
function cenaDe(modulos: Modulo[]): CenaAr {
  const r = cenaAr({ modulos, cor });
  if (!r.ok) throw new Error(r.erro);
  return r.cena;
}

/** Lê um zip de um arquivo só, conferindo as assinaturas e os campos do cabeçalho local, do central e do fim. */
function lerZip(bytes: Uint8Array, nomeEsperado: string) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // fim do diretório central: nos últimos 22 bytes (sem comentário)
  const e = bytes.length - 22;
  expect(v.getUint32(e, true)).toBe(0x06054b50);
  expect(v.getUint16(e + 4, true)).toBe(0);              // disco
  expect(v.getUint16(e + 6, true)).toBe(0);              // disco do diretório
  expect(v.getUint16(e + 8, true)).toBe(1);
  expect(v.getUint16(e + 10, true)).toBe(1);
  expect(v.getUint16(e + 20, true)).toBe(0);             // comentário
  const tamCentral = v.getUint32(e + 12, true), inicioCentral = v.getUint32(e + 16, true);
  expect(inicioCentral + tamCentral).toBe(e);

  // cabeçalho local
  expect(v.getUint32(0, true)).toBe(0x04034b50);
  expect(v.getUint16(8, true)).toBe(0);                  // método 0: sem compressão
  expect(v.getUint16(6, true)).toBe(0);
  expect(v.getUint16(10, true)).toBe(0);                 // 00:00
  expect(v.getUint16(12, true)).toBe(((1980 - 1980) << 9) | (1 << 5) | 1);   // 1980-01-01
  const crc = v.getUint32(14, true), comprimido = v.getUint32(18, true), tamanho = v.getUint32(22, true);
  const tamNome = v.getUint16(26, true), tamExtra = v.getUint16(28, true);
  const nome = new TextDecoder().decode(bytes.subarray(30, 30 + tamNome));
  expect(nome).toBe(nomeEsperado);
  const inicioDados = 30 + tamNome + tamExtra;
  expect(comprimido).toBe(tamanho);
  expect(inicioDados + tamanho).toBe(inicioCentral);
  if (tamExtra > 0) {                                    // campo extra bem formado: id, tamanho e zeros
    expect(tamExtra).toBeGreaterThanOrEqual(4);
    expect(v.getUint16(30 + tamNome + 2, true)).toBe(tamExtra - 4);
    expect([...bytes.subarray(30 + tamNome + 4, inicioDados)].every((b) => b === 0)).toBe(true);
  }
  const dados = bytes.subarray(inicioDados, inicioDados + tamanho);

  // diretório central
  expect(v.getUint32(inicioCentral, true)).toBe(0x02014b50);
  expect(v.getUint16(inicioCentral + 10, true)).toBe(0);                      // método
  expect(v.getUint16(inicioCentral + 12, true)).toBe(0);                      // hora
  expect(v.getUint16(inicioCentral + 14, true)).toBe(0x0021);                 // data
  expect(v.getUint32(inicioCentral + 16, true)).toBe(crc);
  expect(v.getUint32(inicioCentral + 20, true)).toBe(tamanho);
  expect(v.getUint32(inicioCentral + 24, true)).toBe(tamanho);
  expect(v.getUint16(inicioCentral + 28, true)).toBe(tamNome);
  expect(v.getUint32(inicioCentral + 42, true)).toBe(0);                      // deslocamento do cabeçalho local
  expect(new TextDecoder().decode(bytes.subarray(inicioCentral + 46, inicioCentral + 46 + tamNome))).toBe(nome);
  expect(tamCentral).toBe(46 + tamNome);
  return { inicioDados, dados, crc, tamanho };
}

describe("CRC-32", () => {
  it("valores de referência", () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new TextEncoder().encode("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });
});

describe("zipSemCompressao — alinhamento em 64 bytes", () => {
  // Nomes de 31 a 33 letras deixam menos de 4 bytes para o campo extra (soma mais 64); 34 já cai alinhado; 11 é o do USDZ.
  it.each([1, 11, 31, 32, 33, 34, 35, 60, 100])("nome com %i letras", (n) => {
    const nome = "a".repeat(n);
    const dados = new TextEncoder().encode("conteúdo".normalize("NFD").replace(/[^\x00-\x7f]/g, "") + n);
    const z = zipSemCompressao(nome, dados);
    const r = lerZip(z, nome);
    expect(r.inicioDados % 64).toBe(0);
    expect(Buffer.from(r.dados).equals(Buffer.from(dados))).toBe(true);
    expect(crc32(r.dados)).toBe(r.crc);
  });

  it("arquivo vazio também é um zip válido", () => {
    const r = lerZip(zipSemCompressao("a.txt", new Uint8Array(0)), "a.txt");
    expect(r.tamanho).toBe(0);
    expect(r.inicioDados % 64).toBe(0);
  });
});

describe("escreverUsdz", () => {
  const modulos = [
    criarModulo("balcao", { x: 0 }, () => "a"),
    criarModulo("gaveteiro", { x: 800, rot: 270 }, () => "b"),
    criarModulo("aereo", { x: 0, handle: "GEN-CAVA" }, () => "c"),
  ];
  const cena = cenaDe(modulos);
  const usdz = escreverUsdz(cena);
  const { inicioDados, dados, crc, tamanho } = lerZip(usdz, "modelo.usda");
  const usda = new TextDecoder().decode(dados);

  it("zip com um arquivo `modelo.usda`, método 0, dados em offset múltiplo de 64, CRC e tamanhos conferem", () => {
    expect(NOME_ARQUIVO_USDZ).toBe("modelo.usda");
    expect(inicioDados % 64).toBe(0);
    expect(crc32(dados)).toBe(crc);
    expect(tamanho).toBe(dados.length);
  });

  it("o conteúdo do zip é o texto do escreverUsda, só ASCII", () => {
    expect(usda).toBe(escreverUsda(cena));
    expect([...usda].every((c) => c.charCodeAt(0) < 128)).toBe(true);
  });

  it("cabeçalho: #usda 1.0, defaultPrim, upAxis = Y e metersPerUnit = 1", () => {
    expect(usda.startsWith("#usda 1.0\n(")).toBe(true);
    const cab = usda.slice(0, usda.indexOf(")\n"));
    expect(cab).toContain('defaultPrim = "Esquadro"');
    expect(cab).toContain('upAxis = "Y"');
    expect(cab).toContain("metersPerUnit = 1");
    expect(usda).toContain('def Xform "Esquadro"');
  });

  it("uma def Mesh por malha, com pontos, normais, faceVertexCounts e faceVertexIndices", () => {
    const n = cena.malhas.length;
    expect(usda.match(/def Mesh "/g)).toHaveLength(n);
    expect(usda.match(/point3f\[\] points = /g)).toHaveLength(n);
    expect(usda.match(/normal3f\[\] normals = /g)).toHaveLength(n);
    expect(usda.match(/int\[\] faceVertexCounts = \[4, 4, 4, 4, 4, 4\]/g)).toHaveLength(n);
    expect(usda.match(/int\[\] faceVertexIndices = \[0, 1, 2, /g)).toHaveLength(n);
    expect(usda.match(/interpolation = "vertex"/g)).toHaveLength(n);
  });

  it("cada Mesh liga o material do índice dela; cada Material tem um UsdPreviewSurface ligado por outputs:surface.connect", () => {
    const ligacoes = [...usda.matchAll(/rel material:binding = <\/Esquadro\/Materiais\/Material(\d+)>/g)].map((m) => Number(m[1]));
    expect(ligacoes).toEqual(cena.malhas.map((m) => m.material));
    expect(usda).toContain('def Scope "Materiais"');
    expect(usda.match(/def Material "Material\d+"/g)).toHaveLength(cena.materiais.length);
    expect(usda.match(/uniform token info:id = "UsdPreviewSurface"/g)).toHaveLength(cena.materiais.length);
    cena.materiais.forEach((_, i) => {
      expect(usda).toContain(`token outputs:surface.connect = </Esquadro/Materiais/Material${i}/Superficie.outputs:surface>`);
    });
    expect(usda.match(/float inputs:metallic = /g)).toHaveLength(cena.materiais.length);
    expect(usda.match(/float inputs:roughness = /g)).toHaveLength(cena.materiais.length);
  });

  it("diffuseColor em linear (#cccccc → 0,603827) e metalicidade do puxador 0,7", () => {
    const cinza = cenaDe([criarModulo("estante", { mat: "SEM-ITEM" }, () => "a")]);
    expect(escreverUsda(cinza)).toContain("color3f inputs:diffuseColor = (0.603827, 0.603827, 0.603827)");
    expect(usda).toContain("float inputs:metallic = 0.7");
    expect(usda).toContain("float inputs:metallic = 0\n");
  });

  it("números sem -0 e sem zeros inúteis; pontos em metros com até 4 casas", () => {
    expect(usda).not.toMatch(/-0[,)\] ]/);
    expect(usda).not.toMatch(/\d\.\d*0[,)\]]/);
    const pontos = usda.match(/point3f\[\] points = \[(.*)\]/)![1]!;
    for (const n of pontos.match(/-?\d+(\.\d+)?/g)!) expect((n.split(".")[1] ?? "").length).toBeLessThanOrEqual(4);
  });

  it("a mesma cena gera os mesmos bytes, e os pontos do USDZ são os do GLB (mesma cena, mesmas coordenadas)", () => {
    expect(Buffer.from(escreverUsdz(cenaDe(modulos))).equals(Buffer.from(usdz))).toBe(true);
    const primeiros = usda.match(/point3f\[\] points = \[\(([^)]*)\)/)![1]!.split(", ").map(Number);
    expect(primeiros).toEqual(cena.malhas[0]!.posicoes.slice(0, 3));
    expect(escreverGlb(cena).length).toBeGreaterThan(0);
  });

  it("projetos de caracterização: zip lido de volta, uma Mesh por malha", () => {
    for (const p of projetos) {
      const c = cenaDe((p.entrada as unknown as Projeto).modules);
      const z = lerZip(escreverUsdz(c), "modelo.usda");
      expect(z.inicioDados % 64).toBe(0);
      const texto = new TextDecoder().decode(z.dados);
      expect(texto.match(/def Mesh "/g)).toHaveLength(c.malhas.length);
      expect(crc32(z.dados)).toBe(z.crc);
    }
  });
});
