// Saga do autocadastro (SPEC-007 R19, T-SPEC-007-07/08; ADR-0020 §3).
//   0. procura usuário com o e-mail em QUALQUER organização da instância → se existe, não cria nada (R20)
//   1. cria a organização                  ┐
//   2. cria o usuário humano sem senha     │ falhou → remove a organização (o Zitadel apaga junto usuários,
//   3. concede o projeto Esquadro (4 papéis)│          concessões e autorizações dela) e responde 503
//   4. autoriza o usuário como `dono`      ┘
//   5. cria o convite (o Zitadel envia o e-mail) → falhou: NÃO desfaz; registra erro e responde como sucesso.
//      O convite pode ser reenviado: um novo cadastro com o mesmo e-mail reemite o convite de quem ainda não
//      definiu a senha (passo 0), e o dono reenvia pela tela de equipe (F3.4d).
//
// Nada de dado pessoal no log: só nomes de passo, códigos de erro e ids do Zitadel.
import { createHash, randomInt } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { ErroZitadel, type ClienteZitadel } from "../adapters/out/zitadel";
import type { TravaPorChave } from "./trava";

export const PAPEIS = ["dono", "projetista", "producao", "leitura"] as const;

/** Chaves de metadado do usuário com o aceite dos termos (R18). */
export const METADADOS_ACEITE = {
  versao: "esquadro.aceite.versao",
  instante: "esquadro.aceite.instante",
  ip: "esquadro.aceite.ip",
} as const;

export interface PedidoCadastro {
  empresa: string;
  nome: string;
  /** Já aparado e em minúsculas. */
  email: string;
  ip: string;
  versaoTermos: string;
}

export type Desfecho = "criado" | "existente" | "convite-falhou";

/** Nada ficou criado (ou a compensação falhou e já foi registrada no log): o cliente recebe 503 e pode tentar de novo. */
export class CadastroIndisponivel extends Error {
  constructor(readonly passo: string) { super(`cadastro indisponível no passo ${passo}`); this.name = "CadastroIndisponivel"; }
}

export interface DependenciasCadastro {
  zitadel: ClienteZitadel;
  projetoId: string;
  orgDonaId: string;
  trava: TravaPorChave;
  agora?: () => Date;
  /** Pausa entre tentativas de compensação (injetável nos testes). */
  dormir?: (ms: number) => Promise<void>;
}

const ALFABETO = "abcdefghjkmnpqrstuvwxyz23456789";
/** Sufixo do nome da organização: no Zitadel o nome é único na instância, e duas marcenarias podem ter o mesmo nome. */
export function sufixoOrganizacao(): string {
  let s = "";
  for (let i = 0; i < 6; i++) s += ALFABETO[randomInt(ALFABETO.length)];
  return s;
}

const resumo = (email: string) => createHash("sha256").update(email).digest("base64url");

export function criarSagaCadastro({ zitadel, projetoId, orgDonaId, trava, agora = () => new Date(), dormir = (ms) => new Promise((r) => setTimeout(r, ms)) }: DependenciasCadastro) {
  async function compensar(organizationId: string, log: FastifyBaseLogger): Promise<boolean> {
    if (organizationId === orgDonaId) {   // jamais: seria apagar a empresa dona do projeto Esquadro
      log.fatal({ organizationId }, "cadastro.compensacao recusada: organização é a dona do projeto");
      return false;
    }
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      try {
        await zitadel.removerOrganizacao(organizationId);
        log.warn({ organizationId, tentativa }, "cadastro.compensacao: organização removida");
        return true;
      } catch (e) {
        if (e instanceof ErroZitadel && e.codigo === "not_found") return true;
        if (tentativa < 3) await dormir(200 * tentativa);
        else log.error({ organizationId, passo: "compensacao", erro: resumoErro(e) }, "COMPENSACAO_FALHOU: organização ficou no IdP; remover à mão");
      }
    }
    return false;
  }

  async function executar(p: PedidoCadastro, log: FastifyBaseLogger): Promise<Desfecho> {
    // 0. E-mail já usado? (qualquer organização; ListUsers filtra pelo que a credencial pode ler: IAM_ORG_MANAGER lê todas)
    let existentes;
    try { existentes = await zitadel.buscarPorEmail(p.email); }
    catch (e) { log.error({ passo: "buscar", erro: resumoErro(e) }, "cadastro.falha"); throw new CadastroIndisponivel("buscar"); }
    if (existentes.length > 0) {
      await reenviarConvite(existentes[0]!.userId, log);
      return "existente";
    }

    // 1. Organização
    let organizationId: string;
    try { organizationId = await zitadel.criarOrganizacao(`${p.empresa} · ${sufixoOrganizacao()}`); }
    catch (e) { log.error({ passo: "organizacao", erro: resumoErro(e) }, "cadastro.falha"); throw new CadastroIndisponivel("organizacao"); }

    // 2–4. Usuário, concessão do projeto e papel dono — qualquer falha desfaz a organização.
    let passo = "usuario";
    let userId: string;
    try {
      userId = await zitadel.criarUsuario({
        organizationId, email: p.email, nomeCompleto: p.nome,
        metadata: { [METADADOS_ACEITE.versao]: p.versaoTermos, [METADADOS_ACEITE.instante]: agora().toISOString(), [METADADOS_ACEITE.ip]: p.ip },
      });
      passo = "concessao";
      await zitadel.concederProjeto(projetoId, organizationId, [...PAPEIS]);
      passo = "autorizacao";
      await zitadel.autorizar(userId, projetoId, organizationId, ["dono"]);
    } catch (e) {
      // Nome de usuário já tomado entre a busca e a criação (projeção do Zitadel atrasada ou outra réplica): é o caso R20.
      const corrida = passo === "usuario" && e instanceof ErroZitadel && e.codigo === "already_exists";
      if (!corrida) log.error({ passo, organizationId, erro: resumoErro(e) }, "cadastro.falha");
      const desfeito = await compensar(organizationId, log);
      if (corrida && desfeito) return "existente";
      throw new CadastroIndisponivel(passo);
    }

    // 5. Convite (envio pelo Zitadel)
    try {
      await zitadel.convidar(userId);
    } catch (e) {
      log.error({ passo: "convite", organizationId, userId, erro: resumoErro(e) }, "cadastro.convite_falhou: empresa criada sem convite enviado");
      return "convite-falhou";
    }
    log.info({ organizationId, userId }, "cadastro.concluido");
    return "criado";
  }

  async function reenviarConvite(userId: string, log: FastifyBaseLogger) {
    try {
      await zitadel.convidar(userId);
      log.info({ userId }, "cadastro.existente: convite reemitido (usuário ainda sem senha)");
    } catch (e) {
      // failed_precondition = usuário já inicializado (tem senha ou outro método): o caso normal de e-mail de cliente.
      if (e instanceof ErroZitadel && e.codigo === "failed_precondition") log.info({ userId }, "cadastro.existente");
      else log.warn({ userId, erro: resumoErro(e) }, "cadastro.existente: reemissão do convite falhou");
    }
  }

  return {
    /** Dois pedidos simultâneos com o mesmo e-mail compartilham uma única execução (e o mesmo desfecho). */
    cadastrar(p: PedidoCadastro, log: FastifyBaseLogger): Promise<Desfecho> {
      return trava.juntar(`cadastro:${resumo(p.email)}`, () => executar(p, log));
    },
  };
}

export type SagaCadastro = ReturnType<typeof criarSagaCadastro>;

function resumoErro(e: unknown) {
  if (e instanceof ErroZitadel) return { operacao: e.operacao, status: e.status, codigo: e.codigo };
  return { tipo: e instanceof Error ? e.name : typeof e };   // nunca a mensagem: pode ecoar dados da requisição
}
