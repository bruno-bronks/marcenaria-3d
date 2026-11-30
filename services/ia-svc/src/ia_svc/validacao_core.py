"""Validação determinística no core (SPEC-006 R3, ADR-0023 §5): `POST {UPSTREAM_PRODUCAO}/interno/engenharia/validar`.

Vai com o token do PRÓPRIO usuário (mesmo tenant e papéis; R17). Os módulos levam ids `ia-<índice>` só para casar os
avisos estruturais (que vêm por `moduloId`) com a posição na lista que o modelo vê.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from typing import Protocol

import httpx
from pydantic import ValidationError

from .esquemas import Ambiente, ModuloIa, RespostaValidacao

TIMEOUT_S = 10.0
log = logging.getLogger("ia_svc.validacao_core")


class ValidacaoIndisponivel(Exception):
    """Rede, timeout, 401/403/5xx ou resposta fora do contrato: sem o core, nenhuma proposta sai (IA_INDISPONIVEL)."""


class Validador(Protocol):
    async def validar(self, authorization: str, ambiente: Ambiente, modulos: Sequence[ModuloIa]) -> RespostaValidacao: ...


def id_do_modulo(indice: int) -> str:
    return f"ia-{indice}"


def corpo_validacao(ambiente: Ambiente, modulos: Sequence[ModuloIa]) -> dict[str, object]:
    return {
        "ambiente": ambiente.model_dump(mode="json"),
        "modulos": [{"id": id_do_modulo(i), **m.model_dump(mode="json")} for i, m in enumerate(modulos)],
    }


class ClienteValidacao:
    def __init__(self, base: str, http: httpx.AsyncClient) -> None:
        self.base = base
        self.http = http

    async def validar(self, authorization: str, ambiente: Ambiente, modulos: Sequence[ModuloIa]) -> RespostaValidacao:
        cabecalhos = {"authorization": authorization, "accept": "application/json"}
        try:
            r = await self.http.post(
                self.base + "/interno/engenharia/validar",
                headers=cabecalhos,
                json=corpo_validacao(ambiente, modulos),
                timeout=TIMEOUT_S,
            )
        except httpx.HTTPError as e:
            log.warning("producao-svc indisponível", extra={"erro": type(e).__name__})
            raise ValidacaoIndisponivel(type(e).__name__) from None
        if r.status_code != 200:
            log.warning("validação no core recusada", extra={"status": r.status_code})
            raise ValidacaoIndisponivel(f"status {r.status_code}")
        try:
            return RespostaValidacao.model_validate_json(r.content)
        except ValidationError:
            raise ValidacaoIndisponivel("resposta fora do contrato") from None
