"""Busca na base de conhecimento (SPEC-006 R7, R9, R20; ADR-0024 §5): `POST {UPSTREAM_PROJETO}/interno/conhecimento/buscar`.

Corpo `{ pergunta }` → 200 `{ fontes: [{ id, tipo, titulo, documentoId?, pagina?, ref?, texto }] }` (até 17: 12 trechos
das fichas da empresa e das boas práticas globais + 5 itens do catálogo efetivo). Vai com o token do PRÓPRIO usuário:
o projeto-svc filtra pela empresa do token no banco (RLS), nunca pelo que o ia-svc disser (R9, R17).

401 e 403 viram `BuscaRecusada` (a rota responde ANTES de debitar, sem chamar o modelo). Rede, timeout, outro status
ou resposta fora do contrato viram `BuscaIndisponivel` (503, também sem débito).

Log `ia.rag.recuperar` com o número de fontes por tipo e a latência; nunca a pergunta nem o texto das fontes.
"""

from __future__ import annotations

import logging
import time
from typing import Protocol

import httpx
from pydantic import ValidationError

from .esquemas import Fonte, RespostaBusca

TIMEOUT_S = 8.0
log = logging.getLogger("ia_svc.conhecimento")


class BuscaIndisponivel(Exception):
    """Rede, timeout, 5xx, outro status ou resposta fora do contrato: sem fontes conhecidas, nenhuma resposta sai."""


class BuscaRecusada(Exception):
    """O projeto-svc recusou a credencial (401) ou o papel (403); o status vai ao cliente."""

    def __init__(self, status: int) -> None:
        super().__init__(f"status {status}")
        self.status = status


class Buscador(Protocol):
    async def buscar(self, authorization: str, pergunta: str) -> list[Fonte]: ...


class ClienteConhecimento:
    def __init__(self, base: str, http: httpx.AsyncClient) -> None:
        self.base = base
        self.http = http

    async def buscar(self, authorization: str, pergunta: str) -> list[Fonte]:
        cabecalhos = {"authorization": authorization, "accept": "application/json"}
        inicio = time.perf_counter()
        try:
            r = await self.http.post(
                self.base + "/interno/conhecimento/buscar", headers=cabecalhos, json={"pergunta": pergunta}, timeout=TIMEOUT_S
            )
        except httpx.HTTPError as e:
            log.warning("projeto-svc indisponível na busca", extra={"erro": type(e).__name__})
            raise BuscaIndisponivel(type(e).__name__) from None
        if r.status_code in (401, 403):
            log.info("busca na base de conhecimento recusada", extra={"status": r.status_code})
            raise BuscaRecusada(r.status_code)
        if r.status_code != 200:
            log.warning("busca na base de conhecimento indisponível", extra={"status": r.status_code})
            raise BuscaIndisponivel(f"status {r.status_code}")
        try:
            fontes = RespostaBusca.model_validate_json(r.content).fontes
        except ValidationError:
            raise BuscaIndisponivel("resposta fora do contrato") from None
        por_tipo = {t: sum(f.tipo == t for f in fontes) for t in ("ficha-tecnica", "boas-praticas", "catalogo")}
        log.info(
            "ia.rag.recuperar",
            extra={
                "ia.rag.fontes": len(fontes),
                "ia.rag.fichas": por_tipo["ficha-tecnica"],
                "ia.rag.boas_praticas": por_tipo["boas-praticas"],
                "ia.rag.catalogo": por_tipo["catalogo"],
                "ia.rag.latencia_ms": round((time.perf_counter() - inicio) * 1000),
            },
        )
        return fontes
