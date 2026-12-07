// Remoção da organização de uma conta de teste excluída (F8.2; SPEC-007 R11a, ADR-0031 §6). Chamada SÓ pelo projeto-svc,
// pela rota interna /interno/organizacoes/{id} (segredo compartilhado, NetworkPolicy; o BFF só repassa /v1/*).
// O Zitadel apaga junto os usuários, as concessões e as autorizações da organização — no Esquadro cada pessoa pertence
// a uma empresa só (Z24), então "usuários que só pertencem a ela" são todos os usuários dela.
// Idempotente: organização inexistente (not_found) conta como removida. Nada de dado pessoal no log.
import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { ErroZitadel, type ClienteZitadel } from "../adapters/out/zitadel";

/** A organização dona do projeto Esquadro nunca é removida (a mesma defesa da compensação do cadastro). */
export class OrganizacaoProtegida extends Error { constructor() { super("organização protegida"); this.name = "OrganizacaoProtegida"; } }
/** O Zitadel não respondeu ou recusou: o projeto-svc tenta de novo na próxima volta. */
export class RemocaoIndisponivel extends Error { constructor() { super("remoção indisponível"); this.name = "RemocaoIndisponivel"; } }

export type DesfechoRemocao = "removida" | "inexistente";

export function criarRemocaoDeOrganizacao({ zitadel, orgDonaId }: { zitadel: Pick<ClienteZitadel, "removerOrganizacao">; orgDonaId: string }) {
  return async function remover(organizacao: string, log: FastifyBaseLogger): Promise<DesfechoRemocao> {
    if (organizacao === orgDonaId) {
      log.fatal({ organizacao }, "conta.remocao recusada: organização é a dona do projeto");
      throw new OrganizacaoProtegida();
    }
    try {
      await zitadel.removerOrganizacao(organizacao);
      return "removida";
    } catch (e) {
      if (e instanceof ErroZitadel && e.codigo === "not_found") return "inexistente";
      log.error({ organizacao, erro: e instanceof ErroZitadel ? { operacao: e.operacao, status: e.status, codigo: e.codigo } : { tipo: e instanceof Error ? e.name : typeof e } },
        "conta.remocao_falhou");
      throw new RemocaoIndisponivel();
    }
  };
}

export type RemocaoDeOrganizacao = ReturnType<typeof criarRemocaoDeOrganizacao>;

/**
 * Confere o segredo compartilhado em tempo constante: compara os SHA-256 (mesmo tamanho sempre) com timingSafeEqual,
 * então nem o conteúdo nem o comprimento do recebido mudam o tempo da comparação.
 */
export function segredoConfere(recebido: string | undefined, esperado: string): boolean {
  const a = createHash("sha256").update(recebido ?? "", "utf8").digest();
  const b = createHash("sha256").update(esperado, "utf8").digest();
  return timingSafeEqual(a, b) && recebido !== undefined;
}

/** "Bearer <segredo>" → segredo; qualquer outra forma → undefined. */
export function segredoDoCabecalho(authorization: string | string[] | undefined): string | undefined {
  if (typeof authorization !== "string") return undefined;
  const m = /^Bearer ([\x21-\x7e]{1,512})$/.exec(authorization);
  return m ? m[1] : undefined;
}
