"""Cliente de `/interno/engenharia/validar` (SPEC-006 R3, R17) e política geométrica (dentro do ambiente, sem sobreposição)."""

from __future__ import annotations

import json

import httpx
import pytest
import respx

from ia_svc.esquemas import Ambiente, ModuloIa, ModuloProposto
from ia_svc.geometria import caixa, verificar_layout
from ia_svc.validacao_core import ClienteValidacao, ValidacaoIndisponivel

from .falsos import AMBIENTE, cozinha, modulo

PRODUCAO = "http://producao-svc.teste"
URL = f"{PRODUCAO}/interno/engenharia/validar"
AUTH = "Bearer token-do-usuario"
RESPOSTA = {
    "valido": True,
    "violacoes": [],
    "avisosEstruturais": [],
    "resumo": {"modulos": 5, "pecas": 40, "chapas": 3, "temSobra": False, "totalCentavos": 100},
}


def ambiente(**kw: int | bool) -> Ambiente:
    return Ambiente.model_validate({**AMBIENTE, **kw})


def modulos(*dados: dict[str, object]) -> list[ModuloIa]:
    return [ModuloIa.model_validate(d) for d in dados]


async def test_envia_token_do_usuario_ambiente_e_ids_por_indice(respx_mock: respx.MockRouter) -> None:
    rota = respx_mock.post(URL).mock(return_value=httpx.Response(200, json=RESPOSTA))
    async with httpx.AsyncClient() as http:
        r = await ClienteValidacao(PRODUCAO, http).validar(AUTH, ambiente(), modulos(*cozinha()))
    assert r.valido
    pedido = rota.calls.last.request
    assert pedido.headers["authorization"] == AUTH
    corpo = json.loads(pedido.content)
    assert corpo["ambiente"] == AMBIENTE
    assert [m["id"] for m in corpo["modulos"]] == ["ia-0", "ia-1", "ia-2", "ia-3", "ia-4"]
    assert corpo["modulos"][0]["type"] == "balcao"
    assert set(corpo) == {"ambiente", "modulos"}


@pytest.mark.parametrize(
    "falha",
    [
        httpx.Response(503, json={"codigo": "SERVICO_INDISPONIVEL"}),
        httpx.Response(401),
        httpx.Response(422),
        httpx.Response(200, json={"valido": "talvez"}),
        httpx.Response(200, content=b"<html>"),
        httpx.ConnectError("fora"),
        httpx.ReadTimeout("lento"),
    ],
    ids=["503", "401", "422", "fora-do-contrato", "nao-json", "rede", "timeout"],
)
async def test_falhas_viram_validacao_indisponivel(respx_mock: respx.MockRouter, falha: object) -> None:
    rota = respx_mock.post(URL)
    if isinstance(falha, Exception):
        rota.mock(side_effect=falha)
    else:
        rota.mock(return_value=falha)
    async with httpx.AsyncClient() as http:
        with pytest.raises(ValidacaoIndisponivel):
            await ClienteValidacao(PRODUCAO, http).validar(AUTH, ambiente(), modulos(modulo()))


# ---------- geometria ----------
def test_cozinha_de_referencia_sem_violacoes() -> None:
    assert verificar_layout(ambiente(), modulos(*cozinha())) == []


def test_encostar_nao_e_sobrepor() -> None:
    lado_a_lado = modulos(modulo(x=0), modulo(x=800))
    assert verificar_layout(ambiente(), lado_a_lado) == []


@pytest.mark.parametrize(
    ("dados", "trecho"),
    [
        (modulo(x=2300), "largura"),
        (modulo(z=1500), "profundidade"),
        (modulo(type="torre", y=0, h=2700), "altura"),
    ],
    ids=["x", "z", "pe-direito"],
)
def test_fora_do_ambiente(dados: dict[str, object], trecho: str) -> None:
    (v,) = verificar_layout(ambiente(), modulos(dados))
    assert v.codigo == "IA_FORA_DO_AMBIENTE"
    assert v.modulo == 0
    assert trecho in v.mensagem


def test_rotacao_troca_largura_por_profundidade() -> None:
    # na parede esquerda (rot 90): w = 1200 vira extensão em z; d = 560 vira extensão em x
    m = ModuloIa.model_validate(modulo(x=0, z=0, w=1200, d=560, rot=90))
    c = caixa(m)
    assert (c.x1 - c.x0, c.z1 - c.z0) == (560, 1200)
    assert (c.x0, c.z0) == (320, -320)  # centro em (600, 280)
    (v,) = verificar_layout(ambiente(), [m])
    assert v.codigo == "IA_FORA_DO_AMBIENTE"
    encostado = ModuloIa.model_validate(modulo(x=0, z=320, w=1200, d=560, rot=270))
    c = caixa(encostado)
    assert c.z0 == 0
    assert verificar_layout(ambiente(), [encostado]) == []  # parede esquerda: x de 320 a 880, z de 0 a 1200


def test_sobreposicao_e_altura() -> None:
    v = verificar_layout(ambiente(), modulos(modulo(x=0), modulo(x=799)))
    assert v == []  # 1 mm de tolerância
    (s,) = verificar_layout(ambiente(), modulos(modulo(x=0), modulo(x=700)))
    assert (s.codigo, s.modulo) == ("IA_SOBREPOSICAO", 1)
    aereo_sobre_balcao = modulos(modulo(), modulo(type="aereo", y=1500, h=700, d=350))
    assert verificar_layout(ambiente(), aereo_sobre_balcao) == []


def test_modulo_atual_sem_y_usa_o_padrao_do_tipo() -> None:
    aereo = ModuloProposto.model_validate(
        {"type": "aereo", "nome": "Aéreo", "x": 0, "z": 0, "rot": 0, "w": 800, "h": 700, "d": 350}
    )
    assert caixa(aereo).y0 == 1500
    balcao = modulos(modulo())
    assert verificar_layout(ambiente(), balcao, [aereo]) == []
    (v,) = verificar_layout(ambiente(), modulos(modulo(type="aereo", y=1600, h=500, d=350)), [aereo])
    assert v.codigo == "IA_SOBREPOE_EXISTENTE"
