// Revisão técnica determinística do projeto (SPEC-006 R18, F5.2; Z39). Sem IA e sem custo: o editor mostra sempre,
// e a revisão pela IA (R19) parte destes achados, que ela nunca remove nem rebaixa. Pura e determinística.
import type { Ambiente, ItemCatalogo, Modulo, Projeto } from "../tipos";
import { AMBIENTE_PADRAO } from "../modulo/fabrica";
import { geometria } from "../pecas/geometria";
import { gerarPecas } from "../pecas/gerador";
import { consolidar, type ResultadoProjeto } from "../projeto/consolidar";
import type { AvisoEstrutural } from "../estrutura/flecha";
import { CATALOGO_BASE } from "../catalogo/base";
import { buscarItem } from "../catalogo/precos";
import { sha256Hex } from "../util/hash";
import {
  arestasValidas, compararRef, comprimentoCorredica, cumpreExigencia, indexarMapa, substitutosComIndice, usoEfetivo,
  type CampoTroca, type IndiceMapa, type NovaAresta, type TrocaSugerida, type UsoEfetivo,
} from "../compatibilidade/mapa";

export type SeveridadeAchado = "alta" | "media" | "baixa";
export type CategoriaAchado = "geometria" | "ergonomia" | "estrutura" | "ferragens" | "aproveitamento" | "custo" | "outros";

/** Igual ao schema `AchadoRevisao` do contrato (OpenAPI 1.24.0). Os achados do core têm sempre `origem: "regra"`. */
export interface AchadoRevisao {
  id: string;
  origem: "regra" | "ia";
  severidade: SeveridadeAchado;
  categoria: CategoriaAchado;
  /** Índice do módulo no projeto; null = projeto inteiro. */
  modulo: number | null;
  moduloId?: string;
  codigo: string;
  mensagem: string;
  sugestao?: string;
  /** Só nos achados de regra da R22 que têm substituto (F5.4); a IA nunca cria nem altera. */
  troca?: TrocaSugerida;
}

export interface OpcoesRevisao {
  /**
   * Catálogo efetivo da empresa: consolida o projeto quando `resultado` não é informado e dá o tipo, o nome, a fita e
   * os preços dos itens nas regras da R22. Ausente = catálogo base.
   */
  catalogo?: readonly ItemCatalogo[];
  /** Arestas do mapa de compatibilidade da empresa (R8, R22). Sem elas, só `REV_SEM_FITA` (que depende só do catálogo) roda. */
  compatibilidade?: readonly NovaAresta[];
}

/** Limites da tabela da R18, em mm (e fração, para a chapa ociosa). */
export const LIMITES_REVISAO = {
  bancadaMin: 850, bancadaMax: 950,
  /** Tampo de pedra que não é desenhado no projeto: somado quando não há módulo de tampo sobre o balcão. */
  tampoAssumido: 30,
  aereoFolgaMin: 450, aereoTopoMax: 2300,
  balcaoProfMin: 500, aereoProfMax: 400,
  gavetaLarguraMax: 1000,
  portaLarguraMax: 600, portaAlturaMax: 2200,
  chapaOcupacaoMin: 0.25,
} as const;

/** Encostar não é sobrepor: só conta interpenetração acima de 1 mm em todos os eixos (mesma regra do ia-svc). */
export const TOLERANCIA_MM = 1;
/** Tampo "sobre o balcão": base do tampo entre o topo do balcão (−1 mm) e 50 mm acima dele. */
export const APOIO_TAMPO_MM = 50;

/**
 * Ordem dos códigos nas tabelas da R18 e da R22 (desempate estável dentro do mesmo módulo e severidade): as regras do
 * mapa entram com as de ferragens, e a fita, que é custo de chapa, antes da chapa ociosa.
 */
const ORDEM_CODIGOS = [
  "REV_SOBREPOSICAO", "REV_FORA_DO_AMBIENTE", "REV_ALTURA_BANCADA", "REV_AEREO_BAIXO", "REV_AEREO_ALTO",
  "REV_PROFUNDIDADE", "REV_FLECHA", "REV_GAVETA_LARGA", "REV_PORTA_LARGA",
  "REV_INCOMPATIVEL", "REV_REQUISITO_FERRAGEM", "REV_SEM_FITA", "REV_CHAPA_OCIOSA",
] as const;
type CodigoRevisao = (typeof ORDEM_CODIGOS)[number];
const PESO_SEVERIDADE: Readonly<Record<SeveridadeAchado, number>> = { alta: 0, media: 1, baixa: 2 };
const MAX_TEXTO = 500;
const MAX_ID = 120;

/**
 * id estável = código + id do módulo + referências (R22). Se passar dos 120 caracteres do contrato, as referências
 * viram um resumo SHA-256 (e, se ainda passar, o módulo também): continua estável e único na prática.
 */
function idEstavel(codigo: string, chave: string, refs: readonly string[]): string {
  const completo = [codigo, chave, ...refs].join(":");
  if (completo.length <= MAX_ID) return completo;
  const curto = `${codigo}:${chave}:${sha256Hex(refs.join(":")).slice(0, 16)}`;
  return curto.length <= MAX_ID ? curto : `${codigo}:${sha256Hex([chave, ...refs].join(":")).slice(0, 32)}`;
}

/** Caixa ocupada no ambiente (mm): x e z no piso, y na altura. */
export interface CaixaModulo { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }

const finito = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Mesma convenção do editor 3D (apps/web/src/viewer/arrastar.ts e layout.ts) e do ia-svc (geometria.py): o módulo é
 * posicionado pelo canto (x, z), gira em torno do centro (x + w/2, z + d/2) e, girado 90°/270°, a pegada no piso troca
 * largura por profundidade. Na altura ocupa [y, y + h].
 */
export function caixaDoModulo(m: Pick<Modulo, "x" | "y" | "z" | "w" | "h" | "d" | "rot">): CaixaModulo {
  const w = finito(m.w), d = finito(m.d), h = finito(m.h), y = finito(m.y);
  const girado = ((Math.round(finito(m.rot) / 90) % 2) + 2) % 2 === 1;
  const ex = girado ? d : w, ez = girado ? w : d;
  const cx = finito(m.x) + w / 2, cz = finito(m.z) + d / 2;
  return { x0: cx - ex / 2, x1: cx + ex / 2, y0: y, y1: y + h, z0: cz - ez / 2, z1: cz + ez / 2 };
}

const sobrepoeNoPiso = (a: CaixaModulo, b: CaixaModulo) =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > TOLERANCIA_MM && Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > TOLERANCIA_MM;
const sobrepoe = (a: CaixaModulo, b: CaixaModulo) => sobrepoeNoPiso(a, b) && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > TOLERANCIA_MM;

const mm = (v: number) => `${Math.round(v)} mm`;
const decimal = (v: number) => v.toFixed(1).replace(".", ",");
const corta = (s: string, max = MAX_TEXTO) => (s.length <= max ? s : s.slice(0, max - 1) + "…");
const nomeDe = (m: Modulo, i: number) => `«${corta(typeof m.nome === "string" && m.nome.trim() ? m.nome.trim() : `módulo ${i + 1}`, 60)}»`;
const lista = (itens: string[], max = 3) =>
  itens.length <= max ? itens.join(", ") : `${itens.slice(0, max).join(", ")} e mais ${itens.length - max}`;

const ehBalcao = (m: Modulo) => m.type === "balcao";
const ehAereo = (m: Modulo) => m.type === "aereo";
const ehTampo = (m: Modulo) => !!m.top;
/** Superfícies que podem ficar "logo abaixo" de um aéreo: balcões, gaveteiros e tampos. */
const ehBase = (m: Modulo) => m.type === "balcao" || m.type === "gaveteiro" || ehTampo(m);
const ehCaixa = (m: Modulo) => !m.panel && !m.top;

/**
 * Revisão técnica do projeto (SPEC-006 R18). `resultado` é o `consolidar` do mesmo projeto (com o catálogo da
 * empresa); sem ele, o core consolida com `opts.catalogo` (ou o catálogo base). Ordem: severidade (alta → baixa),
 * depois o índice do módulo (achados do projeto inteiro por último) e a ordem da tabela da R18.
 * Passe o projeto normalizado (`normalizarProjeto`): campos ausentes valem 0 aqui.
 */
export function revisarProjeto(projeto: Projeto, resultado?: ResultadoProjeto, opts: OpcoesRevisao = {}): AchadoRevisao[] {
  const modulos: readonly Modulo[] = Array.isArray(projeto.modules) ? projeto.modules : [];
  const room: Ambiente = { ...AMBIENTE_PADRAO, ...(projeto.room || {}) };
  const L = LIMITES_REVISAO;

  let r: ResultadoProjeto | null = resultado ?? null;
  if (!r) {
    try { r = consolidar({ ...projeto, modules: [...modulos] }, opts.catalogo ? { catalogo: opts.catalogo } : {}); }
    catch { r = null; }   // módulo inválido: as regras que dependem das peças ficam de fora, as demais seguem
  }

  // id estável = código + id do módulo; se dois módulos repetem o id, o segundo em diante ganha "@índice".
  const vistos = new Map<string, number>();
  const chave = modulos.map((m, i) => {
    const id = typeof m.id === "string" ? m.id : String(i);
    const n = vistos.get(id) ?? 0;
    vistos.set(id, n + 1);
    return n === 0 ? id : `${id}@${i}`;
  });
  const indiceDoId = new Map<string, number>();
  modulos.forEach((m, i) => { if (!indiceDoId.has(m.id)) indiceDoId.set(m.id, i); });

  const achados: AchadoRevisao[] = [];
  const doModulo = (
    i: number, codigo: CodigoRevisao, categoria: CategoriaAchado, severidade: SeveridadeAchado, mensagem: string, sugestao: string,
    extra: { refs?: readonly string[]; troca?: TrocaSugerida | null } = {},
  ) => {
    achados.push({
      id: extra.refs ? idEstavel(codigo, chave[i]!, extra.refs) : `${codigo}:${chave[i]}`, origem: "regra", severidade, categoria,
      modulo: i, moduloId: modulos[i]!.id, codigo, mensagem: corta(mensagem), sugestao: corta(sugestao),
      ...(extra.troca ? { troca: extra.troca } : {}),
    });
  };

  const caixas = modulos.map(caixaDoModulo);

  // Topo efetivo de cada balcão: o do tampo apoiado sobre ele, se houver (o mais alto), senão o do próprio módulo.
  const topoEfetivo = (i: number): { topo: number; tampo: number | null } => {
    const c = caixas[i]!;
    let topo = c.y1, tampo: number | null = null;
    modulos.forEach((t, k) => {
      if (k === i || !ehTampo(t)) return;
      const ct = caixas[k]!;
      if (!sobrepoeNoPiso(c, ct) || ct.y0 < c.y1 - TOLERANCIA_MM || ct.y0 > c.y1 + APOIO_TAMPO_MM) return;
      if (ct.y1 > topo) { topo = ct.y1; tampo = k; }
    });
    return { topo, tampo };
  };

  // Flecha: um achado por módulo, com o pior aviso (R24 da SPEC-001).
  const flechas = new Map<number, AvisoEstrutural[]>();
  for (const a of r?.estrutura ?? []) {
    const i = indiceDoId.get(a.moduloId);
    if (i !== undefined) flechas.set(i, [...(flechas.get(i) ?? []), a]);
  }

  modulos.forEach((m, i) => {
    const c = caixas[i]!;
    const nome = nomeDe(m, i);

    // REV_SOBREPOSICAO — reportado no módulo de maior índice do par, citando os anteriores.
    const colide = modulos.flatMap((o, k) => (k < i && sobrepoe(caixas[k]!, c) ? [nomeDe(o, k)] : []));
    if (colide.length) {
      doModulo(i, "REV_SOBREPOSICAO", "geometria", "alta",
        `O módulo ${nome} ocupa o mesmo espaço que ${lista(colide)}.`,
        "Mova ou redimensione um dos módulos para que não se interpenetrem.");
    }

    // REV_FORA_DO_AMBIENTE
    const fora: string[] = [];
    if (c.x0 < 0 || c.x1 > room.w) fora.push(`a largura (x de ${mm(c.x0)} a ${mm(c.x1)}; o ambiente tem ${mm(room.w)})`);
    if (c.z0 < 0 || c.z1 > room.d) fora.push(`a profundidade (z de ${mm(c.z0)} a ${mm(c.z1)}; o ambiente tem ${mm(room.d)})`);
    if (c.y0 < 0 || c.y1 > room.h) fora.push(`a altura (topo a ${mm(c.y1)}; o pé-direito é ${mm(room.h)})`);
    if (fora.length) {
      doModulo(i, "REV_FORA_DO_AMBIENTE", "geometria", "alta",
        `O módulo ${nome} passa do ambiente em ${fora.join(" e em ")}.`,
        "Reposicione o módulo ou reduza as medidas para caber no ambiente.");
    }

    // REV_ALTURA_BANCADA
    if (ehBalcao(m)) {
      const efetivo = topoEfetivo(i), tampo = efetivo.tampo;
      // Sem módulo de tampo, a bancada de pedra existe mas não está desenhada: conta a espessura usual.
      const topo = efetivo.topo + (tampo === null ? L.tampoAssumido : 0);
      if (topo < L.bancadaMin || topo > L.bancadaMax) {
        const comTampo = tampo !== null ? ` com o tampo ${nomeDe(modulos[tampo]!, tampo)}`
          : ` (contando um tampo de pedra de ${L.tampoAssumido} mm, que não está no projeto)`;
        const ajuste = topo < L.bancadaMin ? `suba ${mm(L.bancadaMin - topo)}` : `baixe ${mm(topo - L.bancadaMax)}`;
        doModulo(i, "REV_ALTURA_BANCADA", "ergonomia", "media",
          `A bancada do balcão ${nome}${comTampo} fica a ${mm(topo)} do chão, fora da faixa usual de ${L.bancadaMin} a ${L.bancadaMax} mm.`,
          `Ajuste a altura (pés, módulo ou tampo): ${ajuste} para ficar entre ${L.bancadaMin} e ${L.bancadaMax} mm.`);
      }
    }

    if (ehAereo(m)) {
      // REV_AEREO_BAIXO — a superfície mais alta logo abaixo (mesma pegada no piso), que não passe da base do aéreo.
      let sob: { topo: number; k: number } | null = null;
      for (let k = 0; k < modulos.length; k++) {
        const cb = caixas[k]!;
        if (k === i || !ehBase(modulos[k]!) || !sobrepoeNoPiso(c, cb) || cb.y1 > c.y0 + TOLERANCIA_MM) continue;
        if (!sob || cb.y1 > sob.topo) sob = { topo: cb.y1, k };
      }
      if (sob && c.y0 - sob.topo < L.aereoFolgaMin) {
        const folga = c.y0 - sob.topo;
        doModulo(i, "REV_AEREO_BAIXO", "ergonomia", "media",
          `O aéreo ${nome} fica só ${mm(folga)} acima de ${nomeDe(modulos[sob.k]!, sob.k)} (topo a ${mm(sob.topo)}); o mínimo usual é ${L.aereoFolgaMin} mm.`,
          `Suba o aéreo para a base ficar a pelo menos ${mm(sob.topo + L.aereoFolgaMin)} do chão.`);
      }
      // REV_AEREO_ALTO
      if (c.y1 > L.aereoTopoMax) {
        doModulo(i, "REV_AEREO_ALTO", "ergonomia", "baixa",
          `O topo do aéreo ${nome} fica a ${mm(c.y1)} do chão, acima de ${L.aereoTopoMax} mm: a prateleira de cima fica fora do alcance.`,
          `Baixe o aéreo ou reduza a altura para o topo ficar até ${L.aereoTopoMax} mm.`);
      }
    }

    // REV_PROFUNDIDADE
    if (ehBalcao(m) && finito(m.d) < L.balcaoProfMin) {
      doModulo(i, "REV_PROFUNDIDADE", "ergonomia", "baixa",
        `O balcão ${nome} tem ${mm(m.d)} de profundidade, menos que os ${L.balcaoProfMin} mm usuais (cuba, cooktop e eletrodomésticos).`,
        `Aumente a profundidade para pelo menos ${L.balcaoProfMin} mm.`);
    } else if (ehAereo(m) && finito(m.d) > L.aereoProfMax) {
      doModulo(i, "REV_PROFUNDIDADE", "ergonomia", "baixa",
        `O aéreo ${nome} tem ${mm(m.d)} de profundidade, mais que os ${L.aereoProfMax} mm usuais: atrapalha quem trabalha na bancada.`,
        `Reduza a profundidade para até ${L.aereoProfMax} mm.`);
    }

    // REV_FLECHA
    const avisos = flechas.get(i);
    if (avisos?.length) {
      const pior = avisos.reduce((a, b) => (b.flecha / b.vao > a.flecha / a.vao ? b : a));
      const critico = avisos.some((a) => a.nivel === "critico");
      const qtd = avisos.length === 1 ? "1 prateleira" : `${avisos.length} prateleiras`;
      const sugestoes = [
        pior.sugestao.espessura !== null ? `use chapa de ${pior.sugestao.espessura} mm` : "",
        `reduza o vão para até ${mm(pior.sugestao.vaoMaximo)} com uma divisória`,
        "ou diminua a carga (uso)",
      ].filter(Boolean);
      doModulo(i, "REV_FLECHA", "estrutura", critico ? "alta" : "baixa",
        `${qtd} do módulo ${nome} ${avisos.length === 1 ? "verga" : "vergam"} além do limite${critico ? " crítico" : ""}: a pior (${pior.nomePeca}, vão de ${mm(pior.vao)}, ${pior.espessura} mm) flete ${decimal(pior.flecha)} mm, acima de L/300 = ${decimal(pior.limiteAtencao)} mm.`,
        sugestoes.join(", ").replace(/^./, (s) => s.toUpperCase()) + ".");
    }

    if (ehCaixa(m)) {
      const g = geometria(m);
      // REV_GAVETA_LARGA — largura interna da caixa da gaveta (contrafrente).
      if (g.nD > 0) {
        const interna = Math.round(g.bw - 2 * g.t);
        if (interna > L.gavetaLarguraMax) {
          doModulo(i, "REV_GAVETA_LARGA", "ferragens", "media",
            `As gavetas do módulo ${nome} têm ${mm(interna)} de largura interna, acima de ${L.gavetaLarguraMax} mm: a gaveta empena e as corrediças travam.`,
            `Divida em dois módulos ou reduza a largura para a gaveta ficar com até ${L.gavetaLarguraMax} mm internos.`);
        }
      }
      // REV_PORTA_LARGA — as mesmas medidas do gerador de peças.
      if (g.nP > 0) {
        const largura = Math.round(m.w / g.nP - g.gap), altura = Math.round(g.doorExt - g.gap);
        const excessos = [
          largura > L.portaLarguraMax ? `${mm(largura)} de largura (máximo usual ${L.portaLarguraMax} mm)` : "",
          altura > L.portaAlturaMax ? `${mm(altura)} de altura (máximo usual ${L.portaAlturaMax} mm)` : "",
        ].filter(Boolean);
        if (excessos.length) {
          doModulo(i, "REV_PORTA_LARGA", "ferragens", "media",
            `${g.nP === 1 ? "A porta" : "Cada porta"} do módulo ${nome} tem ${excessos.join(" e ")}: pesa nas dobradiças e tende a empenar.`,
            largura > L.portaLarguraMax ? "Aumente o número de portas ou reduza a largura do módulo." : "Divida a altura em duas portas ou use gavetas na parte de baixo.");
        }
      }
    }
  });

  regrasDoMapa(modulos, opts, doModulo);

  // REV_CHAPA_OCIOSA — um achado do projeto, listando os grupos com uma chapa só e ocupação abaixo de 25 % da área útil.
  if (r) {
    const util = (r.config.sheetL - 2 * r.config.trim) * (r.config.sheetW - 2 * r.config.trim);
    const ociosos = util > 0
      ? r.cut.filter((g) => g.resultado.sheets.length === 1 && g.resultado.sheets[0]!.area / util < L.chapaOcupacaoMin)
      : [];
    if (ociosos.length) {
      const grupos = ociosos.map((g) => `${g.item?.nome ?? g.mat} ${g.t} mm (${Math.round((g.resultado.sheets[0]!.area / util) * 100)} % ocupada)`);
      achados.push({
        id: "REV_CHAPA_OCIOSA:projeto", origem: "regra", severidade: "baixa", categoria: "aproveitamento", modulo: null,
        codigo: "REV_CHAPA_OCIOSA",
        mensagem: corta(`${ociosos.length === 1 ? "Um material usa" : `${ociosos.length} materiais usam`} uma chapa só, com pouca ocupação: ${lista(grupos, 4)}.`),
        sugestao: "Troque as peças desse material por um material já usado no projeto, ou aproveite a sobra como retalho.",
      });
    }
  }

  const peso = (a: AchadoRevisao) => (a.modulo === null ? Number.MAX_SAFE_INTEGER : a.modulo);
  return achados.sort((a, b) =>
    PESO_SEVERIDADE[a.severidade] - PESO_SEVERIDADE[b.severidade]
    || peso(a) - peso(b)
    || ORDEM_CODIGOS.indexOf(a.codigo as CodigoRevisao) - ORDEM_CODIGOS.indexOf(b.codigo as CodigoRevisao));
}

// ---------------- regras do mapa de compatibilidade (R22, F5.4) ----------------

type DoModulo = (
  i: number, codigo: CodigoRevisao, categoria: CategoriaAchado, severidade: SeveridadeAchado, mensagem: string, sugestao: string,
  extra?: { refs?: readonly string[]; troca?: TrocaSugerida | null },
) => void;

const ehMaterial = (tipo: string | undefined) => tipo === "chapa" || tipo === "fundo";
const CAMPOS_FERRAGEM: readonly CampoTroca[] = ["hinge", "slide", "handle"];
const CAMPOS_MATERIAL: readonly CampoTroca[] = ["matF", "mat", "matB"];
const juntar = (itens: string[]) => (itens.length <= 1 ? itens.join("") : `${itens.slice(0, -1).join(", ")} e ${itens.at(-1)}`);

/**
 * `REV_INCOMPATIVEL`, `REV_REQUISITO_FERRAGEM` e `REV_SEM_FITA` sobre as referências efetivas de cada módulo. Módulo
 * cujas peças não podem ser geradas fica de fora (as regras de geometria já o avaliam).
 */
function regrasDoMapa(modulos: readonly Modulo[], opts: OpcoesRevisao, doModulo: DoModulo): void {
  const catalogo = opts.catalogo ?? CATALOGO_BASE;
  const idx: IndiceMapa = indexarMapa(arestasValidas(opts.compatibilidade, catalogo));
  const item = (ref: string) => buscarItem(catalogo, ref);
  const nomeItem = (ref: string) => `«${corta(item(ref)?.nome?.trim() || ref, 80)}»`;
  // Atalho: sem arestas válidas, só a fita importa, e só se o módulo usa (por campo ou ajuste) uma chapa sem fita. O
  // editor revisa a cada edição: assim o caso comum não gera as peças de novo.
  const chapasSemFita = new Set(catalogo.filter((it) => item(it.ref) === it && it.tipo === "chapa" && !(typeof it.fita === "number" && it.fita > 0)).map((it) => it.ref));
  const semMapa = idx.pares.length === 0 && idx.exige.size === 0;
  const podeTerFita = (m: Modulo) =>
    [m.mat, m.matF, m.matB, ...Object.values(m.ov || {}).map((o) => o?.mat)].some((r) => typeof r === "string" && chapasSemFita.has(r));

  modulos.forEach((m, i) => {
    if (semMapa && !podeTerFita(m)) return;
    let pecas;
    try { pecas = gerarPecas(m); } catch { return; }
    const u: UsoEfetivo = usoEfetivo(m, pecas);
    const nome = nomeDe(m, i);
    const refs = new Set([...u.campos.map((c) => c.ref), ...u.ajustes, ...u.automaticas]);
    const trocaEm = (campo: CampoTroca, atual: string): TrocaSugerida | null => {
      const subs = substitutosComIndice(atual, m, campo, catalogo, idx, u);
      return subs.length ? { campo, atual, substitutos: subs } : null;
    };
    const porTroca = (t: TrocaSugerida) => `troque ${nomeItem(t.atual)} por ${juntar(t.substitutos.slice(0, 3).map((s) => nomeItem(s.ref)))}`;

    // REV_INCOMPATIVEL — um achado por par (de < para), na ordem das referências.
    const pares = idx.pares.filter((a) => refs.has(a.de) && refs.has(a.para!))
      .sort((a, b) => compararRef(a.de, b.de) || compararRef(a.para!, b.para!));
    for (const par of pares) {
      const doPar = (c: { ref: string }) => c.ref === par.de || c.ref === par.para;
      const ferragens = u.campos.filter((c) => CAMPOS_FERRAGEM.includes(c.campo) && doPar(c) && !ehMaterial(item(c.ref)?.tipo));
      const candidatos = ferragens.length ? ferragens
        : CAMPOS_MATERIAL.flatMap((campo) => u.campos.filter((c) => c.campo === campo && doPar(c)));
      let troca: TrocaSugerida | null = null;
      for (const c of candidatos) { troca = trocaEm(c.campo, c.ref); if (troca) break; }
      doModulo(i, "REV_INCOMPATIVEL", "ferragens", "alta",
        `No módulo ${nome}, ${nomeItem(par.de)} e ${nomeItem(par.para!)} estão marcados como incompatíveis no mapa de compatibilidade${par.nota ? `: ${par.nota}` : "."}`,
        troca ? `Para resolver, ${porTroca(troca)}.` : "Troque um dos dois itens por outro que combine com o restante do módulo.",
        { refs: [par.de, par.para!], troca });
    }

    // REV_REQUISITO_FERRAGEM — dobradiça × espessura das portas; corrediça × comprimento que o gerador usa.
    const hinge = u.campos.find((c) => c.campo === "hinge");
    const reqH = hinge && idx.exige.get(hinge.ref);
    if (hinge && reqH?.tipo === "espessura_porta" && !cumpreExigencia(reqH, m, u)) {
      const faixa = reqH.min === reqH.max ? `${reqH.min} mm` : `${reqH.min} a ${reqH.max} mm`;
      const troca = trocaEm("hinge", hinge.ref);
      doModulo(i, "REV_REQUISITO_FERRAGEM", "ferragens", "alta",
        `A dobradiça ${nomeItem(hinge.ref)} do módulo ${nome} aceita porta de ${faixa}, mas as portas têm ${mm(m.t)}.`,
        `${troca ? `Para resolver, ${porTroca(troca)}, ou` : "Use outra dobradiça ou"} ajuste a espessura do módulo para ${faixa}.`,
        { refs: [hinge.ref], troca });
    }
    const slide = u.campos.find((c) => c.campo === "slide");
    const reqS = slide && idx.exige.get(slide.ref);
    if (slide && reqS?.tipo === "comprimentos_corredica" && !cumpreExigencia(reqS, m, u)) {
      const troca = trocaEm("slide", slide.ref);
      doModulo(i, "REV_REQUISITO_FERRAGEM", "ferragens", "alta",
        `A corrediça ${nomeItem(slide.ref)} do módulo ${nome} existe em ${juntar(reqS.valores.map(String))} mm, mas a profundidade do módulo pede ${mm(comprimentoCorredica(m))}.`,
        `${troca ? `Para resolver, ${porTroca(troca)}, ou` : "Use outra corrediça ou"} ajuste a profundidade do módulo para um comprimento disponível.`,
        { refs: [slide.ref], troca });
    }

    // REV_SEM_FITA — chapa usada em peça com fita, sem preço de fita no catálogo (um achado por chapa).
    const semFita = [...new Set(pecas.filter((p) => p.edges.some((e) => e > 0)).map((p) => p.mat))].filter((ref) => {
      const it = item(ref);
      return !!it && it.tipo === "chapa" && !(typeof it.fita === "number" && it.fita > 0);
    });
    for (const ref of semFita) {
      doModulo(i, "REV_SEM_FITA", "custo", "media",
        `A chapa ${nomeItem(ref)} do módulo ${nome} vai em peças com fita de borda, mas não tem preço de fita no catálogo: o orçamento sai sem a fita.`,
        "Cadastre o preço da fita (R$/m) dessa chapa no catálogo ou escolha outra chapa.",
        { refs: [ref] });
    }
  });
}
