// Orçamento emitido = foto imutável (SPEC-003 R13, RF-034). Puro: o instante da emissão vem de fora.
// A foto guarda o projeto na revisão, SÓ os itens de catálogo usados (em centavos), a configuração e o
// resultado em centavos — e um hash que permite detectar qualquer alteração posterior.
import type { ConfigProjeto, ItemCatalogo } from "../tipos";
import type { ProjetoNormalizado } from "../modulo/fabrica";
import { consolidar } from "../projeto/consolidar";
import { precoChapa } from "../catalogo/precos";
import { itemDeCentavos, itemParaCentavos, type ItemCatalogoCentavos } from "../catalogo/importar";
import { paraCentavos } from "./preco";
import { hashCanonico } from "../util/hash";

export const FORMATO_ORCAMENTO = 1 as const;

export interface LinhaChapaOrcamento { ref: string; nome: string; t: number; qtd: number; unitario: number; total: number; fitaM: number; fitaTotal: number }
export interface LinhaFerragemOrcamento { ref: string; nome: string; qtd: number; unitario: number; total: number }

export interface SnapshotOrcamento {
  formato: typeof FORMATO_ORCAMENTO;
  projetoId: string;
  projetoRev: number;
  /** Instante da emissão em ms desde a época (UTC). O core não lê relógio: quem emite informa. */
  emitidoEmMs: number;
  /** Emissão + `config.validade` dias corridos (SPEC-003 R14), em ms. */
  validoAteMs: number;
  projeto: ProjetoNormalizado;
  config: ConfigProjeto;
  /** Só os itens referenciados pelo projeto, em centavos (como no contrato). */
  itens: ItemCatalogoCentavos[];
  /** Valores em centavos inteiros (SPEC-003 R11–R12). */
  resultado: {
    custo: number; total: number; vista: number; parcela: number; parcelas: number;
    perMod: { moduloId: string; valor: number }[];
    chapas: LinhaChapaOrcamento[];
    ferragens: LinhaFerragemOrcamento[];
  };
}

export type ResultadoCongelamento =
  | { ok: true; snapshot: SnapshotOrcamento; hash: string }
  | { ok: false; erro: "ORC_ITEM_SEM_PRECO"; refs: string[] }
  | { ok: false; erro: "ORC_PLANO_COM_SOBRA"; pecas: string[] };

const DIA_MS = 86_400_000;

export function congelarOrcamento(projeto: ProjetoNormalizado, rev: number, catalogo: readonly ItemCatalogo[], emitidoEmMs: number): ResultadoCongelamento {
  const r = consolidar(projeto, { catalogo });

  // SPEC-003 R5: item inexistente bloqueia; chapa sem preço também. Ferragem com preço 0 cadastrado (ex.: cava) é válida.
  const semPreco = new Set<string>();
  for (const l of r.lines) if (!l.item || precoChapa(l.item, l.t) <= 0) semPreco.add(l.ref);
  for (const h of r.hwLines) if (!h.item) semPreco.add(h.ref);
  if (semPreco.size) return { ok: false, erro: "ORC_ITEM_SEM_PRECO", refs: [...semPreco].sort() };
  // Peça maior que a chapa não pode ser produzida: não se vende o que não se fabrica (o editor já avisa — SPEC-002 R8).
  if (r.temSobra) return { ok: false, erro: "ORC_PLANO_COM_SOBRA", pecas: r.cut.flatMap((g) => g.resultado.over.map((o) => o.part.code)) };

  const usados = new Map<string, ItemCatalogo>();
  for (const l of r.lines) usados.set(l.ref, l.item!);
  for (const h of r.hwLines) usados.set(h.ref, h.item!);

  const parcelas = Math.max(1, Math.round(r.config.parcelas));
  const snapshot: SnapshotOrcamento = {
    formato: FORMATO_ORCAMENTO,
    projetoId: projeto.id,
    projetoRev: rev,
    emitidoEmMs,
    validoAteMs: emitidoEmMs + Math.max(0, r.config.validade) * DIA_MS,
    projeto,
    config: r.config,
    itens: [...usados.values()].sort((a, b) => a.ref.localeCompare(b.ref)).map(itemParaCentavos),
    resultado: {
      custo: r.centavos.custo,
      total: r.centavos.total,
      vista: r.centavos.vista,
      parcelas,
      parcela: Math.round(r.centavos.total / parcelas),
      perMod: r.centavos.perMod,
      chapas: r.lines.map((l) => ({
        ref: l.ref, nome: l.item!.nome, t: l.t, qtd: l.qty, unitario: paraCentavos(l.unit), total: paraCentavos(l.cost),
        fitaM: Math.round(l.fitaM * 100) / 100, fitaTotal: paraCentavos(l.fitaCost),
      })),
      ferragens: r.hwLines.map((h) => ({ ref: h.ref, nome: h.item!.nome, qtd: h.q, unitario: paraCentavos(h.unit), total: paraCentavos(h.cost) })),
    },
  };
  return { ok: true, snapshot, hash: hashOrcamento(snapshot) };
}

export const hashOrcamento = (s: SnapshotOrcamento) => hashCanonico(s);

/**
 * Confere uma foto: o hash bate E recalcular o projeto com os itens guardados reproduz os mesmos centavos.
 * Detecta adulteração no banco e qualquer mudança de comportamento do core que alteraria orçamentos já emitidos.
 */
export function verificarOrcamento(s: SnapshotOrcamento, hash: string): { ok: true } | { ok: false; motivo: "hash" | "recalculo" } {
  if (hashOrcamento(s) !== hash) return { ok: false, motivo: "hash" };
  const r = consolidar(s.projeto, { catalogo: s.itens.map(itemDeCentavos) });
  const igual = r.centavos.total === s.resultado.total && r.centavos.vista === s.resultado.vista && r.centavos.custo === s.resultado.custo
    && r.centavos.perMod.every((p, i) => p.valor === s.resultado.perMod[i]?.valor);
  return igual ? { ok: true } : { ok: false, motivo: "recalculo" };
}
