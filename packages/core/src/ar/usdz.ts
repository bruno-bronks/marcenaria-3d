// USDZ (SPEC-008 R9): zip sem compressão com um único `modelo.usda`, dados alinhados em 64 bytes. É o formato que o
// Quick Look do iPhone abre. Sem relógio nem acaso: a data do zip é fixa e a mesma cena gera os mesmos bytes (R6, Z45).
import type { CenaAr } from "./cena-ar";
import { corLinear } from "./glb";
import { ascii, crc32 } from "./bytes";

export const NOME_ARQUIVO_USDZ = "modelo.usda";
/** 1980-01-01 00:00 no formato do zip (DOS): hora 0 e data (ano − 1980) << 9 | mês << 5 | dia. */
const HORA_DOS = 0;
const DATA_DOS = ((1980 - 1980) << 9) | (1 << 5) | 1;
const ALINHAMENTO = 64;
const ID_EXTRA_PREENCHIMENTO = 0x1986;

/** Número com até `casas` decimais, sem zeros à direita nem "-0": a saída é determinística. */
function num(v: number, casas: number): string {
  const s = v.toFixed(casas);
  const limpo = s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
  return limpo === "-0" ? "0" : limpo;
}
const tupla = (v: readonly number[], i: number, casas: number) => `(${num(v[i]!, casas)}, ${num(v[i + 1]!, casas)}, ${num(v[i + 2]!, casas)})`;
const lista = (v: readonly number[], casas: number) => {
  const itens: string[] = [];
  for (let i = 0; i < v.length; i += 3) itens.push(tupla(v, i, casas));
  return `[${itens.join(", ")}]`;
};

/** O texto `.usda` da cena: Xform raiz `Esquadro`, uma Mesh por caixa e um Material (UsdPreviewSurface) por material. */
export function escreverUsda(cena: CenaAr): string {
  const L: string[] = [
    "#usda 1.0",
    "(",
    '    defaultPrim = "Esquadro"',
    "    metersPerUnit = 1",
    '    upAxis = "Y"',
    ")",
    "",
    'def Xform "Esquadro"',
    "{",
  ];
  // Seis faces, cada uma um quadrilátero.
  const contagens = "[4, 4, 4, 4, 4, 4]";
  // Cada face é um quadrilátero de 4 vértices próprios: os índices dos vértices são 0…23 na ordem.
  const indicesFaces = `[${Array.from({ length: 24 }, (_, i) => i).join(", ")}]`;

  cena.malhas.forEach((m, i) => {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    m.posicoes.forEach((v, k) => { mn[k % 3] = Math.min(mn[k % 3]!, v); mx[k % 3] = Math.max(mx[k % 3]!, v); });
    L.push(
      `    def Mesh "Malha${i}" (`,
      '        prepend apiSchemas = ["MaterialBindingAPI"]',
      "    )",
      "    {",
      `        float3[] extent = [${tupla(mn, 0, 4)}, ${tupla(mx, 0, 4)}]`,
      `        int[] faceVertexCounts = ${contagens}`,
      `        int[] faceVertexIndices = ${indicesFaces}`,
      `        point3f[] points = ${lista(m.posicoes, 4)}`,
      `        normal3f[] normals = ${lista(m.normais, 6)} (`,
      '            interpolation = "vertex"',
      "        )",
      '        uniform token subdivisionScheme = "none"',
      `        rel material:binding = </Esquadro/Materiais/Material${m.material}>`,
      "    }",
    );
  });

  L.push('    def Scope "Materiais"', "    {");
  cena.materiais.forEach((m, i) => {
    const raiz = `/Esquadro/Materiais/Material${i}`;
    L.push(
      `        def Material "Material${i}"`,
      "        {",
      `            token outputs:surface.connect = <${raiz}/Superficie.outputs:surface>`,
      '            def Shader "Superficie"',
      "            {",
      '                uniform token info:id = "UsdPreviewSurface"',
      `                color3f inputs:diffuseColor = ${tupla(corLinear(m.cor), 0, 6)}`,
      `                float inputs:metallic = ${num(m.metalico, 4)}`,
      `                float inputs:roughness = ${num(m.rugosidade, 4)}`,
      "                token outputs:surface",
      "            }",
      "        }",
    );
  });
  L.push("    }", "}", "");
  return L.join("\n");
}

/** Zip com um arquivo, sem compressão (método 0), cujos dados começam num deslocamento múltiplo de 64. */
export function zipSemCompressao(nome: string, dados: Uint8Array): Uint8Array {
  const nomeBytes = ascii(nome);
  const fixo = 30 + nomeBytes.length;
  // Preenchimento por campo extra (id + tamanho + zeros): são pelo menos 4 bytes; se faltarem menos que isso, soma 64.
  let pad = (ALINHAMENTO - (fixo % ALINHAMENTO)) % ALINHAMENTO;
  if (pad > 0 && pad < 4) pad += ALINHAMENTO;
  const inicioDados = fixo + pad;
  const crc = crc32(dados);
  const tamCentral = 46 + nomeBytes.length;
  const total = inicioDados + dados.length + tamCentral + 22;
  const saida = new Uint8Array(total);
  const v = new DataView(saida.buffer);

  // Cabeçalho local
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(4, 20, true);              // versão necessária
  v.setUint16(6, 0, true);               // sinalizadores
  v.setUint16(8, 0, true);               // método: sem compressão
  v.setUint16(10, HORA_DOS, true);
  v.setUint16(12, DATA_DOS, true);
  v.setUint32(14, crc, true);
  v.setUint32(18, dados.length, true);
  v.setUint32(22, dados.length, true);
  v.setUint16(26, nomeBytes.length, true);
  v.setUint16(28, pad, true);
  saida.set(nomeBytes, 30);
  if (pad > 0) {
    v.setUint16(fixo, ID_EXTRA_PREENCHIMENTO, true);
    v.setUint16(fixo + 2, pad - 4, true);
  }
  saida.set(dados, inicioDados);

  // Diretório central
  const c = inicioDados + dados.length;
  v.setUint32(c, 0x02014b50, true);
  v.setUint16(c + 4, 20, true);          // versão que gerou
  v.setUint16(c + 6, 20, true);          // versão necessária
  v.setUint16(c + 8, 0, true);
  v.setUint16(c + 10, 0, true);
  v.setUint16(c + 12, HORA_DOS, true);
  v.setUint16(c + 14, DATA_DOS, true);
  v.setUint32(c + 16, crc, true);
  v.setUint32(c + 20, dados.length, true);
  v.setUint32(c + 24, dados.length, true);
  v.setUint16(c + 28, nomeBytes.length, true);
  // extra (30), comentário (32), disco (34), atributos internos (36), externos (38) e deslocamento local (42): zero
  saida.set(nomeBytes, c + 46);

  // Fim do diretório central
  const e = c + tamCentral;
  v.setUint32(e, 0x06054b50, true);
  v.setUint16(e + 8, 1, true);           // entradas neste disco
  v.setUint16(e + 10, 1, true);          // entradas no total
  v.setUint32(e + 12, tamCentral, true);
  v.setUint32(e + 16, c, true);          // onde começa o diretório central
  return saida;
}

export function escreverUsdz(cena: CenaAr): Uint8Array {
  return zipSemCompressao(NOME_ARQUIVO_USDZ, ascii(escreverUsda(cena)));
}
