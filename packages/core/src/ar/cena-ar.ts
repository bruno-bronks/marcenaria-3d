// Modelo de realidade aumentada (SPEC-008 R2–R7, Z45): o projeto vira uma lista de caixas em metros, com Y para cima,
// já nas coordenadas do mundo. Puro e determinístico: a mesma entrada gera os mesmos números (R6).
import type { Modulo } from "../tipos";
import { gerarPecas } from "../pecas/gerador";
import { layoutModulo, poseDaPeca, type Vec3 } from "./layout";

/** Limite de módulos (o mesmo do editor — R10). */
export const LIMITE_MODULOS_AR = 40;
export const COR_SEM_ITEM = "#cccccc";
export const COR_PE = "#2b2b2b";
export const COR_PUXADOR = "#c9cccf";

export interface MaterialAr {
  /** Identifica o material dentro da cena (referência do catálogo, pé ou puxador). */
  chave: string;
  /** sRGB, "#rrggbb" em minúsculas. */
  cor: string;
  metalico: number;
  rugosidade: number;
}

export type TipoMalhaAr = "peca" | "pe" | "puxador";

/** Uma caixa: 24 vértices (4 por face, normais por face), em metros, no mundo. Os índices são `INDICES_CAIXA`. */
export interface MalhaAr {
  moduloId: string;
  tipo: TipoMalhaAr;
  /** Chave da peça no módulo, `pe-N` ou `<peça>:puxador` — só para diagnóstico e testes. */
  chave: string;
  /** Índice em `CenaAr.materiais`. */
  material: number;
  /** 24 × (x, y, z). */
  posicoes: number[];
  /** 24 × (x, y, z), unitárias, uma por face. */
  normais: number[];
}

export interface CaixaAr { min: Vec3; max: Vec3 }
export interface CenaAr { malhas: MalhaAr[]; materiais: MaterialAr[]; caixa: CaixaAr }

export interface EntradaAr {
  modulos: Modulo[];
  /** Cor do item do catálogo para a referência (ou nada, quando a referência não existe). */
  cor: (ref: string) => { cor: string; tex?: string } | undefined;
}
export interface OpcoesAr { moduloId?: string }

export type CodigoErroAr = "AR_PROJETO_VAZIO" | "AR_MODULO_INEXISTENTE" | "AR_PROJETO_GRANDE";
export type ResultadoCenaAr = { ok: true; cena: CenaAr } | { ok: false; erro: CodigoErroAr; mensagem: string };

const MENSAGENS: Record<CodigoErroAr, string> = {
  AR_PROJETO_VAZIO: "O projeto não tem módulos para mostrar no espaço.",
  AR_MODULO_INEXISTENTE: "O módulo escolhido não existe neste projeto.",
  AR_PROJETO_GRANDE: `O projeto tem mais de ${LIMITE_MODULOS_AR} módulos; a realidade aumentada aceita até ${LIMITE_MODULOS_AR}.`,
};
const falha = (erro: CodigoErroAr): ResultadoCenaAr => ({ ok: false, erro, mensagem: MENSAGENS[erro] });

// Faces da caixa unitária (−1…+1), com os vértices em sentido anti-horário visto de fora (frente do glTF e do USD).
const FACES: readonly { n: Vec3; v: readonly [Vec3, Vec3, Vec3, Vec3] }[] = [
  { n: [0, 0, 1], v: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { n: [0, 0, -1], v: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
  { n: [1, 0, 0], v: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]] },
  { n: [-1, 0, 0], v: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]] },
  { n: [0, 1, 0], v: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
  { n: [0, -1, 0], v: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
];

/** Dois triângulos por face: 36 índices que servem a todas as caixas. */
export const INDICES_CAIXA: readonly number[] = FACES.flatMap((_, f) => [4 * f, 4 * f + 1, 4 * f + 2, 4 * f, 4 * f + 2, 4 * f + 3]);

/** Unidades inteiras de 0,1 mm: as contas ficam exatas e o arredondamento (R6) acontece uma vez só. */
const U = 1e4;
const sem0 = (v: number) => (v === 0 ? 0 : v);
const limpar = (v: number, f: number) => sem0(Math.round(v * f) / f);

type Mm3 = [number, number, number];
interface Bruta { moduloId: string; tipo: TipoMalhaAr; chave: string; material: number; pos: number[]; nor: number[] }

/** Giro em Y igual ao do three.js (`rotation.y = θ`). */
function girar([x, y, z]: Vec3, c: number, s: number): Vec3 { return [x * c + z * s, y, -x * s + z * c]; }

function normalizarCor(v: string | undefined, padrao: string): string {
  const s = (v ?? "").trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ("#" + [...s.slice(1)].map((ch) => ch + ch).join("")).toLowerCase();
  return padrao;
}

export function cenaAr(entrada: EntradaAr, opcoes: OpcoesAr = {}): ResultadoCenaAr {
  const { modulos: todos, cor } = entrada;
  if (todos.length === 0) return falha("AR_PROJETO_VAZIO");
  if (todos.length > LIMITE_MODULOS_AR) return falha("AR_PROJETO_GRANDE");
  const modulos = opcoes.moduloId === undefined ? todos : todos.filter((m) => m.id === opcoes.moduloId);
  if (modulos.length === 0) return falha("AR_MODULO_INEXISTENTE");

  const materiais: MaterialAr[] = [];
  const indiceMaterial = new Map<string, number>();
  const material = (chave: string, criar: () => Omit<MaterialAr, "chave">): number => {
    let i = indiceMaterial.get(chave);
    if (i === undefined) { i = materiais.length; materiais.push({ ...criar(), chave }); indiceMaterial.set(chave, i); }
    return i;
  };

  const brutas: Bruta[] = [];
  const caixa = (moduloId: string, tipo: TipoMalhaAr, chave: string, mat: number, pos: Vec3, c: number, s: number,
    centro: Vec3, meio: Vec3) => {
    // O centro (já girado) e as meias-medidas são arredondados antes de montar os vértices: a caixa fica exata.
    const [gx, gy, gz] = girar(centro, c, s);
    const cx = Math.round((pos[0] + gx) * U), cy = Math.round((pos[1] + gy) * U), cz = Math.round((pos[2] + gz) * U);
    const h: Vec3 = [Math.round(meio[0] * U), Math.round(meio[1] * U), Math.round(meio[2] * U)];
    const p: number[] = [], n: number[] = [];
    for (const f of FACES) {
      const [nx, ny, nz] = girar(f.n, c, s);
      for (const v of f.v) {
        const [dx, dy, dz] = girar([v[0] * h[0], v[1] * h[1], v[2] * h[2]], c, s);
        p.push(sem0(Math.round(cx + dx)), sem0(Math.round(cy + dy)), sem0(Math.round(cz + dz)));
        n.push(limpar(nx, 1e6), limpar(ny, 1e6), limpar(nz, 1e6));
      }
    }
    brutas.push({ moduloId, tipo, chave, material: mat, pos: p, nor: n });
  };

  for (const m of modulos) {
    const pecas = gerarPecas(m);
    const L = layoutModulo(m, pecas);
    const th = L.rotY;
    const c = limpar(Math.cos(th), 1e12), s = limpar(Math.sin(th), 1e12);
    const centros = new Map<string, Vec3>();

    for (const p of L.pecas) {
      // Pose fechada (explosão 0, abertura 0): o pivô da porta fica na dobradiça e a malha volta ao centro da peça.
      const pose = poseDaPeca(p, 0, 0).posicao;
      const centro: Vec3 = [pose[0] + p.deslocamentoMalha[0], pose[1] + p.deslocamentoMalha[1], pose[2] + p.deslocamentoMalha[2]];
      centros.set(p.key, centro);
      const mat = material(`ref:${p.mat}`, () => {
        const it = cor(p.mat);
        return { cor: normalizarCor(it?.cor, COR_SEM_ITEM), metalico: 0, rugosidade: it?.tex === "madeira" ? 0.72 : 0.55 };
      });
      caixa(m.id, "peca", p.key, mat, L.posicao, c, s, centro, [p.tamanho[0] / 2, p.tamanho[1] / 2, p.tamanho[2] / 2]);
    }

    if (L.alturaPe > 0) {
      const matPe = material("pe", () => ({ cor: COR_PE, metalico: 0, rugosidade: 0.6 }));
      L.pes.forEach((pe, i) => caixa(m.id, "pe", `pe-${i}`, matPe, L.posicao, c, s, pe, [0.02, L.alturaPe / 2, 0.02]));
    }

    if (m.handle !== "GEN-CAVA") {
      for (const p of L.pecas) {
        if (!p.puxador) continue;
        const matPux = material(`puxador:${m.handle}`, () => ({
          cor: normalizarCor(cor(m.handle)?.cor, COR_PUXADOR), metalico: 0.7, rugosidade: 0.35,
        }));
        // Mesma posição de cena.ts (puxador): na face da frente, relativa ao centro da peça. Porta: barra vertical junto
        // à borda oposta à dobradiça; frente de gaveta: barra horizontal, perto do topo.
        const [sx, sy, sz] = p.tamanho;
        const base = centros.get(p.key)!;
        const [dx, dy, dz]: Vec3 = p.porta
          ? [p.porta.esquerda ? sx / 2 - 0.04 : -sx / 2 + 0.04, m.y > 1000 ? -sy / 2 + 0.06 : sy / 2 - 0.06, sz / 2 + 0.011]
          : [0, sy / 2 - 0.035, sz / 2 + 0.011];
        const meio: Vec3 = p.porta ? [0.006, 0.08, 0.011] : [0.08, 0.006, 0.011];
        caixa(m.id, "puxador", `${p.key}:puxador`, matPux, L.posicao, c, s, [base[0] + dx, base[1] + dy, base[2] + dz], meio);
      }
    }
  }

  // R3: desloca só X e Z, para o centro do conjunto ficar em X = Z = 0; Y = 0 continua sendo o piso.
  const mn: Mm3 = [Infinity, Infinity, Infinity], mx: Mm3 = [-Infinity, -Infinity, -Infinity];
  for (const b of brutas) {
    for (let i = 0; i < b.pos.length; i++) {
      const e = i % 3;
      mn[e] = Math.min(mn[e]!, b.pos[i]!);
      mx[e] = Math.max(mx[e]!, b.pos[i]!);
    }
  }
  const dx = -Math.round((mn[0] + mx[0]) / 2), dz = -Math.round((mn[2] + mx[2]) / 2);

  const malhas: MalhaAr[] = brutas.map((b) => ({
    moduloId: b.moduloId, tipo: b.tipo, chave: b.chave, material: b.material,
    posicoes: b.pos.map((v, i) => sem0((v + (i % 3 === 0 ? dx : i % 3 === 2 ? dz : 0)) / U)),
    normais: b.nor,
  }));
  return {
    ok: true,
    cena: {
      malhas, materiais,
      caixa: { min: [sem0((mn[0] + dx) / U), sem0(mn[1] / U), sem0((mn[2] + dz) / U)], max: [sem0((mx[0] + dx) / U), sem0(mx[1] / U), sem0((mx[2] + dz) / U)] },
    },
  };
}

/** Caixa envolvente de um módulo na cena, sem os puxadores (Z45); `undefined` se o módulo não está na cena. */
export function caixaDoModuloAr(cena: CenaAr, moduloId: string): CaixaAr | undefined {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let achou = false;
  for (const m of cena.malhas) {
    if (m.moduloId !== moduloId || m.tipo === "puxador") continue;
    achou = true;
    m.posicoes.forEach((v, i) => { const e = i % 3; min[e] = Math.min(min[e]!, v); max[e] = Math.max(max[e]!, v); });
  }
  return achou ? { min, max } : undefined;
}
