"""`POST /v1/ia/gerar` (contrato 1.21.0; SPEC-006 R2–R4, R6, R11, R16; RNF-073): proposta de layout por SSE.

Antes de abrir o fluxo (respostas HTTP comuns, problem+json):
  401/503 identidade → 403 papel → 413/422 corpo → 503 IA_INDISPONIVEL (sem chave, circuito aberto)
  → débito de 1 crédito com `execucaoId` novo (Z38) → 429 IA_LIMITE_PLANO sem chamar o modelo.

Depois (200 `text/event-stream`): `progresso` (o primeiro, `interpretando`, sai antes de qualquer chamada ao modelo),
e um evento final: `proposta` (PropostaLayout) ou `erro` (Problema). Em QUALQUER fim sem proposta — falha, prazo
estourado ou cliente que desconecta — o crédito é estornado; em sucesso, não.

Log por execução (`ia.execucao`): execução, tenant, modelo, esforço, versão do prompt, tokens, custo somado de todas as
chamadas, tentativas, resultado e latência. Nunca a descrição do cliente, o usuário (`sub`) nem o token.
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from collections.abc import AsyncIterator
from decimal import Decimal
from typing import Any, Protocol

import anyio
from fastapi import Request, Response
from pydantic import ValidationError
from starlette.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from .config import Config
from .creditos import ClienteCreditos, CreditosIndisponiveis, NaoAutenticadoNoProjeto, SemCreditos, SemPermissao
from .esquemas import PedidoGerar
from .grafos.gerar_layout import CodigoFalha, Contexto, Etapa, FalhaGeracao, GrafoGerarLayout
from .identidade import Identidade, JwksIndisponivel, TokenInvalido, pode_usar_ia
from .logs import agora_ms
from .modelo import ClienteModelo, Consumo
from .problemas import TIPO_BASE, nao_autenticado, problema

log = logging.getLogger("ia_svc.gerar")

LIMITE_CORPO = 256 * 1024
# Abaixo dos 90 s que o BFF dá às rotas /v1/ia/*: o erro chega ao editor como evento, não como corte de conexão.
PRAZO_EXECUCAO_S = 85.0
# Comentário SSE periódico: mantém o proxy (nginx) e o navegador sabendo que a conexão está viva.
BATIDA_S = 15.0
ROTA = "/v1/ia/gerar"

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
    "too_short": "Itens de menos.",
    "too_long": "Itens demais.",
    "greater_than_equal": "Valor abaixo do mínimo.",
    "less_than_equal": "Valor acima do máximo.",
    "literal_error": "Valor não permitido.",
    "json_invalid": "JSON inválido.",
}


class Autenticar(Protocol):
    async def __call__(self, cabecalho: str | None) -> Identidade | None: ...


def evento_sse(nome: str, dados: Any) -> bytes:
    return f"event: {nome}\ndata: {json.dumps(dados, ensure_ascii=False, separators=(',', ':'))}\n\n".encode()


def erros_422(e: ValidationError) -> list[dict[str, str]]:
    return [
        {"campo": ".".join(str(p) for p in d["loc"]) or "corpo", "mensagem": _MENSAGENS_422.get(d["type"], "Valor inválido.")}
        for d in e.errors(include_url=False, include_input=False, include_context=False)
        if isinstance(d, dict)
    ][:20]


def _somar_custo(consumos: list[Consumo]) -> str | None:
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


class RotaGerar:
    def __init__(
        self, config: Config, autenticar: Autenticar, creditos: ClienteCreditos, modelo: ClienteModelo, grafo: GrafoGerarLayout
    ) -> None:
        self.config = config
        self.autenticar = autenticar
        self.creditos = creditos
        self.modelo = modelo
        self.grafo = grafo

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
        if not pode_usar_ia(identidade):
            return problema(request, 403, "SEM_PERMISSAO", "Seu papel não permite usar a IA")

        corpo = bytearray()
        async for parte in request.stream():
            corpo += parte
            if len(corpo) > LIMITE_CORPO:
                return problema(request, 413, "CORPO_GRANDE_DEMAIS", "O corpo da requisição é maior que o limite aceito")
        try:
            pedido = PedidoGerar.model_validate_json(bytes(corpo))
        except ValidationError as e:
            return problema(request, 422, "REQUISICAO_INVALIDA", "Requisição inválida", extras={"erros": erros_422(e)})

        if not self.modelo.tem_chave or self.modelo.circuito.estado == "aberto":
            return problema(request, 503, "IA_INDISPONIVEL", "IA indisponível", "A IA está indisponível no momento.")

        execucao_id = uuid.uuid4()
        try:
            await self.creditos.debitar(cabecalho, execucao_id, "geracao")
        except SemCreditos as e:
            return problema(
                request,
                429,
                "IA_LIMITE_PLANO",
                "Créditos de IA do mês esgotados",
                e.detalhe or "Os créditos de IA do seu plano acabaram neste mês.",
            )
        except NaoAutenticadoNoProjeto:
            return nao_autenticado(request)
        except SemPermissao:
            return problema(request, 403, "SEM_PERMISSAO", "Seu papel não permite usar a IA")
        except CreditosIndisponiveis:
            # O débito pode ter sido gravado antes do timeout: estorno de melhor esforço (idempotente).
            await self._estornar(cabecalho, execucao_id)
            return problema(request, 503, "IA_INDISPONIVEL", "IA indisponível", "Não foi possível reservar o crédito agora.")

        return RespostaSSE(
            self._fluxo(execucao_id, cabecalho, identidade, pedido),
            headers={"cache-control": "no-cache", "x-accel-buffering": "no"},
        )

    async def _fluxo(
        self, execucao_id: uuid.UUID, authorization: str, identidade: Identidade, pedido: PedidoGerar
    ) -> AsyncIterator[bytes]:
        fila: asyncio.Queue[tuple[str, Any] | None] = asyncio.Queue()

        async def emitir(etapa: Etapa, tentativa: int) -> None:
            await fila.put(("progresso", {"etapa": etapa, "tentativa": tentativa}))

        ctx = Contexto(execucao_id, authorization, pedido.ambiente, pedido.modulosAtuais, emitir)
        tarefa = asyncio.create_task(self._executar(ctx, identidade, pedido.descricao, fila))
        try:
            while True:
                try:
                    item = await asyncio.wait_for(fila.get(), BATIDA_S)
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
        self, ctx: Contexto, identidade: Identidade, descricao: str, fila: asyncio.Queue[tuple[str, Any] | None]
    ) -> None:
        inicio = agora_ms()
        resultado = "erro"
        falha: FalhaGeracao | None = None
        modulos = 0
        try:
            await ctx.emitir("interpretando", 1)  # antes de qualquer chamada ao modelo (RNF-073: < 2 s)
            async with asyncio.timeout(PRAZO_EXECUCAO_S):
                proposta = await self.grafo.executar(descricao, ctx)
            resultado, modulos = "proposta", len(proposta.modulos)
            await fila.put(("proposta", proposta.model_dump(mode="json")))
        except FalhaGeracao as f:
            falha, resultado = f, f.codigo
        except TimeoutError:
            falha = FalhaGeracao("IA_INDISPONIVEL", "A geração passou do tempo limite. Tente de novo.", "prazo")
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
            if resultado != "proposta":
                estornado = await self._estornar(ctx.authorization, ctx.execucao_id)
            self._registrar(ctx, identidade, resultado, falha, estornado, modulos, agora_ms() - inicio)
            if falha is not None:
                status, titulo = TITULOS[falha.codigo]
                detalhe = falha.detalhe + (" O crédito foi devolvido." if estornado else "")
                await fila.put(
                    (
                        "erro",
                        {
                            "type": f"{TIPO_BASE}{falha.codigo}",
                            "title": titulo,
                            "status": status,
                            "codigo": falha.codigo,
                            "detail": detalhe,
                            "instance": ROTA,
                        },
                    )
                )
            await fila.put(None)

    async def _estornar(self, authorization: str, execucao_id: uuid.UUID) -> bool:
        try:
            await self.creditos.estornar(authorization, execucao_id)
        except Exception as e:  # noqa: BLE001 — o estorno nunca derruba a resposta; fica no log para conciliação
            log.error("estorno do crédito falhou", extra={"execucaoId": str(execucao_id), "erro": type(e).__name__})
            return False
        return True

    def _registrar(
        self,
        ctx: Contexto,
        identidade: Identidade,
        resultado: str,
        falha: FalhaGeracao | None,
        estornado: bool,
        modulos: int,
        latencia_ms: float,
    ) -> None:
        c = ctx.consumos
        log.info(
            "ia.execucao",
            extra={
                "execucaoId": str(ctx.execucao_id),
                "tenant": identidade.tenant,
                "ia.grafo": "gerar_layout",
                "gen_ai.request.model": self.modelo.modelo,
                "gen_ai.response.model": c[-1].modelo if c else None,
                "ia.esforco": self.modelo.esforco,
                "ia.prompt.versao": self.grafo.prompt.rotulo,
                "gen_ai.usage.input_tokens": sum(x.entrada for x in c),
                "gen_ai.usage.output_tokens": sum(x.saida for x in c),
                "ia.cache.leitura_tokens": sum(x.cache_leitura for x in c),
                "ia.cache.escrita_tokens": sum(x.cache_escrita for x in c),
                "ia.custo.centavos": _somar_custo(c),
                "ia.tentativas": ctx.chamadas,
                "ia.resultado": resultado,
                "ia.motivo": falha.motivo if falha else None,
                "ia.estornado": estornado,
                "ia.modulos": modulos,
                "ia.latencia_ms": round(latencia_ms),
            },
        )
