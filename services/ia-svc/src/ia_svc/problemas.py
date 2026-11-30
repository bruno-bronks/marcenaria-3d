"""Respostas de erro RFC 9457 no mesmo formato dos serviços TypeScript (type/title/status/codigo/detail/instance)."""

from __future__ import annotations

from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse

TIPO_BASE = "https://esquadro.app/erros/"


def instancia(request: Request) -> str:
    """Igual ao `reply.request.url` do Fastify: caminho com a query string."""
    consulta = request.url.query
    return request.url.path + (f"?{consulta}" if consulta else "")


def problema(
    request: Request,
    status: int,
    codigo: str,
    titulo: str,
    detalhe: str | None = None,
    cabecalhos: dict[str, str] | None = None,
    extras: dict[str, Any] | None = None,
) -> JSONResponse:
    corpo: dict[str, Any] = {"type": f"{TIPO_BASE}{codigo}", "title": titulo, "status": status, "codigo": codigo}
    if detalhe is not None:
        corpo["detail"] = detalhe
    corpo.update(extras or {})
    corpo["instance"] = instancia(request)
    return JSONResponse(corpo, status_code=status, media_type="application/problem+json", headers=cabecalhos)


def nao_autenticado(request: Request) -> JSONResponse:
    return problema(
        request,
        401,
        "NAO_AUTENTICADO",
        "Entre na sua conta para continuar",
        cabecalhos={"www-authenticate": 'Bearer realm="esquadro"'},
    )
