// Corpus sintético de medição do corte (F4-plano §4.1, SPEC-002 §8): 20 projetos realistas gerados com
// semente fixa. Nada aqui vem de dados de clientes. Projetos reais anonimizados entram em `reais/*.json`.
import { criarModulo, validarModulo, type Modulo, type Projeto, type TipoModulo } from "../../src/index";

/** mulberry32 — o mesmo resultado em qualquer máquina. */
function prng(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Ambiente = "cozinha" | "dormitorio" | "closet" | "banheiro" | "escritorio";
const RECEITAS: Record<Ambiente, [TipoModulo, number, number][]> = {
  // [tipo, mínimo, máximo] de módulos
  cozinha: [["balcao", 3, 6], ["aereo", 3, 6], ["gaveteiro", 1, 2], ["torre", 0, 1]],
  dormitorio: [["torre", 2, 4], ["gaveteiro", 1, 2], ["nicho", 0, 3]],
  closet: [["estante", 2, 5], ["torre", 1, 3], ["gaveteiro", 0, 2]],
  banheiro: [["balcao", 1, 2], ["aereo", 1, 2], ["nicho", 0, 2]],
  escritorio: [["estante", 1, 3], ["balcao", 1, 3], ["gaveteiro", 1, 2], ["aereo", 0, 2]],
};
const CAIXAS = ["DTX-BRD", "ARC-BSP", "GUA-BNV"];
const FRENTES = ["DTX-HAN", "ARC-NOG", "DTX-BRD", "BER-VSL", "DTX-CSG", "GUA-LOU"];
const LARGURAS = [400, 450, 500, 600, 700, 800, 900, 1000];

export function corpusSintetico(n = 20): Projeto[] {
  const ambientes = Object.keys(RECEITAS) as Ambiente[];
  const out: Projeto[] = [];
  for (let i = 0; i < n; i++) {
    const r = prng(0x5eed + i * 7919);
    const escolher = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const amb = ambientes[i % ambientes.length]!;
    const mat = escolher(CAIXAS), matF = escolher(FRENTES);
    let id = 0;
    const modules: Modulo[] = [];
    for (const [tipo, min, max] of RECEITAS[amb]) {
      const qtd = min + Math.floor(r() * (max - min + 1));
      for (let k = 0; k < qtd; k++) {
        const w = tipo === "nicho" ? escolher([400, 500, 600]) : tipo === "gaveteiro" ? escolher([400, 450, 500]) : escolher(LARGURAS);
        const m = criarModulo(tipo, { w, mat, matF }, () => `c${i}-m${++id}`);
        if (validarModulo(m).length === 0) modules.push(m);
      }
    }
    out.push({ id: `corpus-${i + 1}`, name: `${amb} ${i + 1}`, modules });
  }
  return out;
}
