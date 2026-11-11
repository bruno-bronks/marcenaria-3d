import type { Ambiente, Cliente, ConfigProjeto, Modulo, OverridePeca, ProjetoNormalizado, Violacao } from "@esquadro/core";

/** Projeto como o editor o mantém: sempre normalizado (padrões aplicados). */
export type ProjetoEditor = ProjetoNormalizado;

/** Campos de módulo editáveis (id e tipo são imutáveis). */
/** Campos opcionais do módulo que um `modulo.alterar` pode REMOVER enviando `null` (o JSON não carrega `undefined`). */
export const CAMPOS_REMOVIVEIS = ["uso"] as const;
type Removivel = (typeof CAMPOS_REMOVIVEIS)[number];
export type CamposModulo = Partial<Omit<Modulo, "id" | "type" | "ov" | Removivel>> & { [K in Removivel]?: Modulo[K] | null };

/**
 * Comandos do editor (padrão Command, SPEC-001 R18). Serializáveis: viram o op-log que
 * persiste no IndexedDB e, na F2.2, sincroniza com o projeto-svc.
 */
export type Comando =
  | { t: "projeto.renomear"; nome: string }
  | { t: "ambiente.alterar"; campos: Partial<Ambiente> }
  | { t: "cliente.alterar"; campos: Partial<Cliente> }
  | { t: "config.alterar"; campos: Partial<ConfigProjeto> }
  | { t: "modulo.adicionar"; modulo: Modulo; indice?: number }
  | { t: "modulo.remover"; id: string }
  | { t: "modulo.alterar"; id: string; campos: CamposModulo }
  | { t: "peca.override"; moduloId: string; chave: string; override: OverridePeca | null };

export type ResultadoAplicacao =
  | { ok: true; projeto: ProjetoEditor; inverso: Comando }
  | { ok: false; violacoes: Violacao[] };

/** Entrada do op-log: tudo que foi efetivamente aplicado, na ordem (inclusive desfazer/refazer). */
export interface EntradaLog { seq: number; comando: Comando }
