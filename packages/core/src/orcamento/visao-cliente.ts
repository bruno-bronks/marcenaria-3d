// O que o CLIENTE FINAL vê pelo link público (ADR-0018). Lista de permitidos, não de proibidos: um campo novo na foto
// nunca vaza por acidente. Fica de fora: custo, margem, impostos, mão de obra, preços de chapas e ferragens,
// telefone e endereço do cliente.
import type { Ambiente, Modulo } from "../tipos";
import type { SnapshotOrcamento } from "./congelar";

export interface VisaoCliente {
  projeto: string;
  cliente: string;
  versao: number;
  status: string;
  emitidoEmMs: number;
  validoAteMs: number;
  modulos: { id: string; nome: string; tipo: string; w: number; h: number; d: number; valor: number }[];
  /** centavos */
  total: number; vista: number; parcela: number; parcelas: number;
  descontoVista: number; prazoDias: number; garantiaMeses: number;
  /** Só o necessário para desenhar o 3D em modo leitura. */
  cena: { ambiente: Ambiente; modulos: Modulo[]; materiais: Record<string, { cor: string; tex: string }> };
}

export function visaoDoCliente(s: SnapshotOrcamento, versao: number, status: string): VisaoCliente {
  const valor = new Map(s.resultado.perMod.map((p) => [p.moduloId, p.valor]));
  const materiais: VisaoCliente["cena"]["materiais"] = {};
  for (const i of s.itens) materiais[i.ref] = { cor: i.cor, tex: i.tex ?? "liso" };
  const r = s.projeto.room;
  return {
    projeto: s.projeto.name,
    cliente: s.projeto.client?.name ?? "",
    versao,
    status,
    emitidoEmMs: s.emitidoEmMs,
    validoAteMs: s.validoAteMs,
    modulos: s.projeto.modules.map((m) => ({ id: m.id, nome: m.nome, tipo: m.type, w: m.w, h: m.h, d: m.d, valor: valor.get(m.id) ?? 0 })),
    total: s.resultado.total,
    vista: s.resultado.vista,
    parcela: s.resultado.parcela,
    parcelas: s.resultado.parcelas,
    descontoVista: s.config.descontoVista,
    prazoDias: s.config.prazo,
    garantiaMeses: s.config.garantia,
    cena: {
      ambiente: { w: r.w, d: r.d, h: r.h, wallR: r.wallR, floor: r.floor },
      modulos: JSON.parse(JSON.stringify(s.projeto.modules)) as Modulo[],   // cópia: dados simples (o core não depende do runtime)
      materiais,
    },
  };
}
