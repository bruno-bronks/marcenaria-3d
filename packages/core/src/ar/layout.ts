// Geometria da cena (pura, testável). Mesma montagem do rebuildScene/applyExplode do protótipo:
// medidas internas em mm, cena em metros; posições relativas ao centro da base do módulo.
// SPEC-008 R1: mora no core para que o 3D do editor e o arquivo de realidade aumentada saiam da mesma conta.
import type { Modulo, Peca } from "../tipos";

export type Vec3 = [number, number, number];

export interface LayoutPeca {
  key: string;
  role: Peca["role"];
  mat: string;
  /** Tamanho da caixa (m), mínimo de 1 mm por eixo. */
  tamanho: Vec3;
  /** Posição base do "holder" (pivô, para portas; centro da peça, para as demais). */
  base: Vec3;
  /** Vetor de explosão (m). */
  dir: Vec3;
  /** Portas: lado da dobradiça. */
  porta?: { esquerda: boolean };
  /** Deslocamento da malha dentro do pivô (portas) — [0,0,0] nas demais. */
  deslocamentoMalha: Vec3;
  /** Y do centro da peça (m), usado no deslocamento da porta. */
  centroY: number;
  /** Curso de abertura de gaveta (m) = comprimento da corrediça; 0 se não for gaveta. */
  curso: number;
  puxador: boolean;
}

export interface LayoutModulo {
  moduloId: string;
  posicao: Vec3;
  rotY: number;
  pecas: LayoutPeca[];
  /** Pés reguláveis: centro de cada pé (m) e altura (m). */
  pes: Vec3[];
  alturaPe: number;
}

const mm = (v: number) => v / 1000;

export function layoutModulo(m: Modulo, pecas: readonly Peca[]): LayoutModulo {
  const meio: Vec3 = [m.w / 2, 0, m.d / 2];               // deslocamento do grupo interno (inner)
  const mc: Vec3 = [m.w / 2, m.h / 2, m.d / 2];           // centro do módulo (explosão)
  const rel = (v: Vec3): Vec3 => [mm(v[0] - meio[0]), mm(v[1] - meio[1]), mm(v[2] - meio[2])];

  const out: LayoutPeca[] = pecas.map((p) => {
    const c: Vec3 = [p.x0 + p.sx / 2, p.y0 + p.sy / 2, p.z0 + p.sz / 2];
    const tamanho: Vec3 = [mm(Math.max(p.sx, 1)), mm(Math.max(p.sy, 1)), mm(Math.max(p.sz, 1))];
    const dir: Vec3 = [mm(c[0] - mc[0]), mm(c[1] - mc[1]), mm(c[2] - mc[2])];
    if (p.role === "fundo" && p.drawer == null) dir[2] -= 0.25;
    if (p.role === "frente") dir[2] += 0.25;
    const comum = { key: p.key, role: p.role, mat: p.mat, tamanho, dir, centroY: mm(c[1]),
      curso: p.drawer != null ? mm(p.slide ?? 0) : 0, puxador: !!p.handle };
    if (p.door) {
      const px = p.door.left ? p.x0 : p.x0 + p.sx;
      return { ...comum, porta: { esquerda: p.door.left }, base: rel([px, 0, p.z0]),
        deslocamentoMalha: [mm(p.door.left ? p.sx / 2 : -p.sx / 2), mm(c[1]), mm(p.sz / 2)] };
    }
    return { ...comum, base: rel(c), deslocamentoMalha: [0, 0, 0] };
  });

  const pes: Vec3[] = [];
  if (m.feet) for (const x of [40, m.w - 40]) for (const z of [60, m.d - 60]) pes.push([mm(x - meio[0]), -mm(m.y) / 2, mm(z - meio[2])]);

  return {
    moduloId: m.id,
    posicao: [mm(m.x) + mm(m.w) / 2, mm(m.y), mm(m.z) + mm(m.d) / 2],
    rotY: (-m.rot * Math.PI) / 180,
    pecas: out,
    pes,
    alturaPe: mm(m.y),
  };
}

/** Posição/rotação do holder de uma peça para um fator de explosão k ∈ [0,1] e abertura a ∈ [0,1]. */
export function poseDaPeca(p: LayoutPeca, k: number, a: number): { posicao: Vec3; rotY: number } {
  const posicao: Vec3 = [p.base[0] + p.dir[0] * k * 1.4, p.base[1] + p.dir[1] * k * 1.4, p.base[2] + p.dir[2] * k * 1.4];
  if (p.curso) posicao[2] += a * p.curso * 0.75;
  const rotY = p.porta ? (p.porta.esquerda ? -1 : 1) * a * 1.75 : 0;
  return { posicao, rotY };
}
