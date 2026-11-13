// Porta de persistência de projetos (hexagonal). O adaptador Postgres implementa; testes podem usar outro.
import type { Violacao } from "@esquadro/core";
import type { Comando, ProjetoEditor } from "@esquadro/editor-estado";

export interface RegistroProjeto { id: string; rev: number; projeto: ProjetoEditor; criadoEm: string; atualizadoEm: string }
export interface ResumoProjeto { id: string; nome: string; rev: number; qtdModulos: number; atualizadoEm: string }
export interface RevisaoProjeto { rev: number; autor: string; criadoEm: string }
export interface OperacaoRecebida { seq: number; comando: Comando }
export interface ResultadoOperacoes { rev: number; aplicadas: number; ignoradas: number; rejeitadas: { seq: number; violacoes: Violacao[] }[] }

/** `limite`: o plano não permite mais projetos ativos (R9c); `emUso` = ativos na hora da recusa. */
export type ResultadoCriacao = { ok: true; registro: RegistroProjeto } | { ok: false; motivo: "ja-existe" } | { ok: false; motivo: "limite"; emUso: number };
export type ResultadoArquivo = { ok: true } | { ok: false; motivo: "nao-encontrado" } | { ok: false; motivo: "limite"; emUso: number };
export type ResultadoSalvar = { ok: true; registro: RegistroProjeto } | { ok: false; motivo: "nao-encontrado" | "conflito"; revAtual?: number };

export interface RepositorioProjetos {
  listar(tenant: string, limite: number, arquivados?: boolean): Promise<ResumoProjeto[]>;
  obter(tenant: string, id: string): Promise<RegistroProjeto | null>;
  /** `limiteAtivos`: máximo de projetos ativos do plano efetivo (null/ausente = sem limite). Contagem e inserção serializadas por empresa. */
  criar(tenant: string, projeto: ProjetoEditor, autor: string, limiteAtivos?: number | null): Promise<ResultadoCriacao>;
  /** Arquivar libera a vaga; desarquivar respeita `limiteAtivos`. Idempotente. */
  arquivar(tenant: string, id: string, arquivado: boolean, limiteAtivos?: number | null): Promise<ResultadoArquivo>;
  contarAtivos(tenant: string): Promise<number>;
  salvar(tenant: string, id: string, projeto: ProjetoEditor, revEsperada: number, autor: string): Promise<ResultadoSalvar>;
  revisoes(tenant: string, id: string, limite: number): Promise<RevisaoProjeto[] | null>;
  aplicarOperacoes(tenant: string, id: string, dispositivoId: string, ops: readonly OperacaoRecebida[], autor: string): Promise<ResultadoOperacoes | null>;
  verificar(): Promise<void>;
}
