// Validação estrutural: flecha de prateleira (SPEC-001 R20–R25, RF-014; notação Z Z26–Z28). Puro e determinístico.
import type { ItemCatalogo, Mm, Modulo, Peca, Projeto, Ref, TipoModulo } from "../tipos";
import { gerarPecas } from "../pecas/gerador";
import { buscarItem } from "../catalogo/precos";

export type UsoModulo = "livros" | "louca" | "roupas" | "decoracao";
export const USOS: readonly UsoModulo[] = ["livros", "louca", "roupas", "decoracao"];
export const ehUso = (v: unknown): v is UsoModulo => typeof v === "string" && (USOS as readonly string[]).includes(v);

/** Carga linear de projeto por uso, kg por metro de prateleira (R20). */
export const CARGA_USO: Readonly<Record<UsoModulo, number>> = { livros: 50, louca: 40, roupas: 20, decoracao: 10 };
/** Uso quando o módulo não informa (R20); null = tipo sem prateleira. */
export const USO_PADRAO: Readonly<Record<TipoModulo, UsoModulo | null>> = {
  estante: "livros", nicho: "livros", aereo: "louca", balcao: "louca", gaveteiro: "louca", torre: "roupas", painel: null, tampo: null,
};
/** Módulo de elasticidade padrão por substrato, MPa (R21): mínimos normativos, conservadores. */
export const E_SUBSTRATO = { MDF: 2200, MDP: 1600 } as const;
/** Fluência de longo prazo (R22). Só exibida. */
export const K_DEF = 2.25;
/** Limites da flecha imediata (R23): atenção acima de L/300, crítico acima de L/150. */
export const RAZAO_ATENCAO = 300;
export const RAZAO_CRITICO = 150;
const G = 9.81;

export type NivelFlecha = "nenhum" | "atencao" | "critico";
export type OrigemE = "catalogo" | "MDF" | "MDP" | "desconhecido";

export interface EntradaFlecha { L: Mm; W: Mm; t: Mm; E: number; cargaKgM: number }

/** δ = 5 q L⁴ / (384 E I), I = W t³ / 12; q em N/mm. Resultado em mm (R22). */
export function flechaPrateleira({ L, W, t, E, cargaKgM }: EntradaFlecha): number {
  const q = (cargaKgM * G) / 1000;
  return (5 * q * L ** 4) / (384 * E * ((W * t ** 3) / 12));
}

export function nivelFlecha(flecha: number, L: Mm): NivelFlecha {
  if (flecha > L / RAZAO_CRITICO) return "critico";
  if (flecha > L / RAZAO_ATENCAO) return "atencao";
  return "nenhum";
}

const atende = (x: EntradaFlecha) => flechaPrateleira(x) <= x.L / RAZAO_ATENCAO;

/** Menor espessura da lista que deixa a prateleira sem aviso; null se nenhuma (R24, Z28). */
export function espessuraQueAtende(x: EntradaFlecha, espessuras: readonly number[]): number | null {
  for (const t of [...espessuras].sort((a, b) => a - b)) if (atende({ ...x, t })) return t;
  return null;
}

/** Maior vão inteiro (mm) sem aviso na espessura atual (R24, Z28). */
export function vaoMaximo(x: EntradaFlecha): number {
  // δ(L) ≤ L/300 ⇔ L³ ≤ 384 E I / (5 q 300); o arredondamento é corrigido a favor da segurança.
  const q = (x.cargaKgM * G) / 1000, I = (x.W * x.t ** 3) / 12;
  let L = Math.max(1, Math.floor(Math.cbrt((384 * x.E * I) / (5 * q * RAZAO_ATENCAO))));
  while (L > 1 && !atende({ ...x, L })) L--;
  while (atende({ ...x, L: L + 1 })) L++;
  return L;
}

/** E da chapa: catálogo > substrato no nome > desconhecido tratado como MDP (R21). */
export function rigidezDaChapa(item: ItemCatalogo | null | undefined): { E: number; origem: OrigemE } {
  const e = item?.moduloElasticidade;
  if (typeof e === "number" && Number.isFinite(e) && e > 0) return { E: e, origem: "catalogo" };
  const nome = (item?.nome ?? "").toLowerCase();
  if (/\bmdf\b/.test(nome)) return { E: E_SUBSTRATO.MDF, origem: "MDF" };
  if (/\bmdp\b|aglomerad/.test(nome)) return { E: E_SUBSTRATO.MDP, origem: "MDP" };
  return { E: E_SUBSTRATO.MDP, origem: "desconhecido" };
}

export interface AvisoEstrutural {
  codigo: "ESTR_FLECHA_PRATELEIRA";
  nivel: Exclude<NivelFlecha, "nenhum">;
  moduloId: string; peca: string; nomePeca: string;
  uso: UsoModulo; usoPadrao: boolean; cargaKgM: number;
  vao: Mm; profundidade: Mm; espessura: Mm; material: Ref; E: number; origemE: OrigemE;
  flecha: number; flechaLongoPrazo: number; limiteAtencao: number; limiteCritico: number;
  sugestao: { espessura: number | null; vaoMaximo: number };
}

/** Uso efetivo do módulo: o informado, ou o padrão do tipo. */
export function usoDoModulo(m: Modulo): { uso: UsoModulo; padrao: boolean } | null {
  if (ehUso(m.uso)) return { uso: m.uso, padrao: false };
  const u = USO_PADRAO[m.type];
  return u ? { uso: u, padrao: true } : null;
}

/**
 * Avisos de flecha de todas as prateleiras do projeto (R24, R25). As peças vêm do gerador (fonte única): o `consolidar`
 * repassa as que já gerou; sem elas, são geradas aqui.
 */
export function validarEstrutura(P: Pick<Projeto, "modules">, catalogo: readonly ItemCatalogo[], pecas?: readonly Peca[]): AvisoEstrutural[] {
  const avisos: AvisoEstrutural[] = [];
  for (const m of P.modules) {
    const u = usoDoModulo(m);
    if (!u) continue;
    const cargaKgM = CARGA_USO[u.uso];
    for (const p of pecas ? pecas.filter((x) => x.mod === m.id) : gerarPecas(m)) {
      if (!p.shelf) continue;
      const item = buscarItem(catalogo, p.mat);
      const { E, origem } = rigidezDaChapa(item);
      const x: EntradaFlecha = { L: p.L, W: p.W, t: p.t, E, cargaKgM };
      const flecha = flechaPrateleira(x);
      const nivel = nivelFlecha(flecha, p.L);
      if (nivel === "nenhum") continue;
      const espessuras = Object.keys(item?.precos ?? {}).map(Number).filter((t) => Number.isFinite(t) && t > 0 && (item!.precos![t] ?? 0) > 0);
      avisos.push({
        codigo: "ESTR_FLECHA_PRATELEIRA", nivel, moduloId: m.id, peca: p.key, nomePeca: p.nome,
        uso: u.uso, usoPadrao: u.padrao, cargaKgM,
        vao: p.L, profundidade: p.W, espessura: p.t, material: p.mat, E, origemE: origem,
        flecha, flechaLongoPrazo: flecha * (1 + K_DEF), limiteAtencao: p.L / RAZAO_ATENCAO, limiteCritico: p.L / RAZAO_CRITICO,
        sugestao: { espessura: espessuraQueAtende(x, espessuras), vaoMaximo: vaoMaximo(x) },
      });
    }
  }
  return avisos;
}
