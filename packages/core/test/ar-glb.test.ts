// SPEC-008 R8 / T-SPEC-008-03: o GLB lido de volta e o validador glTF da Khronos.
import { describe, expect, it } from "vitest";
import { validateBytes } from "gltf-validator";
import projetos from "./caracterizacao/projetos.golden.json";
import {
  CATALOGO_BASE, INDICES_CAIXA, buscarItem, cenaAr, criarModulo, escreverGlb, type CenaAr, type EntradaAr, type Modulo, type Projeto,
} from "../src/index";

const cor: EntradaAr["cor"] = (ref) => {
  const it = buscarItem(CATALOGO_BASE, ref);
  return it ? { cor: it.cor, tex: it.tex } : undefined;
};
function cenaDe(modulos: Modulo[], moduloId?: string): CenaAr {
  const r = cenaAr({ modulos, cor }, moduloId ? { moduloId } : undefined);
  if (!r.ok) throw new Error(r.erro);
  return r.cena;
}

interface GltfJson {
  asset: { version: string; generator: string };
  scene: number;
  scenes: { nodes: number[] }[];
  nodes: { name?: string; children?: number[]; mesh?: number }[];
  meshes: { primitives: { attributes: { POSITION: number; NORMAL: number }; indices: number; material: number; mode: number }[] }[];
  materials: { pbrMetallicRoughness: { baseColorFactor: number[]; metallicFactor: number; roughnessFactor: number } }[];
  accessors: { bufferView: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }[];
  bufferViews: { buffer: number; byteOffset: number; byteLength: number; target: number }[];
  buffers: { byteLength: number }[];
}

/** Lê o contêiner GLB de volta, conferindo cabeçalhos e alinhamentos. */
function lerGlb(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(v.getUint32(0, true)).toBe(0x46546c67);               // "glTF"
  expect(v.getUint32(4, true)).toBe(2);
  expect(v.getUint32(8, true)).toBe(bytes.length);
  expect(bytes.length % 4).toBe(0);
  const tamJson = v.getUint32(12, true);
  expect(v.getUint32(16, true)).toBe(0x4e4f534a);              // "JSON"
  expect(tamJson % 4).toBe(0);
  const textoJson = new TextDecoder().decode(bytes.subarray(20, 20 + tamJson));
  const json = JSON.parse(textoJson) as GltfJson;
  const inicioBin = 20 + tamJson;
  const tamBin = v.getUint32(inicioBin, true);
  expect(v.getUint32(inicioBin + 4, true)).toBe(0x004e4942);   // "BIN\0"
  expect(tamBin % 4).toBe(0);
  expect(inicioBin + 8 + tamBin).toBe(bytes.length);
  return { v, json, textoJson, inicioBin: inicioBin + 8, tamBin };
}

const sRGBparaLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

describe("escreverGlb — estrutura", () => {
  const modulos = [
    criarModulo("balcao", { x: 0 }, () => "a"),
    criarModulo("gaveteiro", { x: 800, rot: 90 }, () => "b"),
    criarModulo("aereo", { x: 0 }, () => "c"),
  ];
  const cena = cenaDe(modulos);
  const bytes = escreverGlb(cena);
  const { v, json, textoJson, inicioBin, tamBin } = lerGlb(bytes);

  it("cabeçalho, blocos alinhados em 4 bytes (JSON com espaços, binário com zeros) e gerador", () => {
    expect(json.asset).toEqual({ version: "2.0", generator: "Esquadro 3D" });
    const preenchimento = textoJson.length - textoJson.trimEnd().length;
    expect(preenchimento).toBeLessThan(4);
    expect(textoJson.trimEnd().endsWith("}")).toBe(true);
    expect(json.buffers[0]!.byteLength).toBe(tamBin);
  });

  it("uma cena com um nó raiz que contém um nó por malha, uma malha por caixa", () => {
    expect(json.scene).toBe(0);
    expect(json.scenes).toEqual([{ nodes: [0] }]);
    expect(json.nodes).toHaveLength(cena.malhas.length + 1);
    expect(json.nodes[0]!.children).toEqual(cena.malhas.map((_, i) => i + 1));
    expect(json.meshes).toHaveLength(cena.malhas.length);
    json.nodes.slice(1).forEach((n, i) => expect(n).toEqual({ mesh: i }));
    expect(json.materials).toHaveLength(cena.materiais.length);
  });

  it("cada primitiva: triângulos, 24 vértices com POSITION (min/max) e NORMAL, 36 índices UNSIGNED_SHORT, material por índice", () => {
    json.meshes.forEach((m, i) => {
      const p = m.primitives[0]!;
      expect(m.primitives).toHaveLength(1);
      expect(p.mode).toBe(4);
      expect(p.material).toBe(cena.malhas[i]!.material);
      const pos = json.accessors[p.attributes.POSITION]!, nor = json.accessors[p.attributes.NORMAL]!, ind = json.accessors[p.indices]!;
      expect([pos.count, pos.componentType, pos.type]).toEqual([24, 5126, "VEC3"]);
      expect([nor.count, nor.componentType, nor.type]).toEqual([24, 5126, "VEC3"]);
      expect([ind.count, ind.componentType, ind.type]).toEqual([36, 5123, "SCALAR"]);
      expect(json.bufferViews[pos.bufferView]!.target).toBe(34962);
      expect(json.bufferViews[ind.bufferView]!.target).toBe(34963);
    });
  });

  it("os dados do binário são os da cena (posições, normais e índices) e o min/max confere", () => {
    json.meshes.forEach((m, i) => {
      const p = m.primitives[0]!;
      const lerFloats = (acc: number) => {
        const a = json.accessors[acc]!, bv = json.bufferViews[a.bufferView]!;
        expect(bv.byteOffset % 4).toBe(0);
        return Array.from({ length: a.count * 3 }, (_, k) => v.getFloat32(inicioBin + bv.byteOffset + 4 * k, true));
      };
      const pos = lerFloats(p.attributes.POSITION), nor = lerFloats(p.attributes.NORMAL);
      expect(pos).toEqual(cena.malhas[i]!.posicoes.map(Math.fround));
      expect(nor).toEqual(cena.malhas[i]!.normais.map(Math.fround));
      const a = json.accessors[p.attributes.POSITION]!;
      for (let e = 0; e < 3; e++) {
        const col = pos.filter((_, k) => k % 3 === e);
        expect(a.min![e]).toBe(Math.min(...col));
        expect(a.max![e]).toBe(Math.max(...col));
      }
    });
    const a = json.accessors[json.meshes[0]!.primitives[0]!.indices]!, bv = json.bufferViews[a.bufferView]!;
    const indices = Array.from({ length: 36 }, (_, k) => v.getUint16(inicioBin + bv.byteOffset + 2 * k, true));
    expect(indices).toEqual([...INDICES_CAIXA]);
  });

  it("materiais pbrMetallicRoughness com a cor em linear", () => {
    json.materials.forEach((m, i) => {
      const src = cena.materiais[i]!;
      const [r, g, b, a] = m.pbrMetallicRoughness.baseColorFactor as [number, number, number, number];
      const esperado = [1, 3, 5].map((k) => sRGBparaLinear(parseInt(src.cor.slice(k, k + 2), 16) / 255));
      expect(r).toBeCloseTo(esperado[0]!, 5);
      expect(g).toBeCloseTo(esperado[1]!, 5);
      expect(b).toBeCloseTo(esperado[2]!, 5);
      expect(a).toBe(1);
      expect(m.pbrMetallicRoughness.metallicFactor).toBe(src.metalico);
      expect(m.pbrMetallicRoughness.roughnessFactor).toBe(src.rugosidade);
    });
  });

  it("branco e preto: linear 1 e 0; #cccccc: 0,603827", () => {
    const base = { moduloId: "x", tipo: "peca" as const, chave: "k", material: 0 };
    const cenaMat = (corHex: string): CenaAr => ({
      malhas: [{ ...base, posicoes: cena.malhas[0]!.posicoes, normais: cena.malhas[0]!.normais }],
      materiais: [{ chave: "m", cor: corHex, metalico: 0, rugosidade: 0.5 }],
      caixa: cena.caixa,
    });
    const f = (h: string) => lerGlb(escreverGlb(cenaMat(h))).json.materials[0]!.pbrMetallicRoughness.baseColorFactor;
    expect(f("#ffffff")).toEqual([1, 1, 1, 1]);
    expect(f("#000000")).toEqual([0, 0, 0, 1]);
    expect(f("#cccccc")).toEqual([0.603827, 0.603827, 0.603827, 1]);
  });

  it("o JSON do arquivo é só ASCII e não contém dados do usuário", () => {
    expect([...textoJson].every((c) => c.charCodeAt(0) < 128)).toBe(true);
    expect(textoJson).not.toMatch(/"a"|"b"|"c"|HAF-|DTX-|GEN-/);
  });

  it("a mesma cena gera os mesmos bytes", () => {
    expect(Buffer.from(escreverGlb(cenaDe(modulos))).equals(Buffer.from(bytes))).toBe(true);
  });
});

describe("escreverGlb — validador glTF da Khronos (gltf-validator)", () => {
  const casos = projetos.map((p) => [p.nome, (p.entrada as unknown as Projeto).modules] as const);

  it.each(casos)("%s: sem erros nem avisos", async (_nome, modulos) => {
    const relatorio = await validateBytes(escreverGlb(cenaDe(modulos)));
    expect(relatorio.issues.messages.filter((m) => m.severity <= 1)).toEqual([]);
    expect(relatorio.issues.numErrors).toBe(0);
    expect(relatorio.issues.numWarnings).toBe(0);
  });

  it("recorte de um módulo também passa", async () => {
    const modulos = (projetos[0]!.entrada as unknown as Projeto).modules;
    for (const m of modulos) {
      const relatorio = await validateBytes(escreverGlb(cenaDe(modulos, m.id)));
      expect(relatorio.issues.numErrors).toBe(0);
    }
  });

  it("o validador de fato reprova um arquivo corrompido (o teste não é vazio)", async () => {
    const modulos = (projetos[0]!.entrada as unknown as Projeto).modules;
    const bytes = escreverGlb(cenaDe(modulos));
    const truncado = bytes.slice(0, bytes.length - 64);
    expect((await validateBytes(truncado)).issues.numErrors).toBeGreaterThan(0);
  });

  it("o validador enxerga o conteúdo (contagem de nós e de materiais)", async () => {
    const modulos = (projetos[0]!.entrada as unknown as Projeto).modules;
    const cena = cenaDe(modulos);
    const relatorio = await validateBytes(escreverGlb(cena));
    expect(relatorio.info.generator).toBe("Esquadro 3D");
    expect(relatorio.info.version).toBe("2.0");
    expect(relatorio.info.materialCount).toBe(cena.materiais.length);
    expect(relatorio.info.totalTriangleCount).toBe(cena.malhas.length * 12);
  });
});
