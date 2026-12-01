"""Revisão determinística no core (SPEC-006 R18, R19): `POST {UPSTREAM_PRODUCAO}/interno/engenharia/revisar`.

Corpo `{ ambiente, modulos, settings? }` → 200 `{ achados: AchadoRevisao[] (origem "regra"), resumo: { modulos, pecas,
chapas, temSobra, totalCentavos, aproveitamento: [{ material, espessura, chapas, ocupacao }] } }`. Vai com o token do
PRÓPRIO usuário (mesmo tenant e catálogo da empresa; R17).

Recusas do core viram `RevisaoRecusada` (a rota responde ANTES de debitar, sem chamar o modelo): 401, 403, 413 e 422
(`MODULO_INVALIDO` com `violacoes`, `PROJETO_NAO_PROCESSAVEL`, `REQUISICAO_INVALIDA`). Rede, timeout, 5xx ou resposta
fora do contrato viram `RevisaoIndisponivel`.

A resposta é conferida contra o contrato E contra o pedido: achado de regra com `origem` diferente de "regra" ou que cita
um módulo inexistente é resposta fora do contrato (o grafo não pode “consertar” um achado de regra sem violar a Z39).
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from typing import Any, Protocol

import httpx
from pydantic import ValidationError

from .esquemas import Ambiente, ModuloProjeto, RespostaRevisaoRegra

TIMEOUT_S = 15.0
log = logging.getLogger("ia_svc.revisao_core")


class RevisaoIndisponivel(Exception):
    """Rede, timeout, 401/403/5xx ou resposta fora do contrato: sem os achados de regra, nenhuma revisão sai."""


CODIGOS_422 = frozenset({"MODULO_INVALIDO", "PROJETO_NAO_PROCESSAVEL", "REQUISICAO_INVALIDA"})
MAX_VIOLACOES = 50


class RevisaoRecusada(Exception):
    """O core recusou o pedido (não é indisponibilidade): `status` e `codigo` vão ao cliente; `violacoes` só no 422."""

    def __init__(self, status: int, codigo: str, violacoes: list[dict[str, Any]] | None = None) -> None:
        super().__init__(f"{status} {codigo}")
        self.status = status
        self.codigo = codigo
        self.violacoes = violacoes or []


def _recusa(r: httpx.Response) -> RevisaoRecusada:
    if r.status_code == 401:
        return RevisaoRecusada(401, "NAO_AUTENTICADO")
    if r.status_code == 403:
        return RevisaoRecusada(403, "SEM_PERMISSAO")
    if r.status_code == 413:
        return RevisaoRecusada(413, "CORPO_GRANDE_DEMAIS")
    try:
        corpo = r.json()
    except ValueError:
        corpo = {}
    corpo = corpo if isinstance(corpo, dict) else {}
    codigo = corpo.get("codigo") if corpo.get("codigo") in CODIGOS_422 else "REQUISICAO_INVALIDA"
    violacoes: list[dict[str, Any]] = []
    for v in corpo.get("violacoes") or []:
        if isinstance(v, dict) and isinstance(v.get("codigo"), str) and isinstance(v.get("mensagem"), str):
            item: dict[str, Any] = {"modulo": v.get("modulo") if isinstance(v.get("modulo"), int) else None}
            item.update({k: str(v[k])[:500] for k in ("moduloId", "codigo", "mensagem", "campo") if isinstance(v.get(k), str)})
            violacoes.append(item)
    return RevisaoRecusada(422, str(codigo), violacoes[:MAX_VIOLACOES])


class Revisor(Protocol):
    async def revisar(
        self, authorization: str, ambiente: Ambiente, modulos: Sequence[ModuloProjeto], settings: dict[str, Any] | None
    ) -> RespostaRevisaoRegra: ...


def corpo_revisao(ambiente: Ambiente, modulos: Sequence[ModuloProjeto], settings: dict[str, Any] | None) -> dict[str, object]:
    corpo: dict[str, object] = {
        "ambiente": ambiente.model_dump(mode="json"),
        "modulos": [m.model_dump(mode="json", exclude_none=True) for m in modulos],
    }
    if settings is not None:
        corpo["settings"] = settings
    return corpo


def conferir(resposta: RespostaRevisaoRegra, modulos: Sequence[ModuloProjeto]) -> RespostaRevisaoRegra:
    """Achados de regra coerentes com o pedido (origem, índice e id do módulo); senão `RevisaoIndisponivel`."""
    ids: set[str] = set()
    for a in resposta.achados:
        if a.origem != "regra":
            raise RevisaoIndisponivel("achado de regra com origem diferente de regra")
        if a.modulo is not None and a.modulo >= len(modulos):
            raise RevisaoIndisponivel("achado de regra cita módulo inexistente")
        if a.id in ids:
            raise RevisaoIndisponivel("achados de regra com id repetido")
        ids.add(a.id)
    return resposta


class ClienteRevisao:
    def __init__(self, base: str, http: httpx.AsyncClient) -> None:
        self.base = base
        self.http = http

    async def revisar(
        self, authorization: str, ambiente: Ambiente, modulos: Sequence[ModuloProjeto], settings: dict[str, Any] | None
    ) -> RespostaRevisaoRegra:
        cabecalhos = {"authorization": authorization, "accept": "application/json"}
        try:
            r = await self.http.post(
                self.base + "/interno/engenharia/revisar",
                headers=cabecalhos,
                json=corpo_revisao(ambiente, modulos, settings),
                timeout=TIMEOUT_S,
            )
        except httpx.HTTPError as e:
            log.warning("producao-svc indisponível", extra={"erro": type(e).__name__})
            raise RevisaoIndisponivel(type(e).__name__) from None
        if r.status_code in (401, 403, 413, 422):
            log.info("revisão no core recusada", extra={"status": r.status_code})
            raise _recusa(r)
        if r.status_code != 200:
            log.warning("revisão no core indisponível", extra={"status": r.status_code})
            raise RevisaoIndisponivel(f"status {r.status_code}")
        try:
            resposta = RespostaRevisaoRegra.model_validate_json(r.content)
        except ValidationError:
            raise RevisaoIndisponivel("resposta fora do contrato") from None
        return conferir(resposta, modulos)
