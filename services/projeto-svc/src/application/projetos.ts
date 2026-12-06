// Porta de persistência de projetos (hexagonal). O adaptador Postgres implementa; testes podem usar outro.
import type { Violacao } from "@esquadro/core";
import type { Comando, ProjetoEditor } from "@esquadro/editor-estado";

export interface RegistroProjeto { id: string; rev: number; projeto: ProjetoEditor; criadoEm: string; atualizadoEm: string }
export interface ResumoProjeto { id: string; nome: string; rev: number; qtdModulos: number; atualizadoEm: string }
export interface RevisaoProjeto { rev: number; autor: string; criadoEm: string }
export interface OperacaoRecebida { seq: number; comando: Comando }
export interface ResultadoOperacoes { rev: number; aplicadas: number; ignoradas: number; rejeitadas: { seq: number; violacoes: Violacao[] }[] }

/** `limite`: o plano não permite mais projetos novos neste mês (R9c, Z48); `emUso` = criados no mês na hora da recusa. */
export type ResultadoCriacao = { ok: true; registro: RegistroProjeto } | { ok: false; motivo: "ja-existe" } | { ok: false; motivo: "limite"; emUso: number };
export type ResultadoArquivo = { ok: true } | { ok: false; motivo: "nao-encontrado" };

/**
 * Limite de projetos novos no mês (Z48), já resolvido pelo plano efetivo: `maximo` null = sem limite (mas o instante
 * de criação ainda vem de `agoraMs`); 0 = sem plano (situação expirada). O mês é [desdeMs, ateMs) em Brasília.
 */
export interface LimiteCriacao { maximo: number | null; desdeMs: number; ateMs: number; agoraMs: number }
export type ResultadoSalvar = { ok: true; registro: RegistroProjeto } | { ok: false; motivo: "nao-encontrado" | "conflito"; revAtual?: number };

export interface RepositorioProjetos {
  listar(tenant: string, limite: number, arquivados?: boolean): Promise<ResumoProjeto[]>;
  obter(tenant: string, id: string): Promise<RegistroProjeto | null>;
  /** `limite` ausente/null = sem controle (desenvolvimento). Contagem e inserção na mesma transação, serializadas por empresa. */
  criar(tenant: string, projeto: ProjetoEditor, autor: string, limite?: LimiteCriacao | null): Promise<ResultadoCriacao>;
  /** Arquivar e desarquivar não mexem na vaga do mês (Z48). Idempotente. */
  arquivar(tenant: string, id: string, arquivado: boolean): Promise<ResultadoArquivo>;
  /** Projetos criados em [desdeMs, ateMs), inclusive arquivados (Z48). */
  contarCriadosNoMes(tenant: string, desdeMs: number, ateMs: number): Promise<number>;
  salvar(tenant: string, id: string, projeto: ProjetoEditor, revEsperada: number, autor: string): Promise<ResultadoSalvar>;
  revisoes(tenant: string, id: string, limite: number): Promise<RevisaoProjeto[] | null>;
  aplicarOperacoes(tenant: string, id: string, dispositivoId: string, ops: readonly OperacaoRecebida[], autor: string): Promise<ResultadoOperacoes | null>;
  verificar(): Promise<void>;
}
