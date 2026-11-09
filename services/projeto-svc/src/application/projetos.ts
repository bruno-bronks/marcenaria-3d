// Porta de persistência de projetos (hexagonal). O adaptador Postgres implementa; testes podem usar outro.
import type { Violacao } from "@esquadro/core";
import type { Comando, ProjetoEditor } from "@esquadro/editor-estado";

export interface RegistroProjeto { id: string; rev: number; projeto: ProjetoEditor; criadoEm: string; atualizadoEm: string }
export interface ResumoProjeto { id: string; nome: string; rev: number; qtdModulos: number; atualizadoEm: string }
export interface RevisaoProjeto { rev: number; autor: string; criadoEm: string }
export interface OperacaoRecebida { seq: number; comando: Comando }
export interface ResultadoOperacoes { rev: number; aplicadas: number; ignoradas: number; rejeitadas: { seq: number; violacoes: Violacao[] }[] }

export type ResultadoCriacao = { ok: true; registro: RegistroProjeto } | { ok: false; motivo: "ja-existe" };
export type ResultadoSalvar = { ok: true; registro: RegistroProjeto } | { ok: false; motivo: "nao-encontrado" | "conflito"; revAtual?: number };

export interface RepositorioProjetos {
  listar(tenant: string, limite: number): Promise<ResumoProjeto[]>;
  obter(tenant: string, id: string): Promise<RegistroProjeto | null>;
  criar(tenant: string, projeto: ProjetoEditor, autor: string): Promise<ResultadoCriacao>;
  salvar(tenant: string, id: string, projeto: ProjetoEditor, revEsperada: number, autor: string): Promise<ResultadoSalvar>;
  revisoes(tenant: string, id: string, limite: number): Promise<RevisaoProjeto[] | null>;
  aplicarOperacoes(tenant: string, id: string, dispositivoId: string, ops: readonly OperacaoRecebida[], autor: string): Promise<ResultadoOperacoes | null>;
  verificar(): Promise<void>;
}
