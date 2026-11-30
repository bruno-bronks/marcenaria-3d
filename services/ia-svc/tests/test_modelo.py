"""Cliente do modelo: parâmetros proibidos, stop_reason antes do conteúdo, custo, erros tipados e circuit breaker.

Só respostas gravadas: um cliente falso ou o transporte httpx do SDK interceptado pelo respx. Nada chama a API real.
"""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Any, Literal

import anthropic
import httpx2
import pytest
from anthropic.types.beta import BetaMessage, BetaUsage
from pydantic import BaseModel, Field

from ia_svc.config import Config
from ia_svc.modelo import (
    BETA_FALLBACK,
    Circuito,
    ClienteModelo,
    LimiteDeTokens,
    ProvedorIndisponivel,
    RecusaDoModelo,
    RequisicaoRecusadaPeloProvedor,
    SaidaInvalida,
    SemChave,
    custo_centavos,
    esquema_estrito,
)

SISTEMA = "Você projeta móveis planejados. Responda só no schema."
MSGS: list[Any] = [{"role": "user", "content": "balcão de 2 m com pia e 3 gavetas"}]


class Modulo(BaseModel):
    tipo: Literal["balcao", "aereo", "torre"]
    largura: int = Field(ge=200, le=3000)


class Proposta(BaseModel):
    modulos: list[Modulo]
    observacoes: str = ""
    avisos: list[str] = []


PROPOSTA_OK = {"modulos": [{"tipo": "balcao", "largura": 800}], "observacoes": "", "avisos": []}


def mensagem(
    conteudo: list[dict[str, Any]] | None = None,
    stop_reason: str = "end_turn",
    usage: dict[str, Any] | None = None,
    **extra: Any,
) -> BetaMessage:
    return BetaMessage.model_validate(
        {
            "id": "msg_gravada",
            "type": "message",
            "role": "assistant",
            "model": "claude-opus-5-5",
            "content": conteudo if conteudo is not None else [{"type": "text", "text": json.dumps(PROPOSTA_OK)}],
            "stop_reason": stop_reason,
            "stop_sequence": None,
            "usage": usage or {"input_tokens": 1000, "output_tokens": 500},
            **extra,
        }
    )


class Falso:
    """Imita `AsyncAnthropic().beta.messages`."""

    def __init__(self, *respostas: BetaMessage | Exception) -> None:
        self.respostas = list(respostas)
        self.chamadas: list[dict[str, Any]] = []
        self.beta = self
        self.messages = self

    async def create(self, **kwargs: Any) -> BetaMessage:
        self.chamadas.append(kwargs)
        r = self.respostas.pop(0) if len(self.respostas) > 1 else self.respostas[0]
        if isinstance(r, Exception):
            raise r
        return r


def _req() -> httpx2.Request:
    return httpx2.Request("POST", "https://api.anthropic.com/v1/messages")


def erro_status(cls: type[anthropic.APIStatusError], status: int) -> anthropic.APIStatusError:
    return cls("erro gravado", response=httpx2.Response(status, request=_req()), body=None)


# ---------- schema ----------
def test_esquema_estrito_em_todos_os_objetos() -> None:
    esquema = esquema_estrito(Proposta)
    objetos = [esquema, *esquema.get("$defs", {}).values()]
    assert len(objetos) == 2
    for obj in objetos:
        assert obj["additionalProperties"] is False
        assert sorted(obj["required"]) == sorted(obj["properties"])
    # restrições numéricas não suportadas pela saída estruturada viram descrição (transform_schema do SDK)
    largura = esquema["$defs"]["Modulo"]["properties"]["largura"]
    assert "minimum" not in largura
    assert "minimum: 200" in largura["description"]


# ---------- parâmetros ----------
async def test_parametros_da_chamada(config: Config) -> None:
    falso = Falso(mensagem())
    r = await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS, max_tokens=2000)
    assert r.dados == Proposta.model_validate(PROPOSTA_OK)
    (k,) = falso.chamadas
    assert k["model"] == "claude-opus-5-5"
    assert k["max_tokens"] == 2000
    assert k["betas"] == [BETA_FALLBACK]
    assert k["fallbacks"] == "default"
    assert k["output_config"]["effort"] == "low"
    assert k["output_config"]["format"] == {"type": "json_schema", "schema": esquema_estrito(Proposta)}
    assert k["system"] == [{"type": "text", "text": SISTEMA, "cache_control": {"type": "ephemeral"}}]
    assert k["messages"] == MSGS
    # o claude-opus-5-5 rejeita com 400:
    for proibido in ("thinking", "budget_tokens", "temperature", "tool_choice", "top_p", "top_k"):
        assert proibido not in k


async def test_prefill_de_assistant_recusado_antes_de_chamar(config: Config) -> None:
    falso = Falso(mensagem())
    with pytest.raises(ValueError, match="prefill"):
        await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, [*MSGS, {"role": "assistant", "content": "{"}])
    assert falso.chamadas == []


async def test_sem_chave(config_sem_chave: Config) -> None:
    cliente = ClienteModelo(config_sem_chave)
    assert not cliente.tem_chave
    with pytest.raises(SemChave):
        await cliente.gerar(Proposta, SISTEMA, MSGS)


class Gravador:
    """Transporte httpx2 (o do SDK) com resposta gravada: o SDK de verdade monta e envia o pedido, sem rede."""

    def __init__(self, resposta: httpx2.Response) -> None:
        self.resposta = resposta
        self.pedidos: list[httpx2.Request] = []

    def __call__(self, pedido: httpx2.Request) -> httpx2.Response:
        self.pedidos.append(pedido)
        return self.resposta

    def cliente(self) -> anthropic.AsyncAnthropic:
        return anthropic.AsyncAnthropic(
            api_key="chave-ficticia-de-teste", max_retries=0, http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(self))
        )


async def test_corpo_http_real_do_sdk(config: Config) -> None:
    """Pelo transporte do SDK de verdade: corpo, cabeçalho beta e ausência dos parâmetros proibidos."""
    gravador = Gravador(httpx2.Response(200, json=mensagem().model_dump(mode="json", exclude_none=True)))
    r = await ClienteModelo(config, gravador.cliente()).gerar(Proposta, SISTEMA, MSGS)
    assert r.dados.modulos[0].largura == 800
    (req,) = gravador.pedidos
    assert req.url.path == "/v1/messages"
    assert BETA_FALLBACK in req.headers["anthropic-beta"]
    corpo = json.loads(req.content)
    assert corpo["model"] == "claude-opus-5-5"
    assert corpo["fallbacks"] == "default"
    assert corpo["output_config"]["effort"] == "low"
    assert corpo["output_config"]["format"]["type"] == "json_schema"
    assert corpo["system"][0]["cache_control"] == {"type": "ephemeral"}
    for proibido in ("thinking", "temperature", "tool_choice", "top_p", "top_k"):
        assert proibido not in corpo


async def test_400_do_provedor_nao_abre_o_circuito(config: Config) -> None:
    erro = {"type": "error", "error": {"type": "invalid_request_error", "message": "x"}}
    cliente = ClienteModelo(config, Gravador(httpx2.Response(400, json=erro)).cliente())
    for _ in range(6):
        with pytest.raises(RequisicaoRecusadaPeloProvedor):
            await cliente.gerar(Proposta, SISTEMA, MSGS)
    assert cliente.circuito.estado == "fechado"


async def test_529_sobrecarregado_pelo_sdk_conta_falha(config: Config) -> None:
    erro = {"type": "error", "error": {"type": "overloaded_error", "message": "x"}}
    cliente = ClienteModelo(config, Gravador(httpx2.Response(529, json=erro)).cliente())
    with pytest.raises(ProvedorIndisponivel):
        await cliente.gerar(Proposta, SISTEMA, MSGS)
    assert cliente.circuito.falhas == 1


def test_cliente_padrao_com_timeout_curto_e_sem_chave_em_repr(config: Config) -> None:
    cliente = ClienteModelo(config)
    assert cliente.tem_chave
    sdk = cliente._cliente
    assert isinstance(sdk, anthropic.AsyncAnthropic)
    assert sdk.max_retries == 1
    assert "chave-ficticia" not in repr(config)


# ---------- stop_reason antes do conteúdo ----------
async def test_recusa_com_categoria(config: Config) -> None:
    falso = Falso(mensagem([], stop_reason="refusal", stop_details={"type": "refusal", "category": "cyber"}))
    with pytest.raises(RecusaDoModelo) as e:
        await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS)
    assert e.value.categoria == "cyber"


async def test_recusa_sem_detalhes(config: Config) -> None:
    falso = Falso(mensagem([{"type": "text", "text": json.dumps(PROPOSTA_OK)}], stop_reason="refusal"))
    with pytest.raises(RecusaDoModelo) as e:  # mesmo com texto válido: a recusa vence
        await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS)
    assert e.value.categoria is None


@pytest.mark.parametrize("motivo", ["max_tokens", "model_context_window_exceeded"])
async def test_saida_cortada(config: Config, motivo: str) -> None:
    falso = Falso(mensagem([{"type": "text", "text": '{"modulos": [{"tipo": "bal'}], stop_reason=motivo))
    with pytest.raises(LimiteDeTokens):
        await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS)


async def test_json_invalido_vai_para_o_reparo_com_o_erro(config: Config) -> None:
    ruim = {"modulos": [{"tipo": "geladeira", "largura": 800}]}  # T-SPEC-006-02
    falso = Falso(mensagem([{"type": "text", "text": json.dumps(ruim)}]))
    with pytest.raises(SaidaInvalida) as e:
        await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS)
    assert "geladeira" not in e.value.erro  # o erro de validação não ecoa a entrada
    assert "tipo" in e.value.erro
    assert "geladeira" in e.value.texto


async def test_texto_que_nao_e_json(config: Config) -> None:
    falso = Falso(mensagem([{"type": "text", "text": "Claro! Aqui está:"}]))
    with pytest.raises(SaidaInvalida):
        await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS)


async def test_sem_bloco_de_texto(config: Config) -> None:
    falso = Falso(mensagem([{"type": "thinking", "thinking": "...", "signature": "s"}]))
    with pytest.raises(SaidaInvalida):
        await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS)


async def test_ignora_raciocinio_e_le_o_primeiro_texto(config: Config) -> None:
    falso = Falso(
        mensagem(
            [
                {"type": "thinking", "thinking": "pensando", "signature": "s"},
                {"type": "text", "text": json.dumps(PROPOSTA_OK)},
                {"type": "text", "text": "lixo"},
            ]
        )
    )
    r = await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS)
    assert len(r.dados.modulos) == 1


async def test_fallback_le_o_texto_depois_do_ultimo_bloco_fallback(config: Config) -> None:
    falso = Falso(
        mensagem(
            [
                {"type": "text", "text": '{"modulos": ['},  # parcial do modelo que recusou
                {
                    "type": "fallback",
                    "from": {"model": "claude-opus-5-5"},
                    "to": {"model": "claude-opus-4-8"},
                    "trigger": {"type": "refusal"},
                },
                {"type": "text", "text": json.dumps(PROPOSTA_OK)},
            ],
            model="claude-opus-4-8",
        )
    )
    r = await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS)
    assert r.modelo == "claude-opus-4-8"
    assert r.dados.modulos[0].tipo == "balcao"


# ---------- custo ----------
def usage(**kw: Any) -> BetaUsage:
    return BetaUsage.model_validate({"input_tokens": 0, "output_tokens": 0, **kw})


def test_custo_opus_5_5() -> None:
    # 1M entrada (US$ 4) + 1M saída (US$ 20) + 1M escrita de cache (US$ 5) + 1M leitura (US$ 0,20) = US$ 29,20
    u = usage(input_tokens=10**6, output_tokens=10**6, cache_creation_input_tokens=10**6, cache_read_input_tokens=10**6)
    assert custo_centavos(u, "claude-opus-5-5", Decimal("5.80")) == Decimal("16936.0000")


def test_custo_tipico_de_uma_geracao() -> None:
    u = usage(input_tokens=3000, output_tokens=2500, cache_read_input_tokens=8000)
    # (3000×4 + 2500×20 + 8000×0,2) / 1e6 = US$ 0,0636 → R$ 0,36888 → 36,888 centavos
    assert custo_centavos(u, "claude-opus-5-5", Decimal("5.80")) == Decimal("36.8880")


def test_custo_sem_cache_informado() -> None:
    assert custo_centavos(usage(input_tokens=10**6), "claude-opus-5-5", Decimal(1)) == Decimal("400.0000")


def test_modelo_desconhecido_sem_custo(caplog: pytest.LogCaptureFixture) -> None:
    assert custo_centavos(usage(input_tokens=10), "modelo-desconhecido", Decimal("5.8")) is None
    assert "sem tabela de preço" in caplog.text


def test_custo_por_iteracao_no_fallback() -> None:
    u = usage(
        input_tokens=2000,
        output_tokens=1000,
        iterations=[
            {
                "type": "message",
                "model": "claude-opus-5-5",
                "input_tokens": 10**6,
                "output_tokens": 0,
                "cache_creation_input_tokens": 0,
                "cache_read_input_tokens": 0,
            },
            {
                "type": "fallback_message",
                "model": "claude-opus-5-5",
                "input_tokens": 0,
                "output_tokens": 10**6,
                "cache_creation_input_tokens": 0,
                "cache_read_input_tokens": 0,
            },
        ],
    )
    assert custo_centavos(u, "claude-opus-5-5", Decimal(1)) == Decimal("2400.0000")
    u2 = usage(
        iterations=[
            {
                "type": "fallback_message",
                "model": "claude-opus-4-8",
                "input_tokens": 1,
                "output_tokens": 1,
                "cache_creation_input_tokens": 0,
                "cache_read_input_tokens": 0,
            }
        ]
    )
    assert custo_centavos(u2, "claude-opus-5-5", Decimal(1)) is None


async def test_resultado_traz_custo(config: Config) -> None:
    falso = Falso(mensagem(usage={"input_tokens": 1000, "output_tokens": 500}))
    r = await ClienteModelo(config, falso).gerar(Proposta, SISTEMA, MSGS)
    # (1000×4 + 500×20)/1e6 = US$ 0,014 × 5,80 × 100
    assert r.custo_centavos == Decimal("8.1200")
    assert r.stop_reason == "end_turn"


# ---------- erros tipados e circuit breaker ----------
@pytest.mark.parametrize(
    "erro",
    [
        erro_status(anthropic.RateLimitError, 429),
        erro_status(anthropic.InternalServerError, 500),
        erro_status(anthropic.AuthenticationError, 401),
        erro_status(anthropic.APIStatusError, 529),
        anthropic.APIConnectionError(request=_req()),
        anthropic.APITimeoutError(request=_req()),
        anthropic.APIResponseValidationError(httpx2.Response(200, request=_req()), body=None),
    ],
    ids=lambda e: type(e).__name__,
)
async def test_erros_do_sdk_viram_provedor_indisponivel(config: Config, erro: Exception) -> None:
    with pytest.raises(ProvedorIndisponivel):
        await ClienteModelo(config, Falso(erro)).gerar(Proposta, SISTEMA, MSGS)


class Relogio:
    def __init__(self) -> None:
        self.t = 0.0

    def __call__(self) -> float:
        return self.t


async def test_circuito_abre_apos_5_falhas_e_responde_sem_chamar(config: Config) -> None:
    relogio = Relogio()
    falso = Falso(anthropic.APIConnectionError(request=_req()))
    cliente = ClienteModelo(config, falso, Circuito(relogio=relogio))
    for _ in range(5):
        with pytest.raises(ProvedorIndisponivel):
            await cliente.gerar(Proposta, SISTEMA, MSGS)
    assert cliente.circuito.estado == "aberto"
    with pytest.raises(ProvedorIndisponivel, match="circuito"):  # T-SPEC-006-04: sem esperar o provedor
        await cliente.gerar(Proposta, SISTEMA, MSGS)
    assert len(falso.chamadas) == 5


async def test_meio_aberto_uma_tentativa_e_fecha_no_sucesso(config: Config) -> None:
    relogio = Relogio()
    falso = Falso(*[anthropic.APIConnectionError(request=_req())] * 5, mensagem())
    cliente = ClienteModelo(config, falso, Circuito(relogio=relogio))
    for _ in range(5):
        with pytest.raises(ProvedorIndisponivel):
            await cliente.gerar(Proposta, SISTEMA, MSGS)
    relogio.t += 30
    assert cliente.circuito.estado == "meio-aberto"
    await cliente.gerar(Proposta, SISTEMA, MSGS)
    assert cliente.circuito.estado == "fechado"
    assert cliente.circuito.falhas == 0


async def test_meio_aberto_falha_reabre(config: Config) -> None:
    relogio = Relogio()
    cliente = ClienteModelo(config, Falso(anthropic.APIConnectionError(request=_req())), Circuito(relogio=relogio))
    for _ in range(5):
        with pytest.raises(ProvedorIndisponivel):
            await cliente.gerar(Proposta, SISTEMA, MSGS)
    relogio.t += 31
    with pytest.raises(ProvedorIndisponivel):
        await cliente.gerar(Proposta, SISTEMA, MSGS)
    assert cliente.circuito.estado == "aberto"  # reabriu agora: mais 30 s


def test_meio_aberto_deixa_passar_so_uma() -> None:
    relogio = Relogio()
    c = Circuito(limite=1, relogio=relogio)
    c.falha()
    relogio.t = 30
    c.permitir()
    with pytest.raises(ProvedorIndisponivel):
        c.permitir()


async def test_sucesso_zera_falhas_seguidas(config: Config) -> None:
    erro = anthropic.APIConnectionError(request=_req())
    falso = Falso(erro, erro, erro, erro, mensagem(), erro)
    cliente = ClienteModelo(config, falso)
    for _ in range(4):
        with pytest.raises(ProvedorIndisponivel):
            await cliente.gerar(Proposta, SISTEMA, MSGS)
    await cliente.gerar(Proposta, SISTEMA, MSGS)
    with pytest.raises(ProvedorIndisponivel):
        await cliente.gerar(Proposta, SISTEMA, MSGS)
    assert cliente.circuito.estado == "fechado"


async def test_recusa_nao_conta_como_falha(config: Config) -> None:
    cliente = ClienteModelo(config, Falso(mensagem([], stop_reason="refusal")))
    for _ in range(6):
        with pytest.raises(RecusaDoModelo):
            await cliente.gerar(Proposta, SISTEMA, MSGS)
    assert cliente.circuito.estado == "fechado"
