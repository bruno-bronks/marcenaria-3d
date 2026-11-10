// Tratadores da outbox por assunto (AsyncAPI esquadro-events). Cada um é idempotente e roda sob o RLS da empresa.
import type { Tratador } from "./consumidor-outbox";
import type { RepositorioProducao } from "./repositorio";

export const ASSUNTO_APROVADO = "esquadro.comercial.orcamento.aprovado.v1";

export function tratadoresOutbox(repo: RepositorioProducao): Record<string, Tratador> {
  return {
    [ASSUNTO_APROVADO]: async (t, dados) => {
      const { orcamentoId, projetoId, projetoRev, versao } = dados as { orcamentoId?: unknown; projetoId?: unknown; projetoRev?: unknown; versao?: unknown };
      if (typeof orcamentoId !== "string" || typeof projetoId !== "string" || !Number.isInteger(projetoRev) || !Number.isInteger(versao))
        throw new Error("mensagem orcamento.aprovado fora do contrato");
      await repo.criarDaAprovacao(t, { orcamentoId, projetoId, projetoRev: projetoRev as number, versao: versao as number });
    },
  };
}
