import type { Chapa, EstrategiaCorte, PecaCorte, ResultadoCorte } from "./estrategia";
import { HEURISTICAS, colocar, empacotarCom, ordenarPorArea, type Heuristica } from "./heuristicas";
import { maxRectsBSSF } from "./maxrects-bssf";
import { validarPlano } from "./validador";
import { hashCanonico } from "../util/hash";

/** Uma tentativa de empacotamento; `aleatorio` é o gerador com semente da chamada (nunca Math.random). */
export type Tentativa = <T>(pecas: readonly PecaCorte<T>[], SW: number, SH: number, kerf: number, aleatorio: () => number) => ResultadoCorte<T>;

/** mulberry32: gerador pseudoaleatório puro de 32 bits — o mesmo resultado no navegador e no Node (Z33). */
export function geradorComSemente(semente: number): () => number {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Semente = hash canônico das medidas do grupo e da chapa (R10). */
const sementeDe = <T>(pecas: readonly PecaCorte<T>[], SW: number, SH: number, kerf: number) =>
  parseInt(hashCanonico({ p: pecas.map((p) => [p.L, p.W, p.canRot ? 1 : 0]), SW, SH, kerf }).slice(0, 8), 16);

const ultimaArea = <T>(r: ResultadoCorte<T>) => r.sheets.at(-1)?.area ?? 0;
/** Critério da R10: (1) menos chapas, (2) menor área na última chapa. Estrito: no empate fica a anterior. */
const melhor = <T>(a: ResultadoCorte<T>, b: ResultadoCorte<T>) =>
  a.sheets.length < b.sheets.length || (a.sheets.length === b.sheets.length && ultimaArea(a) < ultimaArea(b));

type Ordenacao = <T>(pecas: readonly PecaCorte<T>[], aleatorio: () => number) => PecaCorte<T>[];
const embaralhar: Ordenacao = (pecas, aleatorio) => {
  const xs = [...pecas];
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(aleatorio() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
  return xs;
};
const ORDENACOES: readonly Ordenacao[] = [
  (ps) => ordenarPorArea(ps),
  (ps) => [...ps].sort((a, b) => b.L + b.W - (a.L + a.W) || b.L * b.W - a.L * a.W || b.L - a.L),
  (ps) => [...ps].sort((a, b) => Math.max(b.L, b.W) - Math.max(a.L, a.W) || Math.min(b.L, b.W) - Math.min(a.L, a.W)),
  (ps) => [...ps].sort((a, b) => Math.min(b.L, b.W) - Math.min(a.L, a.W) || Math.max(b.L, b.W) - Math.max(a.L, a.W)),
  embaralhar,
  embaralhar,
];

const copiar = <T>(s: Chapa<T>): Chapa<T> => ({ free: s.free.map((f) => ({ ...f })), used: [...s.used], area: s.area });

/**
 * Busca local com número FIXO de passos (R10): esvazia a última chapa e tenta reencaixar as peças nas anteriores,
 * alternando a ordem (maior→menor e menor→maior) e a heurística; o que sobrar volta para uma chapa nova.
 */
function buscaLocal<T>(inicial: ResultadoCorte<T>, SW: number, SH: number, kerf: number, passos: number): ResultadoCorte<T> {
  let atual = inicial;
  for (let i = 0; i < passos && atual.sheets.length >= 2; i++) {
    const h: Heuristica = HEURISTICAS[Math.floor(i / 2) % HEURISTICAS.length]!;
    const anteriores = atual.sheets.slice(0, -1).map(copiar);
    const resto = ordenarPorArea(atual.sheets.at(-1)!.used.map((u) => u.p));
    if (i % 2 === 1) resto.reverse();
    const sobram = resto.filter((p) => !anteriores.some((s) => colocar(s, p, kerf, SW, SH, h, true)));
    const candidato: ResultadoCorte<T> = { sheets: [...anteriores, ...empacotarCom(ordenarPorArea(sobram), SW, SH, kerf, h).sheets], over: atual.over };
    if (melhor(candidato, atual)) atual = candidato;
  }
  return atual;
}

/**
 * Monta uma estratégia "otimizada": a rápida é sempre a primeira candidata (R11); cada tentativa compete pelo
 * critério da R10; o resultado escolhido passa pelo validador de Z7–Z14 e, se falhar, a resposta é a rápida.
 */
export function criarOtimizada(nome: string, tentativas: readonly Tentativa[], passosBusca = 0): EstrategiaCorte {
  return {
    nome,
    empacotar<T>(pecas: readonly PecaCorte<T>[], SW: number, SH: number, kerf: number): ResultadoCorte<T> {
      const rapida = maxRectsBSSF.empacotar(pecas, SW, SH, kerf);
      const referencia = { estrategia: "rapida", chapas: rapida.sheets.length, area: ultimaArea(rapida) };
      const aleatorio = geradorComSemente(sementeDe(pecas, SW, SH, kerf));
      let escolhido = rapida;
      for (const t of tentativas) {
        const r = t(pecas, SW, SH, kerf, aleatorio);
        if (melhor(r, escolhido)) escolhido = r;
      }
      escolhido = buscaLocal(escolhido, SW, SH, kerf, passosBusca);
      if (escolhido !== rapida && validarPlano(pecas, escolhido, SW, SH, kerf).length > 0) escolhido = rapida;
      return { sheets: escolhido.sheets, over: escolhido.over, referencia };
    },
  };
}

/** As 24 tentativas da v1: 6 ordenações × 4 heurísticas (a primeira, área + BSSF, é a própria rápida). */
const TENTATIVAS_V1: readonly Tentativa[] = ORDENACOES.flatMap((ordenar) =>
  HEURISTICAS.map((h): Tentativa => (pecas, SW, SH, kerf, aleatorio) => empacotarCom(ordenar(pecas, aleatorio), SW, SH, kerf, h)));

/**
 * Estratégia otimizada v1 (SPEC-002 R10–R16, ADR-0022). CONGELADA (R15): qualquer mudança de comportamento
 * vira `otimizada-v2`; o teste dourado do corpus garante que esta versão não muda.
 */
export const otimizadaV1: EstrategiaCorte = criarOtimizada("otimizada-v1", TENTATIVAS_V1, 8);

/** Nomes aceitos em `settings.corte` (R14). */
export const ESTRATEGIAS_CORTE = ["rapida", "otimizada-v1"] as const;
export type NomeEstrategia = (typeof ESTRATEGIAS_CORTE)[number];

/** `settings.corte` → estratégia; ausente ou desconhecido = rápida (orçamentos antigos continuam iguais). */
export function estrategiaPorNome(nome: unknown): EstrategiaCorte {
  return nome === "otimizada-v1" ? otimizadaV1 : maxRectsBSSF;
}
