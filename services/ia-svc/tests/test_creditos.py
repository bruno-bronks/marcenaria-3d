"""Cliente de créditos (projeto-svc), contra o contrato das rotas /v1/creditos-ia e /interno/creditos-ia/consumos."""

from __future__ import annotations

import json
import uuid

import httpx
import pytest
import respx

from ia_svc.creditos import (
    CUSTO_CREDITOS,
    MENOR_CONSUMO,
    TIMEOUT_S,
    ClienteCreditos,
    CreditosIndisponiveis,
    NaoAutenticadoNoProjeto,
    PlanoExpirado,
    SemCreditos,
    SemPermissao,
)

from .conftest import PROJETO_SVC

TOKEN = "Bearer eyJ.token.do.usuario"
EXEC = uuid.UUID("0b6f3a4e-9d2c-4c1b-8a7e-5f4d3c2b1a09")
SALDO = {"plano": "prata", "limite": 3, "usados": 1, "restantes": 2, "renovaEm": "2026-12-01T03:00:00.000Z"}


@pytest.fixture
def cliente() -> ClienteCreditos:
    return ClienteCreditos(PROJETO_SVC, httpx.AsyncClient())


def test_tabela_de_consumo_igual_ao_core() -> None:
    # CUSTO_IA_DECIMOS do @esquadro/core (SPEC-006 R6 v1.8): toda ação vale 10 décimos = 1 consulta
    assert CUSTO_CREDITOS == {"geracao": 1.0, "revisao": 1.0, "pergunta": 1.0, "sugestao": 1.0, "rascunho": 1.0}
    assert MENOR_CONSUMO == 1.0
    assert TIMEOUT_S <= 5


async def test_saldo_repassa_o_token_do_usuario(respx_mock: respx.MockRouter, cliente: ClienteCreditos) -> None:
    rota = respx_mock.get(f"{PROJETO_SVC}/v1/creditos-ia").mock(return_value=httpx.Response(200, json=SALDO))
    s = await cliente.saldo(TOKEN)
    assert s.plano == "prata"
    assert s.restantes == 2
    assert rota.calls.last.request.headers["authorization"] == TOKEN


@pytest.mark.parametrize(
    "resposta",
    [
        httpx.Response(500),
        httpx.Response(200, text="não é json"),
        httpx.Response(200, json={**SALDO, "plano": "secreto"}),
        httpx.Response(200, json={**SALDO, "plano": "oficina"}),  # ids antigos não fazem parte do contrato 1.27.0
        httpx.Response(200, json={**SALDO, "restantes": -1}),
    ],
)
async def test_saldo_fora_do_contrato(respx_mock: respx.MockRouter, cliente: ClienteCreditos, resposta: httpx.Response) -> None:
    respx_mock.get(f"{PROJETO_SVC}/v1/creditos-ia").mock(return_value=resposta)
    with pytest.raises(CreditosIndisponiveis):
        await cliente.saldo(TOKEN)


async def test_saldo_401_e_403(respx_mock: respx.MockRouter, cliente: ClienteCreditos) -> None:
    rota = respx_mock.get(f"{PROJETO_SVC}/v1/creditos-ia").mock(return_value=httpx.Response(401))
    with pytest.raises(NaoAutenticadoNoProjeto):
        await cliente.saldo(TOKEN)
    rota.mock(return_value=httpx.Response(403))
    with pytest.raises(SemPermissao):
        await cliente.saldo(TOKEN)


async def test_rede_e_timeout(respx_mock: respx.MockRouter, cliente: ClienteCreditos) -> None:
    respx_mock.get(f"{PROJETO_SVC}/v1/creditos-ia").mock(side_effect=httpx.ReadTimeout("lento"))
    with pytest.raises(CreditosIndisponiveis):
        await cliente.saldo(TOKEN)


@pytest.mark.parametrize("status", [201, 200])  # 201 debitado, 200 execução repetida (idempotente)
async def test_debitar(respx_mock: respx.MockRouter, cliente: ClienteCreditos, status: int) -> None:
    rota = respx_mock.post(f"{PROJETO_SVC}/interno/creditos-ia/consumos").mock(
        return_value=httpx.Response(status, json={"restantes": 4})
    )
    assert await cliente.debitar(TOKEN, EXEC, "geracao") == 4.0
    req = rota.calls.last.request
    assert json.loads(req.content) == {"execucaoId": str(EXEC), "tipo": "geracao"}
    assert req.headers["authorization"] == TOKEN


async def test_debitar_sem_creditos(respx_mock: respx.MockRouter, cliente: ClienteCreditos) -> None:
    corpo = {
        "type": "https://esquadro.app/erros/IA_LIMITE_PLANO",
        "title": "x",
        "status": 429,
        "codigo": "IA_LIMITE_PLANO",
        "detail": "As consultas renovam em 01/12/2026.",
    }
    respx_mock.post(f"{PROJETO_SVC}/interno/creditos-ia/consumos").mock(return_value=httpx.Response(429, json=corpo))
    with pytest.raises(SemCreditos) as e:
        await cliente.debitar(TOKEN, EXEC, "pergunta")
    assert e.value.detalhe == "As consultas renovam em 01/12/2026."


async def test_saldo_sem_plano(respx_mock: respx.MockRouter, cliente: ClienteCreditos) -> None:
    sem_plano = {**SALDO, "plano": None, "limite": 0, "usados": 0, "restantes": 0}
    respx_mock.get(f"{PROJETO_SVC}/v1/creditos-ia").mock(return_value=httpx.Response(200, json=sem_plano))
    s = await cliente.saldo(TOKEN)
    assert s.plano is None
    assert s.limite == 0


async def test_debitar_plano_expirado(respx_mock: respx.MockRouter, cliente: ClienteCreditos) -> None:
    corpo = {"codigo": "PLANO_EXPIRADO", "status": 402, "detail": "Seu teste acabou. Assine um plano para continuar usando a IA."}
    respx_mock.post(f"{PROJETO_SVC}/interno/creditos-ia/consumos").mock(return_value=httpx.Response(402, json=corpo))
    with pytest.raises(PlanoExpirado) as e:
        await cliente.debitar(TOKEN, EXEC, "geracao")
    assert e.value.detalhe == "Seu teste acabou. Assine um plano para continuar usando a IA."


async def test_debitar_429_sem_corpo(respx_mock: respx.MockRouter, cliente: ClienteCreditos) -> None:
    respx_mock.post(f"{PROJETO_SVC}/interno/creditos-ia/consumos").mock(return_value=httpx.Response(429, text="x"))
    with pytest.raises(SemCreditos) as e:
        await cliente.debitar(TOKEN, EXEC, "revisao")
    assert e.value.detalhe is None


@pytest.mark.parametrize(
    "resposta",
    [
        httpx.Response(500),
        httpx.Response(201, json={}),
        httpx.Response(201, json={"restantes": "4"}),
        httpx.Response(201, json={"restantes": True}),
        httpx.Response(201, text="x"),
    ],
)
async def test_debitar_fora_do_contrato(respx_mock: respx.MockRouter, cliente: ClienteCreditos, resposta: httpx.Response) -> None:
    respx_mock.post(f"{PROJETO_SVC}/interno/creditos-ia/consumos").mock(return_value=resposta)
    with pytest.raises(CreditosIndisponiveis):
        await cliente.debitar(TOKEN, EXEC, "geracao")


async def test_debitar_papel_sem_permissao(respx_mock: respx.MockRouter, cliente: ClienteCreditos) -> None:
    respx_mock.post(f"{PROJETO_SVC}/interno/creditos-ia/consumos").mock(return_value=httpx.Response(403))
    with pytest.raises(SemPermissao):
        await cliente.debitar(TOKEN, EXEC, "geracao")


@pytest.mark.parametrize("status", [204, 200, 404])
async def test_estornar(respx_mock: respx.MockRouter, cliente: ClienteCreditos, status: int) -> None:
    rota = respx_mock.delete(f"{PROJETO_SVC}/interno/creditos-ia/consumos/{EXEC}").mock(return_value=httpx.Response(status))
    await cliente.estornar(TOKEN, EXEC)
    assert rota.calls.last.request.headers["authorization"] == TOKEN


async def test_estornar_falha(respx_mock: respx.MockRouter, cliente: ClienteCreditos) -> None:
    respx_mock.delete(f"{PROJETO_SVC}/interno/creditos-ia/consumos/{EXEC}").mock(return_value=httpx.Response(503))
    with pytest.raises(CreditosIndisponiveis):
        await cliente.estornar(TOKEN, EXEC)
