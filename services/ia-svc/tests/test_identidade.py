"""Identidade: porte do autenticadorOidc (@esquadro/identidade), com os caminhos de ataque."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

import httpx
import jwt
import pytest
import respx

from ia_svc.identidade import (
    Autenticador,
    ChavesRemotas,
    Identidade,
    JwksIndisponivel,
    TokenInvalido,
    autenticador_oidc,
    papeis_da_organizacao,
    pode_usar_ia,
    tenant_da_organizacao,
)

from .conftest import ISSUER, ORG, OUTRA_ORG, PROJETO, URL_CHAVES, Emissor, papeis

VETORES = json.loads((Path(__file__).parent / "vetores_tenant.json").read_text(encoding="utf-8"))["vetores"]


class Relogio:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


@pytest.fixture
def relogio() -> Relogio:
    return Relogio()


@pytest.fixture
async def autenticar(respx_mock: respx.MockRouter, emissor: Emissor, relogio: Relogio) -> Autenticador:
    respx_mock.get(URL_CHAVES).mock(return_value=httpx.Response(200, json=emissor.jwks))
    http = httpx.AsyncClient()
    return Autenticador(ISSUER, PROJETO, ChavesRemotas(URL_CHAVES, http, relogio=relogio))


# ---------- tenant: vetores gerados pelo pacote TypeScript ----------
def test_ha_vetores_suficientes() -> None:
    assert len(VETORES) >= 5


@pytest.mark.parametrize("vetor", VETORES, ids=lambda v: v["orgId"])
def test_tenant_igual_ao_typescript(vetor: dict[str, str]) -> None:
    assert tenant_da_organizacao(vetor["orgId"]) == vetor["tenant"]


def test_tenant_e_uuid_v5() -> None:
    t = tenant_da_organizacao(ORG)
    assert t[14] == "5"
    assert t[19] in "89ab"


# ---------- token válido ----------
async def test_sem_cabecalho_nao_autenticado_sem_erro(autenticar: Autenticador) -> None:
    assert await autenticar(None) is None
    assert await autenticar("") is None


async def test_token_valido_tenant_sujeito_papeis(autenticar: Autenticador, emissor: Emissor) -> None:
    ident = await autenticar(emissor.bearer(papeis(dono=[ORG], projetista=[ORG])))
    assert ident == Identidade(tenant=tenant_da_organizacao(ORG), sujeito="u1", papeis=("dono", "projetista"), organizacao=ORG)
    assert pode_usar_ia(ident)


async def test_aud_em_lista_como_no_zitadel(autenticar: Autenticador, emissor: Emissor) -> None:
    ident = await autenticar(emissor.bearer(aud=[PROJETO, "cliente-web"]))
    assert ident is not None
    assert ident.papeis == ()


async def test_esquema_bearer_sem_diferenciar_maiusculas(autenticar: Autenticador, emissor: Emissor) -> None:
    assert await autenticar(f"bearer {emissor.token()}") is not None


async def test_relogio_adiantado_tolerado_ate_30s(autenticar: Autenticador, emissor: Emissor) -> None:
    assert await autenticar(emissor.bearer(exp_em=-20)) is not None
    with pytest.raises(TokenInvalido):
        await autenticar(emissor.bearer(exp_em=-60))


# ---------- papéis: só os desta organização ----------
async def test_papel_de_outra_organizacao_nao_vale(autenticar: Autenticador, emissor: Emissor) -> None:
    ident = await autenticar(emissor.bearer(papeis(dono=[OUTRA_ORG], leitura=[ORG])))
    assert ident is not None
    assert ident.papeis == ("leitura",)
    assert not pode_usar_ia(ident)


def test_papeis_desconhecidos_ou_malformados_ignorados() -> None:
    assert papeis_da_organizacao({"admin": {ORG: "x"}, "dono": [ORG], "projetista": None, "producao": {ORG: "x"}}, ORG) == (
        "producao",
    )
    assert papeis_da_organizacao(["dono"], ORG) == ()
    assert papeis_da_organizacao(None, ORG) == ()


# ---------- ataques ----------
@pytest.mark.parametrize("cabecalho", ["Basic dXNlcjpzZW5oYQ==", "Bearer", "Bearer ", "Token abc", "abc"])
async def test_esquema_invalido(autenticar: Autenticador, cabecalho: str) -> None:
    with pytest.raises(TokenInvalido):
        await autenticar(cabecalho)


async def test_lixo_no_lugar_do_token(autenticar: Autenticador) -> None:
    with pytest.raises(TokenInvalido):
        await autenticar("Bearer nao.e.jwt")


async def test_assinatura_de_outra_chave_com_mesmo_kid(autenticar: Autenticador, outro_emissor: Emissor) -> None:
    with pytest.raises(TokenInvalido):
        await autenticar(outro_emissor.bearer(papeis(dono=[ORG])))


async def test_issuer_ou_audiencia_errados(autenticar: Autenticador, emissor: Emissor) -> None:
    with pytest.raises(TokenInvalido):
        await autenticar(emissor.bearer(iss="https://malicioso.exemplo.com"))
    with pytest.raises(TokenInvalido):
        await autenticar(emissor.bearer(aud="outro-projeto"))


async def test_alg_none_e_hs256_recusados(autenticar: Autenticador, emissor: Emissor) -> None:
    corpo = {"iss": ISSUER, "aud": PROJETO, "sub": "u1", "exp": 9999999999, "urn:zitadel:iam:user:resourceowner:id": ORG}
    nenhum = jwt.encode(corpo, None, algorithm="none")
    with pytest.raises(TokenInvalido):
        await autenticar(f"Bearer {nenhum}")
    # confusão de algoritmo: HS256 "assinado" com a chave pública como segredo
    hs = jwt.api_jws.PyJWS().encode(
        json.dumps(corpo).encode(), b"segredo-qualquer-com-32-bytes-ok!!", algorithm="HS256", headers={"kid": "k1"}
    )
    with pytest.raises(TokenInvalido):
        await autenticar(f"Bearer {hs}")


@pytest.mark.parametrize(
    ("org", "sub"),
    [
        (None, "u1"),
        (ORG, None),
        ("", "u1"),
        ("abc", "u1"),
        ("1" * 33, "u1"),
        ("١٢٣", "u1"),  # dígitos árabe-índicos: \d do Python aceitaria; o JS não
        ("123\n", "u1"),
    ],
)
async def test_claims_obrigatorias(autenticar: Autenticador, emissor: Emissor, org: str | None, sub: str | None) -> None:
    with pytest.raises(TokenInvalido):
        await autenticar(emissor.bearer(org=org, sub=sub))


async def test_org_numerica_em_vez_de_texto(autenticar: Autenticador, emissor: Emissor) -> None:
    with pytest.raises(TokenInvalido):
        await autenticar(emissor.bearer({"urn:zitadel:iam:user:resourceowner:id": 398856000000000001}))


async def test_sem_exp_recusado(autenticar: Autenticador, emissor: Emissor) -> None:
    with pytest.raises(TokenInvalido):
        await autenticar(emissor.bearer(sem=("exp",)))


async def test_kid_desconhecido(autenticar: Autenticador, fabrica_emissor: Callable[[str], Emissor]) -> None:
    with pytest.raises(TokenInvalido):
        await autenticar(fabrica_emissor("k-estranho").bearer())


# ---------- JWKS: cache, rotação e falhas ----------
async def test_chaves_em_cache(respx_mock: respx.MockRouter, emissor: Emissor, relogio: Relogio) -> None:
    rota = respx_mock.get(URL_CHAVES).mock(return_value=httpx.Response(200, json=emissor.jwks))
    autenticar = Autenticador(ISSUER, PROJETO, ChavesRemotas(URL_CHAVES, httpx.AsyncClient(), relogio=relogio))
    for _ in range(3):
        await autenticar(emissor.bearer())
    assert rota.call_count == 1
    relogio.t += 601  # cache vence em 10 min
    await autenticar(emissor.bearer())
    assert rota.call_count == 2


async def test_rotacao_de_chave_com_espera_de_30s(
    respx_mock: respx.MockRouter, emissor: Emissor, relogio: Relogio, fabrica_emissor: Callable[[str], Emissor]
) -> None:
    nova = fabrica_emissor("k2")
    rota = respx_mock.get(URL_CHAVES).mock(return_value=httpx.Response(200, json=emissor.jwks))
    autenticar = Autenticador(ISSUER, PROJETO, ChavesRemotas(URL_CHAVES, httpx.AsyncClient(), relogio=relogio))
    await autenticar(emissor.bearer())
    rota.mock(return_value=httpx.Response(200, json={"keys": emissor.jwks["keys"] + nova.jwks["keys"]}))
    with pytest.raises(TokenInvalido):  # kid novo antes de 30 s: não martela o Zitadel
        await autenticar(nova.bearer())
    assert rota.call_count == 1
    relogio.t += 31
    assert await autenticar(nova.bearer()) is not None
    assert rota.call_count == 2


async def test_token_sem_kid_com_uma_chave_so(respx_mock: respx.MockRouter, emissor: Emissor, relogio: Relogio) -> None:
    jwks = {"keys": [{k: v for k, v in emissor.jwks["keys"][0].items() if k != "kid"}]}
    respx_mock.get(URL_CHAVES).mock(return_value=httpx.Response(200, json=jwks))
    autenticar = Autenticador(ISSUER, PROJETO, ChavesRemotas(URL_CHAVES, httpx.AsyncClient(), relogio=relogio))
    token = jwt.encode(
        {"iss": ISSUER, "aud": PROJETO, "sub": "u1", "exp": 9999999999, "urn:zitadel:iam:user:resourceowner:id": ORG},
        emissor.chave,
        algorithm="RS256",
    )
    assert await autenticar(f"Bearer {token}") is not None


async def test_chave_de_cifra_ignorada(respx_mock: respx.MockRouter, emissor: Emissor, relogio: Relogio) -> None:
    jwks = {"keys": [{**emissor.jwks["keys"][0], "use": "enc"}]}
    respx_mock.get(URL_CHAVES).mock(return_value=httpx.Response(200, json=jwks))
    autenticar = Autenticador(ISSUER, PROJETO, ChavesRemotas(URL_CHAVES, httpx.AsyncClient(), relogio=relogio))
    with pytest.raises(TokenInvalido):
        await autenticar(emissor.bearer())


@pytest.mark.parametrize(
    "resposta",
    [httpx.Response(503), httpx.Response(200, text="<html>"), httpx.Response(200, json={"keys": "x"})],
)
async def test_jwks_fora_do_ar_e_503_nao_401(respx_mock: respx.MockRouter, emissor: Emissor, resposta: httpx.Response) -> None:
    respx_mock.get(URL_CHAVES).mock(return_value=resposta)
    autenticar = autenticador_oidc(ISSUER, PROJETO, httpx.AsyncClient())
    with pytest.raises(JwksIndisponivel):
        await autenticar(emissor.bearer())


async def test_jwks_timeout(respx_mock: respx.MockRouter, emissor: Emissor) -> None:
    respx_mock.get(URL_CHAVES).mock(side_effect=httpx.ConnectTimeout("lento"))
    autenticar = autenticador_oidc(ISSUER, PROJETO, httpx.AsyncClient())
    with pytest.raises(JwksIndisponivel):
        await autenticar(emissor.bearer())
