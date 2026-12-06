// Respostas 402 do plano (contrato: LimiteDoPlano e PlanoExpirado; SPEC-007 R9c v1.5). Nada foi alterado quando saem.
import type { FastifyReply } from "fastify";

/** "01/01/2027" no fuso de Brasília. */
export const dataBrasilia = (t: number) => new Date(t).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

const instancia = (reply: FastifyReply) => reply.request.url.split("?")[0];

export interface PlanoResumo { id: string; nome: string }

/** 402 PLANO_LIMITE_PROJETOS (projetos criados no mês, Z48) ou PLANO_LIMITE_USUARIOS. */
export function limiteDoPlano(reply: FastifyReply, codigo: "PLANO_LIMITE_PROJETOS" | "PLANO_LIMITE_USUARIOS", plano: PlanoResumo, limite: number, emUso: number,
  renovaEmMs?: number) {
  const projetos = codigo === "PLANO_LIMITE_PROJETOS";
  const title = projetos ? "O plano atual não permite mais projetos novos neste mês" : "O plano atual não permite mais pessoas na equipe";
  const detail = projetos
    ? `Você já criou ${limite === 1 ? "o projeto" : `os ${limite} projetos`} do mês no plano ${plano.nome}.`
      + `${renovaEmMs !== undefined ? ` A contagem zera em ${dataBrasilia(renovaEmMs)}.` : ""} Arquivar não libera vaga; para criar mais agora, mude de plano.`
    : `O plano ${plano.nome} permite ${limite} ${limite === 1 ? "pessoa" : "pessoas"}. Remova alguém ou mude de plano.`;
  return reply.code(402).type("application/problem+json")
    .send({ type: `https://esquadro.app/erros/${codigo}`, title, status: 402, codigo, detail, limite, emUso, plano: plano.id, instance: instancia(reply) });
}

/** O que a empresa sem plano tentou fazer (para o texto). */
export type AcaoBloqueada = "projetos" | "ia";
const CONTINUAR: Record<AcaoBloqueada, string> = { projetos: "continuar criando projetos", ia: "continuar usando a IA" };

/**
 * 402 PLANO_EXPIRADO (R9b passo 5, R9c): teste vencido ou carência vencida. Ler, editar e exportar continuam.
 * `jaPagou`: a empresa já teve plano pago (o texto fala da carência, não do teste).
 */
export function planoExpirado(reply: FastifyReply, acao: AcaoBloqueada, jaPagou: boolean) {
  const detail = `${jaPagou ? "O plano venceu e a carência de 7 dias acabou." : "Seu teste acabou."} Assine um plano para ${CONTINUAR[acao]}.`;
  return reply.code(402).type("application/problem+json").send({
    type: "https://esquadro.app/erros/PLANO_EXPIRADO", title: "Sem plano ativo", status: 402, codigo: "PLANO_EXPIRADO",
    detail, situacao: "expirada", instance: instancia(reply),
  });
}
