// O que o CLIENTE FINAL vê pelo link público (ADR-0018). Lista de permitidos, não de proibidos: um campo novo na foto
// nunca vaza por acidente. Fica de fora: custo, margem, impostos, mão de obra, preços de chapas e ferragens,
// telefone e endereço do cliente. Da empresa (SPEC-007 R26) vão só os dados de apresentação, do perfil ATUAL.
import type { Ambiente, Modulo } from "../tipos";
import type { SnapshotOrcamento } from "./congelar";

/** O que a página pública mostra da empresa (SPEC-007 R26). Apresentação, não condição comercial. */
export interface EmpresaNaProposta {
  nome: string;
  telefone: string | null;
  email: string | null;
  documento: string | null;
  cor: string | null;
  /** Há logo em /v1/publico/propostas/{token}/logo. */
  logo: boolean;
}

export interface VisaoCliente {
  empresa: EmpresaNaProposta;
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

/** Campo a campo: um dado novo no perfil (endereço, razão social, logo em bytes…) não vaza por acidente. */
const empresaPublica = (e: EmpresaNaProposta): EmpresaNaProposta => ({
  nome: e.nome, telefone: e.telefone ?? null, email: e.email ?? null, documento: e.documento ?? null, cor: e.cor ?? null, logo: e.logo === true,
});

export function visaoDoCliente(s: SnapshotOrcamento, versao: number, status: string, empresa: EmpresaNaProposta): VisaoCliente {
  const valor = new Map(s.resultado.perMod.map((p) => [p.moduloId, p.valor]));
  const materiais: VisaoCliente["cena"]["materiais"] = {};
  for (const i of s.itens) materiais[i.ref] = { cor: i.cor, tex: i.tex ?? "liso" };
  const r = s.projeto.room;
  return {
    empresa: empresaPublica(empresa),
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
