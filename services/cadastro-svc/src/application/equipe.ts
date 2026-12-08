// Equipe da empresa (SPEC-007 R23–R23d, Z23–Z25; ADR-0020 §6 e detalhes da F3.4d).
//
// - A organização vem SEMPRE do token (ator.organizacao), nunca da requisição (Z25).
// - Membro = usuário humano da organização com autorização no projeto Esquadro (R23a). O resto da organização
//   (administradores do Zitadel, usuários de máquina) é invisível e intocável por aqui.
// - Mudanças rodam serializadas por organização; dentro da vez, o estado é relido, Z23 é verificado sobre o estado
//   DEPOIS da operação e, depois da escrita, o serviço espera a projeção do Zitadel refletir a mudança antes de
//   liberar a vez (as consultas do Zitadel têm consistência eventual).
//
// Nada de dado pessoal no log: só ids do Zitadel, nomes de passo e códigos de erro.
import type { FastifyBaseLogger } from "fastify";
import { ErroZitadel, type Autorizacao, type ClienteZitadel, type UsuarioDaOrganizacao } from "../adapters/out/zitadel";
import { PAPEIS } from "./cadastro";
import type { Limitador } from "./limites";
import type { TravaPorChave } from "./trava";
import type { LerLimiteUsuarios } from "../adapters/out/projeto-svc";

export type Papel = (typeof PAPEIS)[number];
export type Situacao = "ativo" | "pendente" | "inativo";

export interface Membro { id: string; nome: string; email: string; papeis: Papel[]; situacao: Situacao; voce: boolean }

/** Quem faz a operação: já autenticado e com papel dono (conferido na rota). */
export interface Ator { organizacao: string; sujeito: string; /** Cabeçalho Authorization do dono: repassado ao projeto-svc para ler o plano (ADR-0021 §5). */ autorizacao?: string }

export interface NovoMembro { nome: string; email: string; papeis: Papel[] }

/** Recusa de regra de negócio, já com o status HTTP e o código do contrato. */
export class ErroEquipe extends Error {
  constructor(readonly status: number, readonly codigo: string, readonly titulo: string, readonly detalhe?: string, readonly retryAfterS?: number) {
    super(codigo);
    this.name = "ErroEquipe";
  }
}

/** Nomes dos planos (SPEC-007 R9 v1.5) para as mensagens; id desconhecido aparece como veio. */
const NOME_PLANO: Record<string, string> = { bronze: "Bronze", prata: "Prata", ouro: "Ouro" };

/** 402 PLANO_LIMITE_USUARIOS (contrato 1.27.0, LimiteDoPlano). */
export class ErroLimitePlano extends ErroEquipe {
  constructor(readonly plano: string, readonly limite: number, readonly emUso: number) {
    super(402, "PLANO_LIMITE_USUARIOS", "O plano atual não permite mais pessoas na equipe",
      `O plano ${NOME_PLANO[plano] ?? plano} permite ${limite} ${limite === 1 ? "pessoa" : "pessoas"}. Remova alguém ou mude de plano.`);
  }
}

/** 402 PLANO_EXPIRADO (contrato 1.27.0, PlanoExpirado): teste ou carência vencidos; sem plano, a equipe não cresce. */
export class ErroPlanoExpirado extends ErroEquipe {
  readonly situacao = "expirada";
  constructor(jaPagou: boolean) {
    super(402, "PLANO_EXPIRADO", "Sem plano ativo",
      `${jaPagou ? "O plano venceu e a carência de 7 dias acabou." : "Seu teste acabou."} Assine um plano para continuar convidando pessoas.`);
  }
}

const INDISPONIVEL = () => new ErroEquipe(503, "SERVICO_INDISPONIVEL", "Não foi possível concluir agora. Tente de novo em alguns minutos.");
const NAO_ENCONTRADO = () => new ErroEquipe(404, "EQUIPE_MEMBRO_NAO_ENCONTRADO", "Membro não encontrado");
const ULTIMO_DONO = () => new ErroEquipe(409, "EQUIPE_ULTIMO_DONO", "A empresa precisa de pelo menos um dono ativo",
  "Antes, dê o papel de dono a outra pessoa que já tenha entrado no Esquadro.");

/** Metadados gravados no usuário convidado (auditoria, sem dado pessoal além do id de quem convidou). */
export const METADADOS_CONVITE = { por: "esquadro.convite.por", instante: "esquadro.convite.instante" } as const;

interface Interno { membro: Membro; autorizacao: Autorizacao; usuario: UsuarioDaOrganizacao }

export interface DependenciasEquipe {
  zitadel: ClienteZitadel;
  projetoId: string;
  /** Organização dona do projeto Esquadro: aqui a remoção só tira a autorização, nunca apaga o usuário. */
  orgDonaId: string;
  trava: TravaPorChave;
  /** Convites (novos e reenviados) por organização e no total. */
  limites: Limitador;
  /** Limite de usuários do plano efetivo (R9c). Ausente = sem limite (desenvolvimento e testes antigos). */
  limiteUsuarios?: LerLimiteUsuarios | null;
  agora?: () => Date;
  dormir?: (ms: number) => Promise<void>;
  /** Espera pela projeção do Zitadel depois de cada escrita. */
  esperaMaxMs?: number;
  passoMs?: number;
}

const ordenarPapeis = (ps: readonly string[]): Papel[] => PAPEIS.filter((p) => ps.includes(p));
const mesmaLista = (a: readonly string[], b: readonly string[]) => ordenarPapeis(a).join() === ordenarPapeis(b).join();

function situacao(u: UsuarioDaOrganizacao, a: Autorizacao): Situacao {
  if (u.estado === "LOCKED" || u.estado === "INACTIVE" || !a.ativa) return "inativo";
  return u.estado === "INITIAL" || !u.aceitou ? "pendente" : "ativo";
}

/** Membro = usuário humano da organização com autorização no projeto (R23a); o resto da organização fica de fora. */
function membrosDaOrganizacao(usuarios: UsuarioDaOrganizacao[], autorizacoes: Autorizacao[]) {
  const porId = new Map(usuarios.filter((u) => u.humano).map((u) => [u.userId, u]));
  return autorizacoes.flatMap((a) => {
    const u = porId.get(a.userId);
    // Sem usuário: autorização de usuário de outra organização ou de máquina.
    return u ? [{ usuario: u, autorizacao: a, papeis: ordenarPapeis(a.papeis), situacao: situacao(u, a) }] : [];
  });
}

/** E-mails dos donos ativos (R11b), sem repetir. */
export function emailsDosDonosAtivos(usuarios: UsuarioDaOrganizacao[], autorizacoes: Autorizacao[]): string[] {
  const emails = membrosDaOrganizacao(usuarios, autorizacoes)
    .filter((m) => m.usuario.estado === "ACTIVE" && m.situacao === "ativo" && m.papeis.includes("dono"))
    .map((m) => m.usuario.email.trim().toLowerCase()).filter((e) => e !== "");
  return [...new Set(emails)];
}

const donoAtivo = (m: Membro) => m.situacao === "ativo" && m.papeis.includes("dono");

export function criarEquipe({ zitadel, projetoId, orgDonaId, trava, limites, limiteUsuarios = null, agora = () => new Date(),
  dormir = (ms) => new Promise((r) => setTimeout(r, ms)), esperaMaxMs = 3_000, passoMs = 150 }: DependenciasEquipe) {

  async function ler(ator: Ator, log: FastifyBaseLogger): Promise<Interno[]> {
    let usuarios: UsuarioDaOrganizacao[], autorizacoes: Autorizacao[];
    try {
      [usuarios, autorizacoes] = await Promise.all([
        zitadel.usuariosDaOrganizacao(ator.organizacao),
        zitadel.autorizacoesDaOrganizacao(projetoId, ator.organizacao),
      ]);
    } catch (e) { log.error({ passo: "ler", erro: resumoErro(e) }, "equipe.falha"); throw INDISPONIVEL(); }
    const lista: Interno[] = membrosDaOrganizacao(usuarios, autorizacoes).map(({ usuario: u, autorizacao, papeis, situacao }) => ({
      usuario: u, autorizacao, membro: { id: u.userId, nome: u.nome, email: u.email, papeis, situacao, voce: u.userId === ator.sujeito },
    }));
    return lista.sort((x, y) => x.membro.nome.localeCompare(y.membro.nome, "pt-BR") || x.membro.id.localeCompare(y.membro.id));
  }

  /** Espera até a leitura refletir a escrita (ou o prazo estourar: a vez é liberada e fica um aviso no log). */
  async function aguardar(ator: Ator, log: FastifyBaseLogger, refletiu: (lista: Interno[]) => boolean, passo: string) {
    const limite = agora().getTime() + esperaMaxMs;
    for (;;) {
      try { if (refletiu(await ler(ator, log))) return; } catch { /* leitura falhou: tenta de novo até o prazo */ }
      if (agora().getTime() >= limite) { log.warn({ passo }, "equipe.projecao_atrasada"); return; }
      await dormir(passoMs);
    }
  }

  const alvoDe = (lista: Interno[], id: string) => {
    const alvo = lista.find((i) => i.membro.id === id);
    if (!alvo) throw NAO_ENCONTRADO();
    return alvo;
  };

  /** Z23: recusa se a operação tira o último dono ativo. `continuaDono` = o alvo segue dono ativo depois dela. */
  function preservarZ23(lista: Interno[], alvo: Interno, continuaDono: boolean) {
    if (!donoAtivo(alvo.membro) || continuaDono) return;
    if (!lista.some((i) => i !== alvo && donoAtivo(i.membro))) throw ULTIMO_DONO();
  }

  function consumirConvite(ator: Ator) {
    const v = limites.consumir(ator.organizacao);
    if (!v.ok) throw new ErroEquipe(429, "EQUIPE_LIMITE_CONVITES", "Muitos convites em pouco tempo",
      "O limite é de 20 convites por empresa a cada 24 horas. Tente de novo mais tarde.", v.retryAfterS);
  }

  async function enviarConvite(userId: string, log: FastifyBaseLogger): Promise<boolean> {
    try { await zitadel.convidar(userId); return true; }
    catch (e) { log.error({ passo: "convite", userId, erro: resumoErro(e) }, "equipe.convite_falhou"); return false; }
  }

  const serial = <T>(ator: Ator, fn: () => Promise<T>) => trava.serializar(`equipe:${ator.organizacao}`, fn);

  return {
    async listar(ator: Ator, log: FastifyBaseLogger): Promise<Membro[]> {
      return (await ler(ator, log)).map((i) => i.membro);
    },

    convidar(ator: Ator, novo: NovoMembro, log: FastifyBaseLogger): Promise<{ membro: Membro; convite: "enviado" | "falhou" }> {
      return serial(ator, async () => {
        let existentes;
        try { existentes = await zitadel.buscarPorEmail(novo.email); }
        catch (e) { log.error({ passo: "buscar", erro: resumoErro(e) }, "equipe.falha"); throw INDISPONIVEL(); }
        const emUso = () => new ErroEquipe(409, "EQUIPE_EMAIL_EM_USO", "Este e-mail já tem conta no Esquadro",
          "Cada pessoa participa de uma empresa só. Use outro e-mail ou peça para a pessoa sair da outra empresa.");
        if (existentes.length > 0) throw emUso();
        // R9c: membros ativos e pendentes contra o limite do plano efetivo (lido no projeto-svc com o token do dono).
        if (limiteUsuarios) {
          let plano;
          try { plano = await limiteUsuarios(ator.autorizacao ?? ""); }
          catch (e) { log.error({ passo: "limite-usuarios", erro: e instanceof Error ? e.message : typeof e }, "equipe.falha"); throw INDISPONIVEL(); }
          if (plano.plano === null) throw new ErroPlanoExpirado(plano.jaPagou);
          if (plano.limite !== null) {
            const emUsoAgora = (await ler(ator, log)).filter((i) => i.membro.situacao !== "inativo").length;
            if (emUsoAgora >= plano.limite) throw new ErroLimitePlano(plano.plano, plano.limite, emUsoAgora);
          }
        }
        consumirConvite(ator);

        let userId: string;
        try {
          userId = await zitadel.criarUsuario({
            organizationId: ator.organizacao, email: novo.email, nomeCompleto: novo.nome,
            metadata: { [METADADOS_CONVITE.por]: ator.sujeito, [METADADOS_CONVITE.instante]: agora().toISOString() },
          });
        } catch (e) {
          if (e instanceof ErroZitadel && e.codigo === "already_exists") throw emUso();
          log.error({ passo: "usuario", erro: resumoErro(e) }, "equipe.falha");
          throw INDISPONIVEL();
        }
        const papeis = ordenarPapeis(novo.papeis);
        try { await zitadel.autorizar(userId, projetoId, ator.organizacao, papeis); }
        catch (e) {
          log.error({ passo: "autorizacao", userId, erro: resumoErro(e) }, "equipe.falha");
          try { await zitadel.removerUsuario(userId); }
          catch (e2) { log.error({ passo: "compensacao", userId, erro: resumoErro(e2) }, "COMPENSACAO_FALHOU: usuário sem autorização ficou no IdP; remover à mão"); }
          throw INDISPONIVEL();
        }
        const convite = (await enviarConvite(userId, log)) ? "enviado" : "falhou";
        await aguardar(ator, log, (l) => l.some((i) => i.membro.id === userId), "convidar");
        log.info({ userId, convite }, "equipe.convidado");
        return {
          membro: { id: userId, nome: novo.nome, email: novo.email, papeis, situacao: "pendente" as const, voce: false },
          convite,
        };
      });
    },

    reenviar(ator: Ator, id: string, log: FastifyBaseLogger): Promise<void> {
      return serial(ator, async () => {
        const alvo = alvoDe(await ler(ator, log), id);
        if (alvo.membro.situacao !== "pendente") {
          throw new ErroEquipe(409, "EQUIPE_JA_ATIVO", "Este membro não tem convite pendente",
            "O convite só pode ser reenviado para quem ainda não definiu a senha.");
        }
        consumirConvite(ator);
        if (!(await enviarConvite(id, log))) throw INDISPONIVEL();
        log.info({ userId: id }, "equipe.convite_reenviado");
      });
    },

    alterarPapeis(ator: Ator, id: string, papeis: Papel[], log: FastifyBaseLogger): Promise<Membro> {
      return serial(ator, async () => {
        const lista = await ler(ator, log);
        const alvo = alvoDe(lista, id);
        const novos = ordenarPapeis(papeis);
        if (mesmaLista(alvo.membro.papeis, novos)) return alvo.membro;
        preservarZ23(lista, alvo, novos.includes("dono"));
        try { await zitadel.atualizarAutorizacao(alvo.autorizacao.id, novos); }
        catch (e) {
          if (e instanceof ErroZitadel && e.codigo === "not_found") throw NAO_ENCONTRADO();
          log.error({ passo: "atualizar", userId: id, erro: resumoErro(e) }, "equipe.falha");
          throw INDISPONIVEL();
        }
        await aguardar(ator, log, (l) => l.some((i) => i.membro.id === id && mesmaLista(i.membro.papeis, novos)), "alterar");
        log.info({ userId: id, papeis: novos }, "equipe.papeis_alterados");
        return { ...alvo.membro, papeis: novos };
      });
    },

    remover(ator: Ator, id: string, log: FastifyBaseLogger): Promise<void> {
      return serial(ator, async () => {
        const lista = await ler(ator, log);
        const alvo = alvoDe(lista, id);
        preservarZ23(lista, alvo, false);
        const feito = (e: unknown) => e instanceof ErroZitadel && e.codigo === "not_found";
        // 1. Autorização primeiro: corta o acesso mesmo que o passo 2 falhe (nova tentativa é idempotente).
        try { await zitadel.removerAutorizacao(alvo.autorizacao.id); }
        catch (e) { if (!feito(e)) { log.error({ passo: "remover-autorizacao", userId: id, erro: resumoErro(e) }, "equipe.falha"); throw INDISPONIVEL(); } }
        // 2. Usuário: libera o e-mail (R23d). Na organização dona do projeto, nunca.
        if (ator.organizacao !== orgDonaId) {
          try { await zitadel.removerUsuario(id); }
          catch (e) { if (!feito(e)) { log.error({ passo: "remover-usuario", userId: id, erro: resumoErro(e) }, "equipe.falha"); throw INDISPONIVEL(); } }
        }
        await aguardar(ator, log, (l) => !l.some((i) => i.membro.id === id), "remover");
        log.info({ userId: id }, "equipe.removido");
      });
    },
  };
}

export type Equipe = ReturnType<typeof criarEquipe>;

function resumoErro(e: unknown) {
  if (e instanceof ErroZitadel) return { operacao: e.operacao, status: e.status, codigo: e.codigo };
  return { tipo: e instanceof Error ? e.name : typeof e };
}
