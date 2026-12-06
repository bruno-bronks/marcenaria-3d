"""Consultas de IA no projeto-svc (SPEC-006 R6 v1.8, ADR-0023 §6, ADR-0031 §2, Z38), sempre com o token do próprio usuário.

O contrato mantém os nomes `creditos-ia` e `CreditosIa` por compatibilidade; na tela, "consultas de IA".

- `saldo()`     → GET    {UPSTREAM_PROJETO}/v1/creditos-ia
- `debitar()`   → POST   {UPSTREAM_PROJETO}/interno/creditos-ia/consumos  {execucaoId, tipo}  (201 debitado, 200 repetido,
                   429 sem consultas no mês, 402 PLANO_EXPIRADO sem plano)
- `estornar()`  → DELETE {UPSTREAM_PROJETO}/interno/creditos-ia/consumos/{execucaoId}       (204)

O débito é reservado ANTES de chamar o modelo e é idempotente por `execucaoId`; repetir a mesma execução não cobra duas vezes.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

TipoConsumo = Literal["geracao", "revisao", "pergunta", "sugestao", "rascunho"]
# Mesma tabela de CUSTO_IA_DECIMOS (@esquadro/core), em consultas: toda ação de IA vale 1 consulta (SPEC-006 R6 v1.8).
CUSTO_CREDITOS: dict[TipoConsumo, float] = {
    "geracao": 1.0,
    "revisao": 1.0,
    "pergunta": 1.0,
    "sugestao": 1.0,
    "rascunho": 1.0,
}
MENOR_CONSUMO = min(CUSTO_CREDITOS.values())
TIMEOUT_S = 5.0

log = logging.getLogger("ia_svc.creditos")


class CreditosIa(BaseModel):
    """Schema `CreditosIa` do contrato (consultas com uma casa decimal; `plano` null = situação expirada, sem plano)."""

    model_config = ConfigDict(extra="ignore")
    plano: Literal["bronze", "prata", "ouro"] | None
    limite: float = Field(ge=0)
    usados: float = Field(ge=0)
    restantes: float = Field(ge=0)
    renovaEm: datetime  # noqa: N815 — nome do contrato


class ErroCreditos(Exception):
    """Base dos erros de créditos."""


class NaoAutenticadoNoProjeto(ErroCreditos):
    """O projeto-svc recusou a credencial (ex.: sessão revogada entre as duas verificações) → 401."""


class SemPermissao(ErroCreditos):
    """Papel sem permissão de usar a IA (403 SEM_PERMISSAO do projeto-svc)."""


class SemCreditos(ErroCreditos):
    """429 IA_LIMITE_PLANO: consultas do mês esgotadas; o modelo não deve ser chamado."""

    def __init__(self, detalhe: str | None) -> None:
        super().__init__("sem consultas")
        self.detalhe = detalhe


class PlanoExpirado(ErroCreditos):
    """402 PLANO_EXPIRADO: teste ou carência vencidos, sem plano (SPEC-007 R9b); o modelo não deve ser chamado."""

    def __init__(self, detalhe: str | None) -> None:
        super().__init__("sem plano")
        self.detalhe = detalhe


class CreditosIndisponiveis(ErroCreditos):
    """Rede, timeout, 5xx ou resposta fora do contrato."""


def _detalhe(r: httpx.Response) -> str | None:
    try:
        corpo = r.json()
    except ValueError:
        return None
    valor = corpo.get("detail") if isinstance(corpo, dict) else None
    return valor if isinstance(valor, str) else None


class ClienteCreditos:
    def __init__(self, base: str, http: httpx.AsyncClient) -> None:
        self.base = base
        self.http = http

    async def _enviar(self, metodo: str, caminho: str, authorization: str, json: object | None = None) -> httpx.Response:
        cabecalhos = {"authorization": authorization, "accept": "application/json"}
        try:
            r = await self.http.request(metodo, self.base + caminho, headers=cabecalhos, json=json, timeout=TIMEOUT_S)
        except httpx.HTTPError as e:
            log.warning("projeto-svc indisponível", extra={"operacao": metodo, "erro": type(e).__name__})
            raise CreditosIndisponiveis(type(e).__name__) from None
        if r.status_code == 401:
            raise NaoAutenticadoNoProjeto()
        if r.status_code == 403:
            raise SemPermissao()
        return r

    async def saldo(self, authorization: str) -> CreditosIa:
        r = await self._enviar("GET", "/v1/creditos-ia", authorization)
        if r.status_code != 200:
            raise CreditosIndisponiveis(f"status {r.status_code}")
        try:
            return CreditosIa.model_validate_json(r.content)
        except ValidationError:
            raise CreditosIndisponiveis("resposta fora do contrato") from None

    async def debitar(self, authorization: str, execucao_id: uuid.UUID, tipo: TipoConsumo) -> float:
        """Reserva o consumo; devolve as consultas restantes. 429 → `SemCreditos`; 402 → `PlanoExpirado`."""
        r = await self._enviar(
            "POST", "/interno/creditos-ia/consumos", authorization, json={"execucaoId": str(execucao_id), "tipo": tipo}
        )
        if r.status_code == 429:
            raise SemCreditos(_detalhe(r))
        if r.status_code == 402:
            raise PlanoExpirado(_detalhe(r))
        if r.status_code not in (200, 201):
            raise CreditosIndisponiveis(f"status {r.status_code}")
        try:
            restantes = r.json()["restantes"]
        except (ValueError, KeyError, TypeError):
            raise CreditosIndisponiveis("resposta fora do contrato") from None
        if not isinstance(restantes, int | float) or isinstance(restantes, bool):
            raise CreditosIndisponiveis("resposta fora do contrato")
        return float(restantes)

    async def estornar(self, authorization: str, execucao_id: uuid.UUID) -> None:
        """Devolve a consulta (modelo falhou ou recusou). Idempotente no projeto-svc."""
        r = await self._enviar("DELETE", f"/interno/creditos-ia/consumos/{execucao_id}", authorization)
        if r.status_code not in (200, 204, 404):
            raise CreditosIndisponiveis(f"status {r.status_code}")
