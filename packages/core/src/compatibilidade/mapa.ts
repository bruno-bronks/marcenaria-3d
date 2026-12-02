// Mapa de compatibilidade (SPEC-006 R8, R22, R23; ADR-0025; Z41). Duas camadas: a derivada, calculada aqui do catálogo
// efetivo e das regras do gerador (nunca gravada), e a curada pela empresa (arestas `substitui`, `incompativel_com` e
// `exige`). A validação e todos os usos das arestas ficam no core, para valerem iguais no editor, no producao-svc e na
// IA. Puro e determinístico.
import type { ItemCatalogo, Modulo, Peca, Ref } from "../tipos";
import { buscarItem, precoChapa } from "../catalogo/precos";
import { calcularFerragens, FERRAGENS_AUTOMATICAS } from "../ferragens/calcular";
import { DIAMETRO_CANECO } from "../pecas/furacao";
import { MINIFIX, S32 } from "../pecas/montagem";
import { gerarPecas } from "../pecas/gerador";
import { geometria } from "../pecas/geometria";
import { ESPESSURA_FUNDO } from "../modulo/tipos-modulo";

export type TipoAresta = "substitui" | "incompativel_com" | "exige";
export const TIPOS_ARESTA: readonly TipoAresta[] = ["substitui", "incompativel_com", "exige"];

/** Exigência de uma ferragem (contrato `RequisitoFerragem`), em mm. */
export type RequisitoFerragem =
  | { tipo: "espessura_porta"; min: number; max: number }
  | { tipo: "comprimentos_corredica"; valores: number[] };

/** Igual ao schema `NovaArestaCompatibilidade` do contrato (OpenAPI 1.24.0). */
export interface NovaAresta {
  tipo: TipoAresta;
  de: Ref;
  /** Obrigatório em `substitui` e `incompativel_com`; ausente em `exige`. */
  para?: Ref;
  /** Obrigatório em `exige`; ausente nos outros tipos. */
  requisito?: RequisitoFerragem;
  nota?: string;
}

/** Igual ao schema `ArestaCompatibilidade`: a aresta gravada, já normalizada. */
export interface Aresta extends NovaAresta {
  id: string;
  /** Instante da gravação (ISO 8601), como veio do banco. */
  criadoEm: string;
  criadoPor: string;
}

/** Campos do módulo que a troca sugerida pode alterar (contrato `TrocaSugerida.campo`). */
export type CampoTroca = "mat" | "matF" | "matB" | "hinge" | "slide" | "handle";
export const CAMPOS_TROCA: readonly CampoTroca[] = ["mat", "matF", "matB", "hinge", "slide", "handle"];

export interface Substituto { ref: Ref; nome: string; motivo: "cadastrado" | "mesmo-tipo" }
/** Igual ao schema `TrocaSugerida` do contrato: só existe com pelo menos um substituto. */
export interface TrocaSugerida { campo: CampoTroca; atual: Ref; substitutos: Substituto[] }

/** Limites da R8 e da R23. */
export const LIMITES_COMPATIBILIDADE = {
  arestasPorEmpresa: 2000,
  nota: 300,
  substitutos: 5,
  espessuraMin: 3, espessuraMax: 60,
  comprimentosMin: 1, comprimentosMax: 20,
  comprimentoMin: 100, comprimentoMax: 1200,
} as const;
const LIM = LIMITES_COMPATIBILIDADE;

export type ResultadoAresta = { ok: true; aresta: NovaAresta } | { ok: false; motivo: string };

const TIPOS_FERRAGEM_COM_REQUISITO = new Set(["dobradica", "corredica"]);
const ausente = (v: unknown) => v === undefined || v === null;
const inteiroEntre = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const citar = (ref: string) => `«${ref.length > 64 ? ref.slice(0, 63) + "…" : ref}»`;
/** Comparação de texto estável (unidades de código), igual em qualquer ambiente: não depende de localidade. */
export const compararRef = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Valida e normaliza uma aresta contra o catálogo efetivo (Z41a). É a validação única: o projeto-svc a usa na gravação
 * (falha → 422 COMPAT_INVALIDA) e o editor no formulário. Normaliza: `incompativel_com` com `de < para`, comprimentos
 * da corrediça em ordem crescente, nota sem espaços nas pontas (vazia some). Campos extras são ignorados (o esquema da
 * rota é quem os recusa), e `null` vale como ausente.
 */
export function validarAresta(nova: unknown, catalogo: readonly ItemCatalogo[]): ResultadoAresta {
  const falha = (motivo: string): ResultadoAresta => ({ ok: false, motivo });
  if (typeof nova !== "object" || nova === null || Array.isArray(nova)) return falha("A aresta precisa ser um objeto.");
  const a = nova as Record<string, unknown>;
  const tipo = a.tipo;
  if (typeof tipo !== "string" || !(TIPOS_ARESTA as readonly string[]).includes(tipo)) {
    return falha("O tipo da aresta precisa ser substitui, incompativel_com ou exige.");
  }
  if (typeof a.de !== "string" || !a.de) return falha("Informe a referência de origem (de).");
  const de = a.de;
  const itemDe = buscarItem(catalogo, de);
  if (!itemDe) return falha(`A referência ${citar(de)} não está no catálogo.`);

  let nota: string | undefined;
  if (!ausente(a.nota)) {
    if (typeof a.nota !== "string") return falha("A nota precisa ser um texto.");
    const aparada = a.nota.trim();
    if (aparada.length > LIM.nota) return falha(`A nota tem ${aparada.length} caracteres; o máximo é ${LIM.nota}.`);
    if (aparada) nota = aparada;
  }
  const comNota = (x: NovaAresta): ResultadoAresta => ({ ok: true, aresta: nota ? { ...x, nota } : x });

  if (tipo === "exige") {
    if (!ausente(a.para)) return falha("Uma aresta exige não tem destino (para): a exigência vai no requisito.");
    if (!TIPOS_FERRAGEM_COM_REQUISITO.has(itemDe.tipo)) {
      return falha(`Só dobradiças e corrediças têm exigência; ${citar(de)} é do tipo ${itemDe.tipo}.`);
    }
    const req = a.requisito;
    if (typeof req !== "object" || req === null || Array.isArray(req)) return falha("Uma aresta exige precisa do requisito.");
    const r = req as Record<string, unknown>;
    if (r.tipo === "espessura_porta") {
      if (itemDe.tipo !== "dobradica") return falha(`A espessura de porta só vale para dobradiça; ${citar(de)} é do tipo ${itemDe.tipo}.`);
      if (!inteiroEntre(r.min, LIM.espessuraMin, LIM.espessuraMax) || !inteiroEntre(r.max, LIM.espessuraMin, LIM.espessuraMax)) {
        return falha(`A espessura da porta precisa de mínimo e máximo inteiros de ${LIM.espessuraMin} a ${LIM.espessuraMax} mm.`);
      }
      if (r.min > r.max) return falha("A espessura mínima da porta não pode passar da máxima.");
      return comNota({ tipo, de, requisito: { tipo: "espessura_porta", min: r.min, max: r.max } });
    }
    if (r.tipo === "comprimentos_corredica") {
      if (itemDe.tipo !== "corredica") return falha(`Os comprimentos só valem para corrediça; ${citar(de)} é do tipo ${itemDe.tipo}.`);
      const v = r.valores;
      if (!Array.isArray(v) || v.length < LIM.comprimentosMin || v.length > LIM.comprimentosMax) {
        return falha(`Informe de ${LIM.comprimentosMin} a ${LIM.comprimentosMax} comprimentos de corrediça.`);
      }
      if (!v.every((x) => inteiroEntre(x, LIM.comprimentoMin, LIM.comprimentoMax))) {
        return falha(`Cada comprimento de corrediça precisa ser um inteiro de ${LIM.comprimentoMin} a ${LIM.comprimentoMax} mm.`);
      }
      if (new Set(v).size !== v.length) return falha("Os comprimentos de corrediça não podem se repetir.");
      const valores = [...(v as number[])].sort((x, y) => x - y);
      return comNota({ tipo, de, requisito: { tipo: "comprimentos_corredica", valores } });
    }
    return falha("O requisito precisa ser espessura_porta ou comprimentos_corredica.");
  }

  // substitui e incompativel_com: ligam dois itens do catálogo.
  if (!ausente(a.requisito)) return falha(`Uma aresta ${tipo} não tem requisito.`);
  if (typeof a.para !== "string" || !a.para) return falha("Informe a referência de destino (para).");
  const para = a.para;
  const itemPara = buscarItem(catalogo, para);
  if (!itemPara) return falha(`A referência ${citar(para)} não está no catálogo.`);
  if (de === para) return falha("Um item não pode ser ligado a ele mesmo.");
  if (tipo === "substitui") {
    if (itemDe.tipo !== itemPara.tipo) {
      return falha(`Um item só substitui outro do mesmo tipo: ${citar(de)} é do tipo ${itemDe.tipo} e ${citar(para)} é do tipo ${itemPara.tipo}.`);
    }
    return comNota({ tipo, de, para });
  }
  // Simétrica: uma só forma gravada.
  return comNota(compararRef(de, para) < 0 ? { tipo: "incompativel_com", de, para } : { tipo: "incompativel_com", de: para, para: de });
}

/** Chave de duplicata da Z41a: (tipo, de, para, tipo do requisito). Passe a aresta já normalizada. */
export function chaveAresta(a: Pick<NovaAresta, "tipo" | "de" | "para" | "requisito">): string {
  return JSON.stringify([a.tipo, a.de, a.para ?? null, a.requisito?.tipo ?? null]);
}

/**
 * Arestas utilizáveis com o catálogo de agora: revalida cada uma e ignora em silêncio a que não vale mais (item saiu do
 * catálogo ou mudou de tipo, R8). Mantém a ordem de cadastro e descarta duplicatas (a primeira vence).
 */
export function arestasValidas(arestas: readonly unknown[] | undefined, catalogo: readonly ItemCatalogo[]): NovaAresta[] {
  const vistas = new Set<string>();
  const saida: NovaAresta[] = [];
  for (const a of arestas ?? []) {
    const r = validarAresta(a, catalogo);
    if (!r.ok) continue;
    const k = chaveAresta(r.aresta);
    if (vistas.has(k)) continue;
    vistas.add(k);
    saida.push(r.aresta);
  }
  return saida;
}

// ---------------- camada derivada (R8.1) ----------------

export interface FuroExigido { diametro: number; descricao: string }
export interface GrafoDerivado {
  /** Chapa —tem_fita→ Fita: chapas com `fita > 0` (R$/m). */
  temFita: { chapa: Ref; fita: number }[];
  /** Ferragem —exige_furacao→ Furação: o que o gerador de peças fura para cada ferragem do catálogo. */
  exigeFuracao: { ferragem: Ref; furos: FuroExigido[] }[];
}

const FUROS_CANECO: readonly FuroExigido[] = [{ diametro: DIAMETRO_CANECO, descricao: `caneco Ø${DIAMETRO_CANECO}` }];
const FUROS_AUTOMATICOS: Readonly<Record<string, readonly FuroExigido[]>> = {
  [FERRAGENS_AUTOMATICAS.minifix]: [
    { diametro: MINIFIX.dTambor, descricao: `tambor do minifix Ø${MINIFIX.dTambor}` },
    { diametro: MINIFIX.dTopo, descricao: `furo de topo do minifix Ø${MINIFIX.dTopo}` },
  ],
  [FERRAGENS_AUTOMATICAS.suportePrateleira]: [{ diametro: S32.d, descricao: `sistema ${S32.passo} Ø${S32.d}` }],
};

/** Camada derivada do mapa, calculada do catálogo efetivo (nunca gravada; ADR-0025). Ordem do catálogo, sem repetir ref. */
export function grafoDerivado(catalogo: readonly ItemCatalogo[]): GrafoDerivado {
  const temFita: GrafoDerivado["temFita"] = [];
  const exigeFuracao: GrafoDerivado["exigeFuracao"] = [];
  const vistos = new Set<Ref>();
  for (const it of catalogo) {
    if (vistos.has(it.ref)) continue;   // a primeira ocorrência vence, como em buscarItem
    vistos.add(it.ref);
    if (it.tipo === "chapa" && typeof it.fita === "number" && it.fita > 0) temFita.push({ chapa: it.ref, fita: it.fita });
    const furos = it.tipo === "dobradica" ? FUROS_CANECO : FUROS_AUTOMATICOS[it.ref];
    if (furos) exigeFuracao.push({ ferragem: it.ref, furos: furos.map((f) => ({ ...f })) });
  }
  return { temFita, exigeFuracao };
}

// ---------------- referências efetivas do módulo ----------------

/** O que o módulo usa de fato: campos que geram peça ou ferragem, materiais de ajuste de peça e ferragens automáticas. */
export interface UsoEfetivo {
  campos: { campo: CampoTroca; ref: Ref }[];
  /** Materiais vindos de ajuste de peça (`ov[peca].mat`), que não são campo do módulo. */
  ajustes: Ref[];
  automaticas: Ref[];
  temPortas: boolean;
  temGavetas: boolean;
}

function pecasDe(m: Modulo, pecas?: readonly Peca[]): readonly Peca[] | null {
  if (pecas) return pecas;
  try { return gerarPecas(m); } catch { return null; }
}

/** Uso efetivo do módulo. Se as peças não podem ser geradas (módulo malformado), vale cada campo preenchido. */
export function usoEfetivo(m: Modulo, pecas?: readonly Peca[]): UsoEfetivo {
  const ps = pecasDe(m, pecas);
  const caixa = !m.panel && !m.top;
  if (!ps) {
    return {
      campos: CAMPOS_TROCA.filter((c) => typeof m[c] === "string" && m[c]).map((campo) => ({ campo, ref: m[campo] })),
      ajustes: [], automaticas: [], temPortas: false, temGavetas: false,
    };
  }
  const ajustado = (p: Peca) => !!(m.ov || {})[p.key]?.mat;
  const temPortas = ps.some((p) => p.door);
  const temGavetas = caixa && (m.drawers | 0) > 0;
  const usa: Record<CampoTroca, boolean> = {
    mat: ps.some((p) => (p.role === "corpo" || p.role === "gaveta") && !ajustado(p)),
    matF: ps.some((p) => p.role === "frente" && !ajustado(p)),
    matB: ps.some((p) => p.role === "fundo" && !ajustado(p)),
    hinge: ps.some((p) => p.door && p.ops.some((o) => o.auto)),
    slide: temGavetas,
    handle: ps.some((p) => p.handle),
  };
  const hw = calcularFerragens(m, ps);
  return {
    campos: CAMPOS_TROCA.filter((c) => usa[c] && typeof m[c] === "string" && m[c]).map((campo) => ({ campo, ref: m[campo] })),
    ajustes: unicos(ps.filter(ajustado).map((p) => p.mat)),
    automaticas: Object.values(FERRAGENS_AUTOMATICAS).filter((r) => (hw[r] ?? 0) > 0),
    temPortas, temGavetas,
  };
}

function unicos(refs: readonly Ref[]): Ref[] {
  return [...new Set(refs.filter((r) => typeof r === "string" && r))];
}

/**
 * Referências efetivas do módulo (R22): `mat`, `matF`, `matB`, `hinge`, `slide` e `handle` quando geram peça ou
 * ferragem, os materiais de ajuste de peça e as ferragens automáticas (minifix, suporte de prateleira, pé). Sem repetir.
 */
export function refsDoModulo(m: Modulo, pecas?: readonly Peca[]): Ref[] {
  const u = usoEfetivo(m, pecas);
  return unicos([...u.campos.map((c) => c.ref), ...u.ajustes, ...u.automaticas]);
}

/** Referências do módulo tirando a contribuição de um campo (a referência continua se outro campo também a usa). */
export function refsSemCampo(u: UsoEfetivo, campo: CampoTroca): Ref[] {
  return unicos([...u.campos.filter((c) => c.campo !== campo).map((c) => c.ref), ...u.ajustes, ...u.automaticas]);
}

// ---------------- usos das arestas ----------------

/** Índice das arestas válidas para consultas de vizinhança de 1 salto (ADR-0025). */
export interface IndiceMapa {
  substitui: Map<Ref, Ref[]>;
  incompativel: Map<Ref, Set<Ref>>;
  exige: Map<Ref, RequisitoFerragem>;
  /** Pares `incompativel_com` na forma normalizada (de < para), com a nota. */
  pares: NovaAresta[];
}

export function indexarMapa(validas: readonly NovaAresta[]): IndiceMapa {
  const idx: IndiceMapa = { substitui: new Map(), incompativel: new Map(), exige: new Map(), pares: [] };
  const liga = (a: Ref, b: Ref) => idx.incompativel.set(a, (idx.incompativel.get(a) ?? new Set()).add(b));
  for (const a of validas) {
    if (a.tipo === "substitui") idx.substitui.set(a.de, [...(idx.substitui.get(a.de) ?? []), a.para!]);
    else if (a.tipo === "incompativel_com") { liga(a.de, a.para!); liga(a.para!, a.de); idx.pares.push(a); }
    else if (!idx.exige.has(a.de)) idx.exige.set(a.de, a.requisito!);
  }
  return idx;
}

/** Comprimento de corrediça que o gerador usa no módulo (`slideL`). */
export const comprimentoCorredica = (m: Modulo) => geometria(m).slideL;

/**
 * O módulo cumpre a exigência da ferragem? Espessura da porta (`t`) só conta em módulo com portas; comprimento da
 * corrediça (`slideL`) só em módulo com gavetas. Sem exigência cadastrada, cumpre.
 */
export function cumpreExigencia(req: RequisitoFerragem | undefined, m: Modulo, u: Pick<UsoEfetivo, "temPortas" | "temGavetas">): boolean {
  if (!req) return true;
  if (req.tipo === "espessura_porta") return !u.temPortas || (m.t >= req.min && m.t <= req.max);
  return !u.temGavetas || req.valores.includes(comprimentoCorredica(m));
}

export interface ContextoSubstitutos {
  /** Catálogo efetivo da empresa. */
  catalogo: readonly ItemCatalogo[];
  /** Arestas da empresa (as inválidas para o catálogo de agora são ignoradas). */
  arestas?: readonly unknown[];
  /** Peças do módulo, se já geradas (evita gerar de novo). */
  pecas?: readonly Peca[];
}

/** Uso interno: substitutos com o índice e o uso já calculados (a revisão chama uma vez por achado). */
export function substitutosComIndice(
  ref: Ref, m: Modulo, campo: CampoTroca, catalogo: readonly ItemCatalogo[], idx: IndiceMapa, u: UsoEfetivo,
): Substituto[] {
  const atual = buscarItem(catalogo, ref);
  if (!atual) return [];
  const outras = refsSemCampo(u, campo);
  const espessura = campo === "matB" ? ESPESSURA_FUNDO : m.t;
  const aceita = (it: ItemCatalogo | null): it is ItemCatalogo => {
    if (!it || it.ref === ref || it.tipo !== atual.tipo) return false;
    if (it.tipo === "chapa" && it.precos?.[espessura] == null) return false;
    const inc = idx.incompativel.get(it.ref);
    if (inc && outras.some((o) => o !== it.ref && inc.has(o))) return false;
    return cumpreExigencia(idx.exige.get(it.ref), m, u);
  };

  const saida: Substituto[] = [];
  const ja = new Set<Ref>();
  for (const r of idx.substitui.get(ref) ?? []) {
    const it = buscarItem(catalogo, r);
    if (ja.has(r) || !aceita(it)) continue;
    ja.add(r);
    saida.push({ ref: it.ref, nome: it.nome, motivo: "cadastrado" });
  }
  const preco = (it: ItemCatalogo) => (it.tipo === "chapa" ? +it.precos![espessura]! : precoChapa(it, espessura));
  const mesmoTipo: { it: ItemCatalogo; preco: number }[] = [];
  for (const it of catalogo) {
    if (ja.has(it.ref) || buscarItem(catalogo, it.ref) !== it || !aceita(it)) continue;
    ja.add(it.ref);
    const p = preco(it);
    mesmoTipo.push({ it, preco: Number.isFinite(p) ? p : Number.MAX_VALUE });
  }
  mesmoTipo.sort((a, b) => a.preco - b.preco || compararRef(a.it.ref, b.it.ref));
  for (const { it } of mesmoTipo) saida.push({ ref: it.ref, nome: it.nome, motivo: "mesmo-tipo" });
  return saida.slice(0, LIM.substitutos);
}

/**
 * Substitutos de `ref` no `campo` do módulo (R23, Z41b): primeiro os `substitui` cadastrados (ordem de cadastro), depois
 * os itens do mesmo tipo do mais barato ao mais caro (chapa pelo preço na espessura do módulo; desempate pela
 * referência). Ficam de fora o próprio item, outro tipo, item incompatível com outra referência do módulo, item cuja
 * exigência o módulo não cumpre e chapa sem preço na espessura. No máximo 5.
 */
export function substitutos(ref: Ref, m: Modulo, campo: CampoTroca, ctx: ContextoSubstitutos): Substituto[] {
  const idx = indexarMapa(arestasValidas(ctx.arestas, ctx.catalogo));
  return substitutosComIndice(ref, m, campo, ctx.catalogo, idx, usoEfetivo(m, ctx.pecas));
}
