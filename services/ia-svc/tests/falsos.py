"""Falsos do modelo e do core para os testes do `gerar_layout` (respostas gravadas; nenhuma chamada real)."""

from __future__ import annotations

import asyncio
import copy
import json
from collections.abc import Sequence
from typing import Any

from anthropic.types.beta import BetaMessage

from ia_svc.esquemas import Ambiente, ModuloIa, RespostaValidacao

AMBIENTE = {"w": 3000, "d": 2000, "h": 2600, "wallR": False, "floor": "madeira"}


def modulo(**kw: Any) -> dict[str, Any]:
    base = {
        "type": "balcao",
        "nome": "Balcão da pia",
        "x": 0,
        "y": 100,
        "z": 0,
        "rot": 0,
        "w": 800,
        "h": 720,
        "d": 560,
        "doors": 2,
        "drawers": 0,
        "drawerPos": "topo",
        "shelves": 1,
        "div": 0,
    }
    return {**base, **kw}


def cozinha() -> list[dict[str, Any]]:
    """T-SPEC-006-01: balcão de 2 m com pia e 3 gavetas, aéreo em cima."""
    return [
        modulo(nome="Balcão da pia", x=0, w=1200, doors=2),
        modulo(type="gaveteiro", nome="Gaveteiro", x=1200, w=800, doors=0, drawers=3, shelves=0),
        modulo(type="tampo", nome="Tampo", x=0, y=820, w=2000, h=36, d=600, doors=0, shelves=0),
        modulo(type="aereo", nome="Aéreo", x=0, y=1500, w=1000, h=700, d=350, doors=2),
        modulo(type="aereo", nome="Aéreo 2", x=1000, y=1500, w=1000, h=700, d=350, doors=2),
    ]


def saida(
    modulos: list[dict[str, Any]] | None = None, *, fora: bool = False, avisos: list[str] | None = None, obs: str = "ok"
) -> dict[str, Any]:
    return {
        "foraDoDominio": fora,
        "modulos": [] if fora else (modulos if modulos is not None else cozinha()),
        "observacoes": obs,
        "avisos": avisos or [],
    }


def resposta(
    dados: dict[str, Any] | str | None = None,
    *,
    stop_reason: str = "end_turn",
    entrada: int = 3000,
    saida_tokens: int = 1500,
    modelo: str = "claude-opus-5-5",
    assinatura: str = "assinatura-gravada",
    **extra: Any,
) -> BetaMessage:
    """Resposta gravada no formato do Opus 5.5: bloco de raciocínio assinado + texto JSON."""
    texto = dados if isinstance(dados, str) else json.dumps(dados if dados is not None else saida(), ensure_ascii=False)
    conteudo: list[dict[str, Any]] = [
        {"type": "thinking", "thinking": "planejando o layout", "signature": assinatura},
        {"type": "text", "text": texto},
    ]
    return BetaMessage.model_validate(
        {
            "id": "msg_gravada",
            "type": "message",
            "role": "assistant",
            "model": modelo,
            "content": conteudo,
            "stop_reason": stop_reason,
            "stop_sequence": None,
            "usage": {"input_tokens": entrada, "output_tokens": saida_tokens, "cache_read_input_tokens": 0},
            **extra,
        }
    )


class ModeloFalso:
    """Imita `AsyncAnthropic().beta.messages` com uma fila de respostas; guarda cópias profundas de cada chamada."""

    def __init__(self, *respostas: BetaMessage | Exception, ordem: list[str] | None = None) -> None:
        self.respostas = list(respostas)
        self.chamadas: list[dict[str, Any]] = []
        self.ordem = ordem if ordem is not None else []
        self.bloquear: asyncio.Event | None = None
        self.cancelado = False
        self.chamado = asyncio.Event()
        self.beta = self
        self.messages = self

    async def create(self, **kwargs: Any) -> BetaMessage:
        self.ordem.append("modelo")
        self.chamado.set()
        self.chamadas.append(copy.deepcopy(kwargs))
        if self.bloquear is not None:
            try:
                await self.bloquear.wait()
            except asyncio.CancelledError:
                self.cancelado = True
                raise
        r = self.respostas.pop(0) if len(self.respostas) > 1 else self.respostas[0]
        if isinstance(r, Exception):
            raise r
        return r


def validacao(
    *, violacoes: list[dict[str, Any]] | None = None, avisos: list[dict[str, Any]] | None = None, modulos: int = 5
) -> RespostaValidacao:
    violacoes = violacoes or []
    return RespostaValidacao.model_validate(
        {
            "valido": not violacoes,
            "violacoes": violacoes,
            "avisosEstruturais": avisos or [],
            "resumo": {"modulos": modulos, "pecas": 42, "chapas": 3, "temSobra": False, "totalCentavos": 1234500},
        }
    )


class ValidadorFalso:
    def __init__(self, *respostas: RespostaValidacao | Exception) -> None:
        self.respostas = list(respostas) or [validacao()]
        self.chamadas: list[tuple[str, Ambiente, list[ModuloIa]]] = []

    async def validar(self, authorization: str, ambiente: Ambiente, modulos: Sequence[ModuloIa]) -> RespostaValidacao:
        self.chamadas.append((authorization, ambiente, list(modulos)))
        r = self.respostas.pop(0) if len(self.respostas) > 1 else self.respostas[0]
        if isinstance(r, Exception):
            raise r
        return r
