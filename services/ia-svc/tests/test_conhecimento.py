"""Cliente da rota interna `POST /interno/conhecimento/buscar` (ADR-0024 §5): contrato, recusas e indisponibilidade."""

from __future__ import annotations

import json
import logging
from typing import Any

import httpx
import pytest
import respx

from ia_svc.conhecimento import BuscaIndisponivel, BuscaRecusada, ClienteConhecimento

from .conftest import PROJETO_SVC
from .falsos_perguntar import DOC, fonte, fontes_padrao

URL = f"{PROJETO_SVC}/interno/conhecimento/buscar"


async def _buscar(pergunta: str = "Qual a carga? Cliente Fulano") -> Any:
    async with httpx.AsyncClient() as http:
        return await ClienteConhecimento(PROJETO_SVC, http).buscar("Bearer t", pergunta)


async def test_busca_ok_com_token_e_log_sem_texto(respx_mock: respx.MockRouter, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="ia_svc")
    rota = respx_mock.post(URL).mock(
        return_value=httpx.Response(200, json={"fontes": [{**f, "novo": 1} for f in fontes_padrao()], "outro": True})
    )
    fontes = await _buscar()
    assert [f.tipo for f in fontes] == ["ficha-tecnica", "boas-praticas", "catalogo", "ficha-tecnica"]
    assert str(fontes[0].documentoId) == DOC
    (chamada,) = rota.calls
    assert chamada.request.headers["authorization"] == "Bearer t"
    assert json.loads(chamada.request.content) == {"pergunta": "Qual a carga? Cliente Fulano"}
    (registro,) = [r for r in caplog.records if r.getMessage() == "ia.rag.recuperar"]
    assert registro.__dict__["ia.rag.fontes"] == 4
    assert registro.__dict__["ia.rag.fichas"] == 2
    assert "Fulano" not in caplog.text + json.dumps([r.__dict__ for r in caplog.records], default=str)
    assert "35 kg" not in json.dumps([r.__dict__ for r in caplog.records], default=str)


@pytest.mark.parametrize("status", [401, 403])
async def test_recusa(respx_mock: respx.MockRouter, status: int) -> None:
    respx_mock.post(URL).mock(return_value=httpx.Response(status))
    with pytest.raises(BuscaRecusada) as e:
        await _buscar()
    assert e.value.status == status


@pytest.mark.parametrize(
    "resposta",
    [
        httpx.Response(500),
        httpx.Response(422, json={"codigo": "REQUISICAO_INVALIDA"}),
        httpx.Response(200, content=b"nao e json"),
        httpx.Response(200, json={"fontes": [fonte(tipo="ficha-tecnica", documentoId="nao-uuid")]}),
        httpx.Response(200, json={"fontes": [{**fonte(), "tipo": "outro"}]}),
        httpx.Response(200, json={"fontes": [fonte()] * 18}),
        httpx.Response(200, json={}),
    ],
    ids=["500", "422", "json", "uuid", "tipo", "18-fontes", "sem-fontes"],
)
async def test_indisponivel(respx_mock: respx.MockRouter, resposta: httpx.Response) -> None:
    respx_mock.post(URL).mock(return_value=resposta)
    with pytest.raises(BuscaIndisponivel):
        await _buscar()


async def test_rede_fora(respx_mock: respx.MockRouter) -> None:
    respx_mock.post(URL).mock(side_effect=httpx.ConnectTimeout("x"))
    with pytest.raises(BuscaIndisponivel):
        await _buscar()
