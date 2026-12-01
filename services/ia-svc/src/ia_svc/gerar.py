"""`POST /v1/ia/gerar` (contrato 1.21.0; SPEC-006 R2–R4, R6, R11, R16; RNF-073): proposta de layout por SSE.

Pré-condições, débito, fluxo SSE, estorno e log: `rota_ia.RotaIaSSE` (o mesmo esqueleto de `/v1/ia/revisar`).
Aqui: o primeiro `progresso` é `interpretando`; o evento final de sucesso é `proposta` (PropostaLayout).
"""

from __future__ import annotations

import uuid
from types import MappingProxyType

from .creditos import ClienteCreditos, TipoConsumo
from .esquemas import PedidoGerar
from .grafos.gerar_layout import Contexto, GrafoGerarLayout
from .modelo import ClienteModelo
from .rota_ia import (
    LIMITE_CORPO,
    TITULOS,
    Autenticar,
    Emitir,
    Final,
    RespostaSSE,
    RotaIaSSE,
    erros_422,
    evento_sse,
)

# Lidos a cada execução (os testes ajustam por monkeypatch neste módulo).
PRAZO_EXECUCAO_S = 85.0
BATIDA_S = 15.0
ROTA = "/v1/ia/gerar"


class RotaGerar(RotaIaSSE[PedidoGerar, Contexto]):
    rota = ROTA
    tipo: TipoConsumo = "geracao"
    grafo_nome = "gerar_layout"
    etapa_inicial = "interpretando"
    log_sem_resultado = MappingProxyType({"ia.modulos": 0})

    def __init__(self, autenticar: Autenticar, creditos: ClienteCreditos, modelo: ClienteModelo, grafo: GrafoGerarLayout) -> None:
        super().__init__(autenticar, creditos, modelo, PedidoGerar, grafo.prompt.rotulo)
        self.grafo = grafo

    def prazo_s(self) -> float:
        return PRAZO_EXECUCAO_S

    def batida_s(self) -> float:
        return BATIDA_S

    def contexto(
        self, execucao_id: uuid.UUID, authorization: str, pedido: PedidoGerar, emitir: Emitir, preparo: object
    ) -> Contexto:
        del preparo
        return Contexto(execucao_id, authorization, pedido.ambiente, pedido.modulosAtuais, emitir)

    async def executar(self, ctx: Contexto, pedido: PedidoGerar) -> Final:
        proposta = await self.grafo.executar(pedido.descricao, ctx)
        return Final("proposta", proposta.model_dump(mode="json"), {"ia.modulos": len(proposta.modulos)})


__all__ = ["LIMITE_CORPO", "ROTA", "TITULOS", "RespostaSSE", "RotaGerar", "erros_422", "evento_sse"]
