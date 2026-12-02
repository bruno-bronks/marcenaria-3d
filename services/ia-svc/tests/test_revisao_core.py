"""Cliente de `POST {UPSTREAM_PRODUCAO}/interno/engenharia/revisar` (R18, R19) pelo respx: corpo, token do usuário e
respostas fora do contrato (inclusive achado de regra incoerente com o pedido, que quebraria a Z39)."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
import respx

from ia_svc.esquemas import Ambiente, ModuloProjeto
from ia_svc.revisao_core import ClienteRevisao, RevisaoIndisponivel, RevisaoRecusada, corpo_revisao

from .falsos import AMBIENTE
from .falsos_revisao import achado_regra, mapa_ref, modulo_projeto, projeto_cozinha, resumo_corte, troca_sugerida

PRODUCAO = "http://producao-svc.teste"
URL = f"{PRODUCAO}/interno/engenharia/revisar"
AUTH = "Bearer token-do-usuario"


def _modulos() -> list[ModuloProjeto]:
    return [ModuloProjeto.model_validate(m) for m in projeto_cozinha()]


async def _revisar(settings: dict[str, Any] | None = None) -> Any:
    async with httpx.AsyncClient() as http:
        return await ClienteRevisao(PRODUCAO, http).revisar(AUTH, Ambiente.model_validate(AMBIENTE), _modulos(), settings)


async def test_sucesso_corpo_e_token(respx_mock: respx.MockRouter) -> None:
    corpo = {
        "achados": [achado_regra(), achado_regra("REV_CHAPA_OCIOSA", None, "baixa", "aproveitamento", None, novo="ignorado")],
        "resumo": resumo_corte(extra=1),
    }
    rota = respx_mock.post(URL).mock(return_value=httpx.Response(200, json=corpo))
    r = await _revisar({"kerf": 4, "sheetL": 2750})
    assert [a.codigo for a in r.achados] == ["REV_ALTURA_BANCADA", "REV_CHAPA_OCIOSA"]
    assert r.resumo.aproveitamento[0].ocupacao == 0.71
    (chamada,) = rota.calls
    assert chamada.request.headers["authorization"] == AUTH
    enviado = json.loads(chamada.request.content)
    assert set(enviado) == {"ambiente", "modulos", "settings"}
    assert enviado["settings"] == {"kerf": 4, "sheetL": 2750}
    assert enviado["modulos"][0]["id"] == "m1"
    assert enviado["modulos"][0]["slide"] == "FGV-TEL-45"
    assert len(enviado["modulos"]) == 3


def test_corpo_sem_settings_e_sem_campos_nulos() -> None:
    mod = ModuloProjeto.model_validate({k: v for k, v in modulo_projeto().items() if k not in ("uso", "s32", "ov")})
    corpo = corpo_revisao(Ambiente.model_validate(AMBIENTE), [mod], None)
    assert "settings" not in corpo
    modulos = corpo["modulos"]
    assert isinstance(modulos, list)
    assert "uso" not in modulos[0]
    assert None not in modulos[0].values()


@pytest.mark.parametrize(
    "resposta",
    [
        httpx.Response(503, json={"codigo": "SERVICO_INDISPONIVEL"}),
        httpx.Response(200, content=b"nao e json"),
        httpx.Response(200, json={"achados": []}),
        httpx.Response(200, json={"achados": [{**achado_regra(), "severidade": "critica"}], "resumo": resumo_corte()}),
        httpx.Response(200, json={"achados": [{**achado_regra(), "origem": "ia"}], "resumo": resumo_corte()}),
        httpx.Response(200, json={"achados": [achado_regra(modulo=3)], "resumo": resumo_corte()}),
        httpx.Response(200, json={"achados": [achado_regra(), achado_regra()], "resumo": resumo_corte()}),
        httpx.Response(200, json={"achados": [achado_regra(troca=troca_sugerida(substitutos=[]))], "resumo": resumo_corte()}),
        httpx.Response(
            200, json={"achados": [achado_regra(troca={**troca_sugerida(), "campo": "ov"})], "resumo": resumo_corte()}
        ),
        httpx.Response(
            200,
            json={
                "achados": [achado_regra(troca=troca_sugerida(substitutos=[f"S-{i}" for i in range(6)]))],
                "resumo": resumo_corte(),
            },
        ),
        httpx.Response(
            200,
            json={
                "achados": [],
                "resumo": resumo_corte(),
                "compatibilidade": [mapa_ref(exige=[{"tipo": "espessura_porta", "min": 20, "max": 18}])],
            },
        ),
        httpx.Response(
            200,
            json={
                "achados": [],
                "resumo": resumo_corte(),
                "compatibilidade": [mapa_ref(exige=[{"tipo": "comprimentos_corredica"}])],
            },
        ),
        httpx.Response(200, json={"achados": [], "resumo": resumo_corte(), "compatibilidade": [mapa_ref() for _ in range(101)]}),
        httpx.Response(200, json={"achados": [], "resumo": resumo_corte(), "compatibilidade": [mapa_ref(nome="x" * 201)]}),
    ],
    ids=[
        "503",
        "nao-json",
        "sem-resumo",
        "severidade",
        "origem-ia",
        "modulo-inexistente",
        "id-repetido",
        "troca-sem-substitutos",
        "troca-campo",
        "troca-6-substitutos",
        "mapa-faixa",
        "mapa-sem-valores",
        "mapa-101",
        "mapa-nome",
    ],
)
async def test_respostas_fora_do_contrato(respx_mock: respx.MockRouter, resposta: httpx.Response) -> None:
    respx_mock.post(URL).mock(return_value=resposta)
    with pytest.raises(RevisaoIndisponivel):
        await _revisar()


async def test_timeout(respx_mock: respx.MockRouter) -> None:
    respx_mock.post(URL).mock(side_effect=httpx.ReadTimeout("lento"))
    with pytest.raises(RevisaoIndisponivel, match="ReadTimeout"):
        await _revisar()


VIOLACAO = {"modulo": 1, "moduloId": "m2", "codigo": "MODULO_PARAMETRO_INVALIDO", "mensagem": "Gaveta rasa.", "campo": "d"}


@pytest.mark.parametrize(
    ("resposta", "status", "codigo", "violacoes"),
    [
        (httpx.Response(401), 401, "NAO_AUTENTICADO", []),
        (httpx.Response(403), 403, "SEM_PERMISSAO", []),
        (httpx.Response(413), 413, "CORPO_GRANDE_DEMAIS", []),
        (
            httpx.Response(
                422, json={"codigo": "MODULO_INVALIDO", "violacoes": [VIOLACAO, {"codigo": 1}, "x", {**VIOLACAO, "modulo": "1"}]}
            ),
            422,
            "MODULO_INVALIDO",
            [VIOLACAO, {**VIOLACAO, "modulo": None}],
        ),
        (httpx.Response(422, json={"codigo": "PROJETO_NAO_PROCESSAVEL"}), 422, "PROJETO_NAO_PROCESSAVEL", []),
        (httpx.Response(422, json={"codigo": "OUTRO"}), 422, "REQUISICAO_INVALIDA", []),
        (httpx.Response(422, json=["lista"]), 422, "REQUISICAO_INVALIDA", []),
        (httpx.Response(422, content=b"<html>"), 422, "REQUISICAO_INVALIDA", []),
    ],
    ids=["401", "403", "413", "modulo-invalido", "nao-processavel", "codigo-desconhecido", "lista", "nao-json"],
)
async def test_recusas_do_core(
    respx_mock: respx.MockRouter, resposta: httpx.Response, status: int, codigo: str, violacoes: list[Any]
) -> None:
    respx_mock.post(URL).mock(return_value=resposta)
    with pytest.raises(RevisaoRecusada) as e:
        await _revisar()
    assert (e.value.status, e.value.codigo, e.value.violacoes) == (status, codigo, violacoes)


async def test_posicao_negativa_e_fracionaria_aceita(respx_mock: respx.MockRouter) -> None:
    mod = ModuloProjeto.model_validate(modulo_projeto(x=-120, z=10.5, rot=90))
    assert (mod.x, mod.z) == (-120, 10.5)
    corpo = corpo_revisao(Ambiente.model_validate(AMBIENTE), [mod], None)
    assert corpo["modulos"][0]["x"] == -120  # type: ignore[index]


# ---------- F5.4: troca nos achados de regra e mapa de compatibilidade (R22, R24) ----------
async def test_troca_e_mapa_lidos_da_resposta(respx_mock: respx.MockRouter) -> None:
    troca = troca_sugerida(substitutos=["FGV-DOB35-AMT", "MDF 18/BR"], motivo="cadastrado")  # ref do catálogo com espaço e barra
    corpo = {
        "achados": [
            achado_regra("REV_REQUISITO_FERRAGEM", 0, "alta", "ferragens", id="REV_REQUISITO_FERRAGEM:m1:BLM-CLIP", troca=troca)
        ],
        "resumo": resumo_corte(),
        "compatibilidade": [
            mapa_ref(novo="ignorado"),
            mapa_ref(
                "FGV-TEL-45",
                substitutos=[],
                incompativelCom=[],
                exige=[{"tipo": "comprimentos_corredica", "valores": [300, 400, 500], "nota": "fabricante só tem esses"}],
            ),
        ],
    }
    respx_mock.post(URL).mock(return_value=httpx.Response(200, json=corpo))
    r = await _revisar()
    (a,) = r.achados
    assert a.troca is not None
    assert a.troca.model_dump(mode="json") == troca
    assert [m.ref for m in r.compatibilidade] == ["BLM-CLIP", "FGV-TEL-45"]
    assert r.compatibilidade[0].substitutos[0].nota == "mesma furação"
    assert r.compatibilidade[0].exige[0].min == 16
    assert r.compatibilidade[1].exige[0].valores == [300, 400, 500]


async def test_producao_anterior_sem_mapa_vale_lista_vazia(respx_mock: respx.MockRouter) -> None:
    respx_mock.post(URL).mock(return_value=httpx.Response(200, json={"achados": [achado_regra()], "resumo": resumo_corte()}))
    r = await _revisar()
    assert r.compatibilidade == []
    assert r.achados[0].troca is None
