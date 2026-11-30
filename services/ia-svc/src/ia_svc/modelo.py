"""Cliente do modelo (SPEC-006 R2, R5, R6, R16; ADR-0023 §2–4), encapsulado para os grafos da F5.1.

Regras do claude-opus-5-5 (respeitadas aqui e conferidas nos testes):
- saída estruturada por `output_config.format` (schema Pydantic estrito) e `output_config.effort`;
- NÃO enviar `thinking` desligado, `budget_tokens`, `temperature`, `tool_choice` forçado nem *prefill* de assistant (400);
- fallback do servidor em recusa ligado (`fallbacks="default"`, beta `server-side-fallback-2026-07-01`);
- `stop_reason` é verificado ANTES de ler o conteúdo.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Literal, Protocol

import anthropic
from anthropic.types.beta import BetaMessage, BetaMessageParam, BetaUsage
from pydantic import BaseModel, ValidationError

from .config import Config

BETA_FALLBACK = "server-side-fallback-2026-07-01"
MILHAO = Decimal(1_000_000)
TIMEOUT_MODELO_S = 80.0  # abaixo dos 90 s que o BFF dá às rotas /v1/ia/*

log = logging.getLogger("ia_svc.modelo")


# ---------- consumo de uma chamada ----------
@dataclass(frozen=True)
class Consumo:
    """Tokens, custo e latência de UMA chamada que o provedor respondeu (inclusive as que viram erro)."""

    modelo: str
    entrada: int
    saida: int
    cache_escrita: int
    cache_leitura: int
    custo_centavos: Decimal | None
    latencia_ms: float


# ---------- erros ----------
class ErroDoModelo(Exception):
    """Base dos erros desta camada."""

    # Preenchido quando o provedor respondeu (recusa, saída cortada ou fora do schema): a chamada custou e entra na soma.
    consumo: Consumo | None = None
    # `content` completo da resposta do assistente (raciocínio incluído), para o ciclo de reparo append-only.
    conteudo: list[dict[str, Any]] | None = None


class SemChave(ErroDoModelo):
    """ANTHROPIC_API_KEY ausente: IA indisponível (motivo `sem-chave`)."""


class ProvedorIndisponivel(ErroDoModelo):
    """Provedor fora, limite de taxa, timeout ou circuito aberto → 503 IA_INDISPONIVEL (crédito estornado)."""


class RecusaDoModelo(ErroDoModelo):
    """A cadeia inteira (modelo + fallback) recusou → 422 IA_RECUSADA (crédito estornado)."""

    def __init__(self, categoria: str | None) -> None:
        super().__init__(f"recusa do modelo ({categoria or 'sem categoria'})")
        self.categoria = categoria


class LimiteDeTokens(ErroDoModelo):
    """`stop_reason = max_tokens`: a saída foi cortada e não é JSON completo."""


class SaidaInvalida(ErroDoModelo):
    """Resposta fora do schema: o grafo tenta reparar (até 2×) com `erro`; depois IA_SAIDA_INVALIDA."""

    def __init__(self, erro: str, texto: str) -> None:
        super().__init__("saída fora do schema")
        self.erro = erro
        self.texto = texto  # só para o ciclo de reparo; nunca vai para log


class RequisicaoRecusadaPeloProvedor(ErroDoModelo):
    """400/404/422 do provedor: erro nosso (parâmetro ou schema), não indisponibilidade; não abre o circuito."""


# ---------- schema estrito ----------
def esquema_estrito(modelo: type[BaseModel]) -> dict[str, Any]:
    """Schema aceito pela saída estruturada: `additionalProperties: false` e `required` com TODAS as propriedades."""
    esquema = anthropic.transform_schema(modelo)

    def exigir_tudo(no: object) -> None:
        if isinstance(no, dict):
            if no.get("type") == "object" or "properties" in no:
                no["additionalProperties"] = False
                no["required"] = list(no.get("properties", {}))
            for valor in no.values():
                exigir_tudo(valor)
        elif isinstance(no, list):
            for item in no:
                exigir_tudo(item)

    exigir_tudo(esquema)
    return esquema


# ---------- custo ----------
@dataclass(frozen=True)
class Preco:
    """US$ por milhão de tokens."""

    entrada: Decimal
    saida: Decimal
    leitura_cache: Decimal
    escrita_cache: Decimal


def _preco(entrada: str, saida: str, leitura_cache: str) -> Preco:
    e = Decimal(entrada)
    return Preco(e, Decimal(saida), Decimal(leitura_cache), e * Decimal("1.25"))  # escrita de cache (5 min) = 1,25× entrada


PRECOS: dict[str, Preco] = {
    "claude-opus-5-5": _preco("4", "20", "0.20"),
}


def _custo_usd(preco: Preco, entrada: int, saida: int, escrita: int, leitura: int) -> Decimal:
    return (
        preco.entrada * entrada + preco.saida * saida + preco.escrita_cache * escrita + preco.leitura_cache * leitura
    ) / MILHAO


def custo_centavos(usage: BetaUsage, modelo: str, cotacao_usd_brl: Decimal) -> Decimal | None:
    """Custo em centavos de real (4 casas). Com fallback, soma cada iteração pelo preço do modelo que a serviu.

    Modelo sem preço na tabela → None (com aviso): melhor não registrar custo do que registrar um custo errado.
    """
    iteracoes = [i for i in (usage.iterations or []) if i.type in ("message", "fallback_message")]
    partes: list[tuple[str, int, int, int, int]] = []
    if iteracoes:
        for it in iteracoes:
            partes.append(
                (
                    str(getattr(it, "model", None) or modelo),
                    getattr(it, "input_tokens", 0),
                    getattr(it, "output_tokens", 0),
                    getattr(it, "cache_creation_input_tokens", 0) or 0,
                    getattr(it, "cache_read_input_tokens", 0) or 0,
                )
            )
    else:
        partes.append(
            (
                modelo,
                usage.input_tokens,
                usage.output_tokens,
                usage.cache_creation_input_tokens or 0,
                usage.cache_read_input_tokens or 0,
            )
        )
    total = Decimal(0)
    for nome, entrada, saida, escrita, leitura in partes:
        preco = PRECOS.get(nome)
        if preco is None:
            log.warning("modelo sem tabela de preço: custo não calculado", extra={"modelo": nome})
            return None
        total += _custo_usd(preco, entrada, saida, escrita, leitura)
    return (total * cotacao_usd_brl * 100).quantize(Decimal("0.0001"))


# ---------- circuit breaker ----------
class Circuito:
    """Abre após `limite` falhas seguidas; depois de `espera_s`, deixa passar UMA tentativa (meio-aberto)."""

    def __init__(self, limite: int = 5, espera_s: float = 30.0, relogio: Callable[[], float] = time.monotonic) -> None:
        self.limite = limite
        self.espera_s = espera_s
        self.relogio = relogio
        self.falhas = 0
        self.aberto_em: float | None = None
        self.em_teste = False

    @property
    def estado(self) -> Literal["fechado", "aberto", "meio-aberto"]:
        if self.aberto_em is None:
            return "fechado"
        return "meio-aberto" if self.relogio() - self.aberto_em >= self.espera_s else "aberto"

    def permitir(self) -> None:
        estado = self.estado
        if estado == "aberto" or (estado == "meio-aberto" and self.em_teste):
            raise ProvedorIndisponivel("circuito aberto")
        if estado == "meio-aberto":
            self.em_teste = True

    def sucesso(self) -> None:
        self.falhas, self.aberto_em, self.em_teste = 0, None, False

    def falha(self) -> None:
        self.falhas += 1
        self.em_teste = False
        if self.aberto_em is not None or self.falhas >= self.limite:
            if self.aberto_em is None:
                log.warning("circuito do provedor aberto", extra={"falhas": self.falhas})
            self.aberto_em = self.relogio()


# ---------- cliente ----------
class _Mensagens(Protocol):
    async def create(self, **kwargs: Any) -> BetaMessage: ...


class _Beta(Protocol):
    @property
    def messages(self) -> _Mensagens: ...


class ClienteAnthropic(Protocol):
    """O que usamos do `anthropic.AsyncAnthropic` (os testes injetam um falso)."""

    @property
    def beta(self) -> _Beta: ...


@dataclass(frozen=True)
class Resultado[T: BaseModel]:
    dados: T
    modelo: str
    stop_reason: str | None
    usage: BetaUsage
    custo_centavos: Decimal | None
    latencia_ms: float
    # `content` completo da resposta (blocos de raciocínio com assinatura inclusos). O Opus 5.5 confere o histórico:
    # ao acrescentar feedback, a resposta anterior volta EXATAMENTE como veio (nunca editada).
    conteudo: list[dict[str, Any]] = field(default_factory=list)
    consumo: Consumo | None = None


def _texto_final(conteudo: Sequence[Any]) -> str | None:
    """Primeiro bloco de texto depois do último bloco `fallback` (antes dele é a saída parcial de quem recusou)."""
    inicio = 0
    for i, bloco in enumerate(conteudo):
        if getattr(bloco, "type", None) == "fallback":
            inicio = i + 1
    for bloco in conteudo[inicio:]:
        if getattr(bloco, "type", None) == "text":
            return str(bloco.text)
    return None


class ClienteModelo:
    def __init__(self, config: Config, cliente: ClienteAnthropic | None = None, circuito: Circuito | None = None) -> None:
        self.modelo = config.ia_modelo
        self.esforco = config.ia_esforco
        self.cotacao = config.cotacao_usd_brl
        self.circuito = circuito or Circuito()
        self._cliente: ClienteAnthropic | anthropic.AsyncAnthropic | None = cliente
        if cliente is None and config.anthropic_api_key:
            self._cliente = anthropic.AsyncAnthropic(api_key=config.anthropic_api_key, timeout=TIMEOUT_MODELO_S, max_retries=1)

    @property
    def tem_chave(self) -> bool:
        return self._cliente is not None

    def parametros(
        self, esquema: type[BaseModel], sistema: str, mensagens: Iterable[BetaMessageParam], max_tokens: int
    ) -> dict[str, Any]:
        """Corpo da chamada. Público para os testes conferirem o que NÃO pode ir (thinking, temperature, tool_choice…)."""
        return {
            "model": self.modelo,
            "max_tokens": max_tokens,
            "betas": [BETA_FALLBACK],
            "fallbacks": "default",
            "output_config": {
                "effort": self.esforco,
                "format": {"type": "json_schema", "schema": esquema_estrito(esquema)},
            },
            # Prompt de sistema em cache (SPEC-006 R6): é o mesmo em todas as chamadas da mesma versão de prompt.
            "system": [{"type": "text", "text": sistema, "cache_control": {"type": "ephemeral"}}],
            "messages": list(mensagens),
        }

    async def gerar[T: BaseModel](
        self,
        esquema: type[T],
        sistema: str,
        mensagens: Iterable[BetaMessageParam],
        max_tokens: int = 4096,
        rotulos: Mapping[str, str] | None = None,
    ) -> Resultado[T]:
        """Uma chamada. `rotulos` (ex.: versão do prompt, execução) vão no log da chamada; nunca texto do usuário."""
        if self._cliente is None:
            raise SemChave("ANTHROPIC_API_KEY ausente")
        mensagens = list(mensagens)
        if mensagens and mensagens[-1].get("role") == "assistant":
            raise ValueError("prefill de assistant não é aceito pelo modelo")
        self.circuito.permitir()
        inicio = time.perf_counter()
        try:
            resposta = await self._cliente.beta.messages.create(**self.parametros(esquema, sistema, mensagens, max_tokens))
        except (anthropic.BadRequestError, anthropic.NotFoundError, anthropic.UnprocessableEntityError) as e:
            self.circuito.sucesso()  # o provedor respondeu: o erro é do pedido, não indisponibilidade
            log.error("provedor recusou a requisição", extra={"status": e.status_code})
            raise RequisicaoRecusadaPeloProvedor(f"status {e.status_code}") from None
        except anthropic.APIStatusError as e:  # 401, 403, 429, 5xx, 529
            self.circuito.falha()
            log.warning("provedor indisponível", extra={"status": e.status_code, "erro": type(e).__name__})
            raise ProvedorIndisponivel(f"status {e.status_code}") from None
        except anthropic.APIConnectionError as e:  # inclui APITimeoutError
            self.circuito.falha()
            log.warning("provedor indisponível", extra={"erro": type(e).__name__})
            raise ProvedorIndisponivel(type(e).__name__) from None
        except anthropic.APIError as e:  # resposta ilegível etc.: conta como falha (e libera o meio-aberto)
            self.circuito.falha()
            log.warning("provedor indisponível", extra={"erro": type(e).__name__})
            raise ProvedorIndisponivel(type(e).__name__) from None
        self.circuito.sucesso()
        latencia = (time.perf_counter() - inicio) * 1000
        custo = custo_centavos(resposta.usage, self.modelo, self.cotacao)
        extra = {
            "gen_ai.request.model": self.modelo,
            "gen_ai.response.model": str(resposta.model),
            "ia.esforco": self.esforco,
            "gen_ai.usage.input_tokens": resposta.usage.input_tokens,
            "gen_ai.usage.output_tokens": resposta.usage.output_tokens,
            "ia.custo.centavos": None if custo is None else str(custo),
            "ia.stop_reason": resposta.stop_reason,
            "ia.latencia_ms": round(latencia),
            **(rotulos or {}),
        }
        log.info("ia.modelo.chamada", extra=extra)
        consumo = Consumo(
            modelo=str(resposta.model),
            entrada=resposta.usage.input_tokens,
            saida=resposta.usage.output_tokens,
            cache_escrita=resposta.usage.cache_creation_input_tokens or 0,
            cache_leitura=resposta.usage.cache_read_input_tokens or 0,
            custo_centavos=custo,
            latencia_ms=latencia,
        )
        conteudo = [bloco.model_dump(mode="json", exclude_none=True) for bloco in resposta.content]
        try:
            return self._ler(esquema, resposta, custo, latencia, conteudo, consumo)
        except ErroDoModelo as e:
            e.consumo, e.conteudo = consumo, conteudo
            raise

    @staticmethod
    def _ler[T: BaseModel](
        esquema: type[T],
        resposta: BetaMessage,
        custo: Decimal | None,
        latencia: float,
        conteudo: list[dict[str, Any]],
        consumo: Consumo,
    ) -> Resultado[T]:
        # stop_reason ANTES do conteúdo (R16)
        if resposta.stop_reason == "refusal":
            categoria = resposta.stop_details.category if resposta.stop_details else None
            raise RecusaDoModelo(categoria)
        if resposta.stop_reason in ("max_tokens", "model_context_window_exceeded"):
            raise LimiteDeTokens(str(resposta.stop_reason))
        texto = _texto_final(resposta.content)
        if texto is None:
            raise SaidaInvalida("a resposta não tem bloco de texto", "")
        try:
            dados = esquema.model_validate_json(texto)
        except ValidationError as e:
            erro = e.json(include_url=False, include_input=False)
            raise SaidaInvalida(erro, texto) from None
        return Resultado(dados, str(resposta.model), resposta.stop_reason, resposta.usage, custo, latencia, conteudo, consumo)
