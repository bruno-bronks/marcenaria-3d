// Medidas estimadas por fotos (F5.7, SPEC-006 R27; ADR-0028; Z44): o estado do ambiente, os textos e quem pode conferir.
// Enquanto `room.medidasEstimadas` é true, o editor mostra a faixa e desabilita a emissão de orçamento e todas as exportações a
// partir do projeto (produção, proposta e WhatsApp; SPEC-005 R1 v1.7).
// A garantia é do servidor (422 PROJETO_MEDIDAS_ESTIMADAS); aqui só se evita oferecer o que seria recusado.
import type { Ambiente } from "@esquadro/core";

export const CODIGO_MEDIDAS_ESTIMADAS = "PROJETO_MEDIDAS_ESTIMADAS";
export const TEXTO_FAIXA = "Medidas estimadas por fotos: confira na obra antes de orçar ou produzir";
export const ROTULO_CONFERIR = "Conferi as medidas na obra";
/** Explicação dos botões desabilitados e do 422 do servidor (orçamento e exportações a partir do projeto). */
export const MENSAGEM_MEDIDAS_ESTIMADAS =
  `As medidas do ambiente foram estimadas por fotos e ainda não foram conferidas. Confira na obra e clique em "${ROTULO_CONFERIR}" antes de emitir orçamento, gerar a proposta ou os arquivos de produção.`;

/** Ausente vale false (projetos antigos não mudam). */
export const temMedidasEstimadas = (room: Pick<Ambiente, "medidasEstimadas"> | null | undefined): boolean => room?.medidasEstimadas === true;

/** Desligar a marca é do dono e dos projetistas (os papéis que editam o projeto). */
export const podeConferirMedidas = (papeis: readonly string[]) => papeis.some((p) => p === "dono" || p === "projetista");
