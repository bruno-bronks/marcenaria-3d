// glTF 2.0 binário (SPEC-008 R8). Um nó por caixa, 24 vértices com normais por face, índices UNSIGNED_SHORT.
// Sem relógio nem acaso: a mesma cena gera os mesmos bytes (R6, Z45).
import { INDICES_CAIXA, type CenaAr } from "./cena-ar";
import { ascii } from "./bytes";

const MAGIC = 0x46546c67;       // "glTF"
const CHUNK_JSON = 0x4e4f534a;  // "JSON"
const CHUNK_BIN = 0x004e4942;   // "BIN\0"
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;

/** sRGB (0…1) → linear, arredondado a 6 casas para o texto do JSON não depender de ruído de ponto flutuante. */
const linear = (c: number) => Math.round((c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)) * 1e6) / 1e6;

/** "#rrggbb" (sRGB) → componentes lineares. Exportada porque o USDZ usa a mesma conversão. */
export function corLinear(hex: string): [number, number, number] {
  const n = (i: number) => linear(parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255);
  return [n(0), n(1), n(2)];
}

const acima4 = (n: number) => (n + 3) & ~3;

export function escreverGlb(cena: CenaAr): Uint8Array {
  const malhas = cena.malhas;
  const bytesIndices = INDICES_CAIXA.length * 2;                 // 72, já múltiplo de 4
  const bytesMalha = 24 * 12 * 2;                                // posições + normais
  const tamanhoBin = acima4(bytesIndices) + malhas.length * bytesMalha;
  const bin = new DataView(new ArrayBuffer(tamanhoBin));

  const bufferViews: unknown[] = [{ buffer: 0, byteOffset: 0, byteLength: bytesIndices, target: ELEMENT_ARRAY_BUFFER }];
  const accessors: unknown[] = [{ bufferView: 0, componentType: UNSIGNED_SHORT, count: INDICES_CAIXA.length, type: "SCALAR" }];
  INDICES_CAIXA.forEach((v, i) => bin.setUint16(2 * i, v, true));

  const nodes: unknown[] = [{ name: "Esquadro", children: malhas.map((_, i) => i + 1) }];
  const meshes: unknown[] = [];
  let desvio = acima4(bytesIndices);

  malhas.forEach((m, i) => {
    const vPos = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: desvio, byteLength: 288, target: ARRAY_BUFFER });
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    m.posicoes.forEach((v, k) => {
      const f = Math.fround(v);
      bin.setFloat32(desvio + 4 * k, f, true);
      min[k % 3] = Math.min(min[k % 3]!, f);
      max[k % 3] = Math.max(max[k % 3]!, f);
    });
    desvio += 288;
    bufferViews.push({ buffer: 0, byteOffset: desvio, byteLength: 288, target: ARRAY_BUFFER });
    m.normais.forEach((v, k) => bin.setFloat32(desvio + 4 * k, Math.fround(v), true));
    desvio += 288;

    const aPos = accessors.length;
    accessors.push({ bufferView: vPos, componentType: FLOAT, count: 24, type: "VEC3", min, max });
    accessors.push({ bufferView: vPos + 1, componentType: FLOAT, count: 24, type: "VEC3" });
    meshes.push({ primitives: [{ attributes: { POSITION: aPos, NORMAL: aPos + 1 }, indices: 0, material: m.material, mode: 4 }] });
    nodes.push({ mesh: i });
  });

  const json = {
    asset: { version: "2.0", generator: "Esquadro 3D" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    meshes,
    materials: cena.materiais.map((m) => ({
      pbrMetallicRoughness: { baseColorFactor: [...corLinear(m.cor), 1], metallicFactor: m.metalico, roughnessFactor: m.rugosidade },
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: tamanhoBin }],
  };

  // Blocos alinhados em 4 bytes: o JSON é completado com espaços; o binário, com zeros (ele já sai múltiplo de 4).
  const textoJson = ascii(JSON.stringify(json));
  const tamJson = acima4(textoJson.length);
  const total = 12 + 8 + tamJson + 8 + tamanhoBin;
  const saida = new Uint8Array(total);
  const v = new DataView(saida.buffer);
  v.setUint32(0, MAGIC, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, total, true);
  v.setUint32(12, tamJson, true);
  v.setUint32(16, CHUNK_JSON, true);
  saida.fill(0x20, 20, 20 + tamJson);
  saida.set(textoJson, 20);
  const inicioBin = 20 + tamJson;
  v.setUint32(inicioBin, tamanhoBin, true);
  v.setUint32(inicioBin + 4, CHUNK_BIN, true);
  saida.set(new Uint8Array(bin.buffer), inicioBin + 8);
  return saida;
}
