"""Falhas de uma execução de IA que terminam sem resultado (SPEC-006 R2, R16): viram o evento SSE `erro` e o estorno."""

from __future__ import annotations

from typing import Literal

CodigoFalha = Literal["IA_SAIDA_INVALIDA", "IA_RECUSADA", "IA_INDISPONIVEL", "IA_PROPOSTA_INVALIDA"]


class FalhaGeracao(Exception):
    """Fim sem resultado. `detalhe` é texto para o usuário (pt-BR), sem dados do pedido."""

    def __init__(self, codigo: CodigoFalha, detalhe: str, motivo: str) -> None:
        super().__init__(f"{codigo}: {motivo}")
        self.codigo: CodigoFalha = codigo
        self.detalhe = detalhe
        self.motivo = motivo  # curto, para o log (nunca texto do usuário)
