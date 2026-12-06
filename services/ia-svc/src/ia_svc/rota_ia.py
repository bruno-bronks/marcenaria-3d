"""Esqueleto comum das rotas de IA por SSE (`/v1/ia/gerar`, `/v1/ia/revisar`, `/v1/ia/perguntar`; SPEC-006 R6, R11, R16,
R19, R20; RNF-073).

Antes de abrir o fluxo (respostas HTTP comuns, problem+json):
  401/503 identidade → 403 papel (`permitido`: dono e projetista; a pergunta aceita produção) → 413/422 corpo
  → 503 IA_INDISPONIVEL (sem chave, circuito aberto)
  → `antes_do_debito` (opcional, sem custo: a revisão busca aqui os achados de regra e a pergunta busca as fontes; erro
    → resposta HTTP, sem débito; a pergunta sem fonte também termina aqui, num fluxo SSE curto e sem débito)
  → débito de 1 consulta do tipo da rota com `execucaoId` novo (Z38) → 429 IA_LIMITE_PLANO ou, sem plano,
    402 PLANO_EXPIRADO, sem chamar o modelo.

Depois (200 `text/event-stream`): `progresso` (o primeiro sai antes de qualquer chamada ao modelo), comentário
`: ping` periódico e um evento final: o resultado da rota (`proposta`, `revisao`) ou `erro` (Problema). Em QUALQUER fim
sem resultado — falha, prazo estourado ou cliente que desconecta — a consulta é estornada; em sucesso, não.

Log por execução (`ia.execucao`): execução, tenant, grafo, modelo, esforço, versão do prompt, tokens, custo somado de
todas as chamadas, tentativas, resultado e latência. Nunca o texto do cliente, o usuário (`sub`) nem o token.
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from types import MappingProxyType
from typing import Any, Protocol

import anyio
from fastapi import Request, Response
from pydantic import BaseModel, ValidationError
from starlette.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from .creditos import (
    ClienteCreditos,
    CreditosIndisponiveis,
    NaoAutenticadoNoProjeto,
    PlanoExpirado,
    SemCreditos,
    SemPermissao,
    TipoConsumo,
)
from .falhas import CodigoFalha, FalhaGeracao
from .identidade import Identidade, JwksIndisponivel, TokenInvalido, pode_usar_ia
from .logs import agora_ms
from .modelo import ClienteModelo, Consumo
from .problemas import TIPO_BASE, nao_autenticado, problema

log = logging.getLogger("ia_svc.rota_ia")

LIMITE_CORPO = 256 * 1024
# Abaixo dos 90 s que o BFF dá às rotas /v1/ia/*: o erro chega ao editor como evento, não como corte de conexão.
PRAZO_EXECUCAO_S = 85.0
# Comentário SSE periódico: mantém o proxy (nginx) e o navegador sabendo que a conexão está viva.
BATIDA_S = 15.0

TITULOS: dict[CodigoFalha, tuple[int, str]] = {
    "IA_SAIDA_INVALIDA": (502, "Resposta da IA fora do formato"),
    "IA_RECUSADA": (422, "A IA não atendeu ao pedido"),
    "IA_INDISPONIVEL": (503, "IA indisponível"),
    "IA_PROPOSTA_INVALIDA": (422, "A IA não chegou a uma proposta válida"),
}
_MENSAGENS_422 = {
    "missing": "Campo obrigatório.",
    "extra_forbidden": "Campo não permitido.",
    "string_too_short": "Texto curto demais.",
    "string_too_long": "Texto longo demais.",
    "string_pattern_mismatch": "Formato inválido.",
    "too_short": "Itens de menos.",
    "too_long": "Itens demais.",
    "greater_than_equal": "Valor abaixo do mínimo.",
    "less_than_equal": "Valor acima do máximo.",
    "literal_error": "Valor não permitido.",
    "json_invalid": "JSON inválido.",
    # Rascunho por fotos (R27): erros próprios, sem ecoar o conteúdo da imagem.
    "imagem_base64": "Imagem fora do formato base64.",
    "imagem_tipo": "O conteúdo da imagem não corresponde ao tipo informado.",
}


class Autenticar(Protocol):
    async def __call__(self, cabecalho: str | None) -> Identidade | None: ...


class Execucao(Protocol):
    """O que a rota lê do contexto de UMA execução de grafo (para o log e o estorno)."""

    execucao_id: uuid.UUID
    authorization: str
    consumos: list[Consumo]
    chamadas: int


Emitir = Callable[[Any, int], Awaitable[None]]


@dataclass(frozen=True)
class Final:
    """Resultado de sucesso: nome do evento SSE, corpo e campos extras do log por execução."""

    evento: str
    dados: dict[str, Any]
    log: Mapping[str, Any] = field(default_factory=dict)


def evento_sse(nome: str, dados: Any) -> bytes:
    return f"event: {nome}\ndata: {json.dumps(dados, ensure_ascii=False, separators=(',', ':'))}\n\n".encode()


def erros_422(e: ValidationError) -> list[dict[str, str]]:
    return [
        {"campo": ".".join(str(p) for p in d["loc"]) or "corpo", "mensagem": _MENSAGENS_422.get(d["type"], "Valor inválido.")}
        for d in e.errors(include_url=False, include_input=False, include_context=False)
        if isinstance(d, dict)
    ][:20]


def somar_custo(consumos: list[Consumo]) -> str | None:
    if any(c.custo_centavos is None for c in consumos):
        return None
    return str(sum((c.custo_centavos or Decimal(0) for c in consumos), Decimal(0)))


class RespostaSSE(StreamingResponse):
    """Fecha o gerador em QUALQUER saída (inclusive desconexão no meio de um `send`), para o estorno sempre rodar."""

    media_type = "text/event-stream"

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            fechar = getattr(self.body_iterator, "aclose", None)
            if fechar is not None:
                with anyio.CancelScope(shield=True):
                    await fechar()


class RotaIaSSE[P: BaseModel, C: Execucao](ABC):
    """Uma rota de IA: pré-condições, débito, fluxo SSE com prazo e batida, estorno e log. As subclasses dizem o grafo."""

    rota: str
    tipo: TipoConsumo
    grafo_nome: str
    etapa_inicial: str
    # Campos extras do log quando a execução termina sem resultado (ex.: {"ia.modulos": 0}).
    log_sem_resultado: Mapping[str, Any] = MappingProxyType({})
    # Corpo máximo em bytes (413 acima disso). O rascunho por fotos aceita mais (R27: 4,5 MB).
    limite_corpo: int = LIMITE_CORPO

    def __init__(
        self, autenticar: Autenticar, creditos: ClienteCreditos, modelo: ClienteModelo, esquema: type[P], prompt_rotulo: str
    ) -> None:
        self.autenticar = autenticar
        self.creditos = creditos
        self.modelo = modelo
        self.esquema = esquema
        self.prompt_rotulo = prompt_rotulo

    # ---------- pontos de extensão ----------
    def prazo_s(self) -> float:
        return PRAZO_EXECUCAO_S

    def batida_s(self) -> float:
        return BATIDA_S

    def permitido(self, identidade: Identidade) -> bool:
        """Papéis que usam a rota. O débito no projeto-svc confere o papel de novo (403 → SEM_PERMISSAO)."""
        return pode_usar_ia(identidade)

    def log_contexto(self, ctx: C) -> Mapping[str, Any]:
        """Campos do log por execução que já se sabem antes do grafo (ex.: número de fontes), com ou sem resultado."""
        del ctx
        return {}

    async def antes_do_debito(self, request: Request, authorization: str, identidade: Identidade, pedido: P) -> Response | object:
        """Trabalho sem custo antes do débito. Devolver uma `Response` encerra aqui (sem débito); outro valor vai para
        `contexto(..., preparo)`."""
        del request, authorization, identidade, pedido
        return None

    @abstractmethod
    def contexto(self, execucao_id: uuid.UUID, authorization: str, pedido: P, emitir: Emitir, preparo: object) -> C: ...

    @abstractmethod
    async def executar(self, ctx: C, pedido: P) -> Final: ...

    # ---------- antes do fluxo ----------
    async def __call__(self, request: Request) -> Response:
        cabecalho = request.headers.get("authorization")
        try:
            identidade = await self.autenticar(cabecalho)
        except TokenInvalido as e:
            log.info("token recusado", extra={"motivo": str(e)})
            identidade = None
        except JwksIndisponivel:
            log.error("chaves do provedor de identidade indisponíveis")
            return problema(request, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível")
        if identidade is None or cabecalho is None:
            return nao_autenticado(request)
        if not self.permitido(identidade):
            return problema(request, 403, "SEM_PERMISSAO", "Seu papel não permite usar a IA")

        # Content-Length declarado acima do limite: 413 sem ler o corpo. Sem ele (ou mentindo), o limite vale na leitura.
        declarado = request.headers.get("content-length", "")
        if declarado.isdecimal() and int(declarado) > self.limite_corpo:
            return problema(request, 413, "CORPO_GRANDE_DEMAIS", "O corpo da requisição é maior que o limite aceito")
        corpo = bytearray()
        async for parte in request.stream():
            corpo += parte
            if len(corpo) > self.limite_corpo:
                return problema(request, 413, "CORPO_GRANDE_DEMAIS", "O corpo da requisição é maior que o limite aceito")
        try:
            pedido = self.esquema.model_validate_json(corpo)  # sem cópia: o rascunho chega a 4,5 MB
        except ValidationError as e:
            return problema(request, 422, "REQUISICAO_INVALIDA", "Requisição inválida", extras={"erros": erros_422(e)})

        if not self.modelo.tem_chave or self.modelo.circuito.estado == "aberto":
            return problema(request, 503, "IA_INDISPONIVEL", "IA indisponível", "A IA está indisponível no momento.")

        preparo = await self.antes_do_debito(request, cabecalho, identidade, pedido)
        if isinstance(preparo, Response):
            return preparo

        execucao_id = uuid.uuid4()
        try:
            await self.creditos.debitar(cabecalho, execucao_id, self.tipo)
        except SemCreditos as e:
            return problema(
                request,
                429,
                "IA_LIMITE_PLANO",
                "As consultas de IA deste mês acabaram",
                e.detalhe or "As consultas de IA do seu plano acabaram neste mês.",
            )
        except PlanoExpirado as e:
            return problema(
                request,
                402,
                "PLANO_EXPIRADO",
                "Sem plano ativo",
                e.detalhe or "Assine um plano para continuar usando a IA.",
                extras={"situacao": "expirada"},
            )
        except NaoAutenticadoNoProjeto:
            return nao_autenticado(request)
        except SemPermissao:
            return problema(request, 403, "SEM_PERMISSAO", "Seu papel não permite usar a IA")
        except CreditosIndisponiveis:
            # O débito pode ter sido gravado antes do timeout: estorno de melhor esforço (idempotente).
            await self._estornar(cabecalho, execucao_id)
            return problema(request, 503, "IA_INDISPONIVEL", "IA indisponível", "Não foi possível reservar a consulta agora.")

        return RespostaSSE(
            self._fluxo(execucao_id, cabecalho, identidade, pedido, preparo),
            headers={"cache-control": "no-cache", "x-accel-buffering": "no"},
        )

    # ---------- fluxo ----------
    async def _fluxo(
        self, execucao_id: uuid.UUID, authorization: str, identidade: Identidade, pedido: P, preparo: object
    ) -> AsyncIterator[bytes]:
        fila: asyncio.Queue[tuple[str, Any] | None] = asyncio.Queue()

        async def emitir(etapa: Any, tentativa: int) -> None:
            await fila.put(("progresso", {"etapa": etapa, "tentativa": tentativa}))

        ctx = self.contexto(execucao_id, authorization, pedido, emitir, preparo)
        tarefa = asyncio.create_task(self._executar(ctx, identidade, pedido, emitir, fila))
        try:
            while True:
                try:
                    item = await asyncio.wait_for(fila.get(), self.batida_s())
                except TimeoutError:
                    yield b": ping\n\n"
                    continue
                if item is None:
                    return
                yield evento_sse(*item)
        finally:
            # Cliente saiu antes do fim: cancela a execução (que estorna) e espera o estorno terminar.
            if not tarefa.done():
                tarefa.cancel()
            with anyio.CancelScope(shield=True):
                await asyncio.wait([tarefa])

    async def _executar(
        self, ctx: C, identidade: Identidade, pedido: P, emitir: Emitir, fila: asyncio.Queue[tuple[str, Any] | None]
    ) -> None:
        inicio = agora_ms()
        resultado = "erro"
        sucesso = False
        falha: FalhaGeracao | None = None
        extras: dict[str, Any] = {**self.log_sem_resultado, **self.log_contexto(ctx)}
        try:
            await emitir(self.etapa_inicial, 1)  # antes de qualquer chamada ao modelo (RNF-073: < 2 s)
            async with asyncio.timeout(self.prazo_s()):
                final = await self.executar(ctx, pedido)
            resultado, sucesso = final.evento, True
            extras.update(final.log)
            await fila.put((final.evento, final.dados))
        except FalhaGeracao as f:
            falha, resultado = f, f.codigo
        except TimeoutError:
            falha = FalhaGeracao("IA_INDISPONIVEL", "A execução passou do tempo limite. Tente de novo.", "prazo")
            resultado = "IA_INDISPONIVEL"
        except asyncio.CancelledError:
            resultado = "cancelada"
            raise
        except Exception as e:  # noqa: BLE001 — qualquer outra falha vira IA_INDISPONIVEL (com estorno), nunca 500 no meio do SSE
            log.error("falha inesperada no grafo", extra={"execucaoId": str(ctx.execucao_id), "erro": type(e).__name__})
            falha = FalhaGeracao("IA_INDISPONIVEL", "A IA está indisponível no momento.", type(e).__name__)
            resultado = "IA_INDISPONIVEL"
        finally:
            estornado = False
            if not sucesso:
                estornado = await self._estornar(ctx.authorization, ctx.execucao_id)
            self._registrar(ctx, identidade, resultado, falha, estornado, extras, agora_ms() - inicio)
            if falha is not None:
                status, titulo = TITULOS[falha.codigo]
                detalhe = falha.detalhe + (" A consulta foi devolvida." if estornado else "")
                await fila.put(
                    (
                        "erro",
                        {
                            "type": f"{TIPO_BASE}{falha.codigo}",
                            "title": titulo,
                            "status": status,
                            "codigo": falha.codigo,
                            "detail": detalhe,
                            "instance": self.rota,
                        },
                    )
                )
            await fila.put(None)

    async def _estornar(self, authorization: str, execucao_id: uuid.UUID) -> bool:
        try:
            await self.creditos.estornar(authorization, execucao_id)
        except Exception as e:  # noqa: BLE001 — o estorno nunca derruba a resposta; fica no log para conciliação
            log.error("estorno da consulta falhou", extra={"execucaoId": str(execucao_id), "erro": type(e).__name__})
            return False
        return True

    def _registrar(
        self,
        ctx: C,
        identidade: Identidade,
        resultado: str,
        falha: FalhaGeracao | None,
        estornado: bool,
        extras: Mapping[str, Any],
        latencia_ms: float,
    ) -> None:
        c = ctx.consumos
        log.info(
            "ia.execucao",
            extra={
                "execucaoId": str(ctx.execucao_id),
                "tenant": identidade.tenant,
                "ia.grafo": self.grafo_nome,
                "gen_ai.request.model": self.modelo.modelo,
                "gen_ai.response.model": c[-1].modelo if c else None,
                "ia.esforco": self.modelo.esforco,
                "ia.prompt.versao": self.prompt_rotulo,
                "gen_ai.usage.input_tokens": sum(x.entrada for x in c),
                "gen_ai.usage.output_tokens": sum(x.saida for x in c),
                "ia.cache.leitura_tokens": sum(x.cache_leitura for x in c),
                "ia.cache.escrita_tokens": sum(x.cache_escrita for x in c),
                "ia.custo.centavos": somar_custo(c),
                "ia.tentativas": ctx.chamadas,
                "ia.resultado": resultado,
                "ia.motivo": falha.motivo if falha else None,
                "ia.estornado": estornado,
                **extras,
                "ia.latencia_ms": round(latencia_ms),
            },
        )
