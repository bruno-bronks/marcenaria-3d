"""HTTP do ia-svc: saúde, /v1/ia/estado (R12, ADR-0023 §10), problem+json, cabeçalhos e logs sem dados pessoais."""

from __future__ import annotations

import json
import logging
from typing import Any

import httpx
import pytest
import respx
from fastapi import FastAPI

import ia_svc.main as principal
from ia_svc.config import Config
from ia_svc.creditos import ClienteCreditos
from ia_svc.identidade import Identidade, JwksIndisponivel, autenticador_oidc
from ia_svc.logs import FormatoJson, configurar_logs
from ia_svc.main import criar_app, criar_app_do_ambiente
from ia_svc.modelo import ClienteModelo

from .conftest import ISSUER, ORG, PROJETO, PROJETO_SVC, URL_CHAVES, Emissor, env_base, papeis

SALDO = {"plano": "ouro", "limite": 5, "usados": 2, "restantes": 3, "renovaEm": "2026-12-01T03:00:00.000Z"}
URL_SALDO = f"{PROJETO_SVC}/v1/creditos-ia"


@pytest.fixture
def jwks(respx_mock: respx.MockRouter, emissor: Emissor) -> respx.MockRouter:
    respx_mock.get(URL_CHAVES).mock(return_value=httpx.Response(200, json=emissor.jwks))
    return respx_mock


def montar(config: Config, modelo: ClienteModelo | None = None, autenticar: Any = None) -> FastAPI:
    http = httpx.AsyncClient()
    return criar_app(
        config,
        autenticar or autenticador_oidc(ISSUER, PROJETO, http),
        ClienteCreditos(PROJETO_SVC, http),
        modelo or ClienteModelo(config),
        ao_encerrar=http.aclose,
    )


def cliente_http(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://ia-svc")


# ---------- saúde ----------
async def test_saude_sem_autenticacao_e_sem_anthropic(config_sem_chave: Config) -> None:
    async with cliente_http(montar(config_sem_chave)) as c:
        assert (await c.get("/healthz")).json() == {"status": "ok"}
        r = await c.get("/readyz")
    assert r.status_code == 200
    assert r.json() == {"status": "pronto"}
    assert r.headers["x-content-type-options"] == "nosniff"


# ---------- autenticação ----------
@pytest.mark.parametrize(
    "cabecalhos",
    [{}, {"authorization": "Bearer lixo"}, {"authorization": "Basic dXNlcjpzZW5oYQ=="}],
    ids=["sem-token", "token-invalido", "basic"],
)
async def test_estado_exige_autenticacao(jwks: respx.MockRouter, config: Config, cabecalhos: dict[str, str]) -> None:
    async with cliente_http(montar(config)) as c:
        r = await c.get("/v1/ia/estado?x=1", headers=cabecalhos)
    assert r.status_code == 401
    assert r.headers["content-type"].startswith("application/problem+json")
    assert r.headers["www-authenticate"] == 'Bearer realm="esquadro"'
    assert r.json() == {
        "type": "https://esquadro.app/erros/NAO_AUTENTICADO",
        "title": "Entre na sua conta para continuar",
        "status": 401,
        "codigo": "NAO_AUTENTICADO",
        "instance": "/v1/ia/estado?x=1",
    }


async def test_token_de_outra_chave_401_sem_consultar_creditos(
    jwks: respx.MockRouter, config: Config, outro_emissor: Emissor
) -> None:
    saldo = jwks.get(URL_SALDO).mock(return_value=httpx.Response(200, json=SALDO))
    async with cliente_http(montar(config)) as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": outro_emissor.bearer(papeis(dono=[ORG]))})
    assert r.status_code == 401
    assert saldo.call_count == 0


async def test_jwks_fora_e_503(config: Config) -> None:
    async def falha(_c: str | None) -> Identidade | None:
        raise JwksIndisponivel("x")

    async with cliente_http(montar(config, autenticar=falha)) as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": "Bearer x"})
    assert r.status_code == 503
    assert r.json()["codigo"] == "SERVICO_INDISPONIVEL"


# ---------- estado ----------
async def test_disponivel_com_chave_circuito_fechado_e_creditos(jwks: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    rota = jwks.get(URL_SALDO).mock(return_value=httpx.Response(200, json=SALDO))
    token = emissor.bearer(papeis(projetista=[ORG]))
    async with cliente_http(montar(config)) as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": token})
    assert r.status_code == 200
    assert r.json() == {"disponivel": True, "motivo": None, "creditos": {**SALDO, "renovaEm": "2026-12-01T03:00:00Z"}}
    assert rota.calls.last.request.headers["authorization"] == token  # o token do próprio usuário segue
    assert r.headers["cache-control"] == "no-store"
    assert r.headers["referrer-policy"] == "no-referrer"


async def test_sem_chave(jwks: respx.MockRouter, config_sem_chave: Config, emissor: Emissor) -> None:
    jwks.get(URL_SALDO).mock(return_value=httpx.Response(200, json=SALDO))
    async with cliente_http(montar(config_sem_chave)) as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": emissor.bearer()})
    assert r.json()["disponivel"] is False
    assert r.json()["motivo"] == "sem-chave"
    assert r.json()["creditos"]["restantes"] == 3


async def test_circuito_aberto(jwks: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    jwks.get(URL_SALDO).mock(return_value=httpx.Response(200, json=SALDO))
    modelo = ClienteModelo(config)
    for _ in range(5):
        modelo.circuito.falha()
    async with cliente_http(montar(config, modelo)) as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": emissor.bearer()})
    assert r.json()["motivo"] == "provedor-indisponivel"
    assert r.json()["disponivel"] is False


@pytest.mark.parametrize(("restantes", "motivo"), [(0, "sem-creditos"), (0.8, "sem-creditos"), (1, None)])
async def test_sem_creditos(
    jwks: respx.MockRouter, config: Config, emissor: Emissor, restantes: float, motivo: str | None
) -> None:
    jwks.get(URL_SALDO).mock(return_value=httpx.Response(200, json={**SALDO, "usados": 5 - restantes, "restantes": restantes}))
    async with cliente_http(montar(config)) as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": emissor.bearer()})
    assert r.json()["motivo"] == motivo
    assert r.json()["disponivel"] is (motivo is None)


async def test_plano_expirado(jwks: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    sem_plano = {**SALDO, "plano": None, "limite": 0, "usados": 1, "restantes": 0}
    jwks.get(URL_SALDO).mock(return_value=httpx.Response(200, json=sem_plano))
    async with cliente_http(montar(config)) as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": emissor.bearer()})
    assert r.json()["motivo"] == "plano-expirado"
    assert r.json()["disponivel"] is False
    assert r.json()["creditos"]["plano"] is None


@pytest.mark.parametrize("falha", [httpx.Response(503), httpx.Response(403), httpx.ConnectError("fora")])
async def test_projeto_svc_fora_creditos_null_motivo_pela_chave(
    jwks: respx.MockRouter, config: Config, emissor: Emissor, falha: Any
) -> None:
    rota = jwks.get(URL_SALDO)
    if isinstance(falha, Exception):
        rota.mock(side_effect=falha)
    else:
        rota.mock(return_value=falha)
    async with cliente_http(montar(config)) as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": emissor.bearer()})
    assert r.status_code == 200
    assert r.json() == {"disponivel": True, "motivo": None, "creditos": None}


async def test_projeto_svc_recusa_o_token(jwks: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    jwks.get(URL_SALDO).mock(return_value=httpx.Response(401))
    async with cliente_http(montar(config)) as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": emissor.bearer()})
    assert r.status_code == 401
    assert r.json()["codigo"] == "NAO_AUTENTICADO"


# ---------- erros genéricos ----------
async def test_404_405_e_sem_docs(config: Config) -> None:
    async with cliente_http(montar(config)) as c:
        for caminho in ("/docs", "/openapi.json", "/redoc", "/interno/qualquer"):
            r = await c.get(caminho)
            assert r.status_code == 404
            assert r.json()["codigo"] == "RECURSO_NAO_ENCONTRADO"
        r = await c.post("/v1/ia/estado")
    assert r.status_code == 405
    assert r.json()["codigo"] == "METODO_NAO_PERMITIDO"


async def test_erro_inesperado_500_sem_detalhes(config: Config) -> None:
    async def quebra(_c: str | None) -> Identidade | None:
        raise RuntimeError("segredo interno")

    app = montar(config, autenticar=quebra)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://x") as c:
        r = await c.get("/v1/ia/estado", headers={"authorization": "Bearer x"})
    assert r.status_code == 500
    assert r.json()["codigo"] == "ERRO_INTERNO"
    assert "segredo" not in r.text


async def test_outros_erros_http_viram_requisicao_invalida(config: Config) -> None:
    from fastapi import HTTPException

    app = montar(config)

    @app.get("/teste-418")
    async def bule() -> None:
        raise HTTPException(status_code=418)

    async with cliente_http(app) as c:
        r = await c.get("/teste-418")
    assert r.status_code == 418
    assert r.json()["codigo"] == "REQUISICAO_INVALIDA"


async def test_validacao_vira_422(config: Config) -> None:
    app = montar(config)

    @app.get("/teste-validacao")
    async def numero(n: int) -> dict[str, int]:
        return {"n": n}

    async with cliente_http(app) as c:
        r = await c.get("/teste-validacao?n=abc")
    assert r.status_code == 422
    assert r.json()["codigo"] == "REQUISICAO_INVALIDA"


# ---------- logs ----------
async def test_log_de_requisicao_sem_token_query_ou_ip(
    jwks: respx.MockRouter, config: Config, emissor: Emissor, caplog: pytest.LogCaptureFixture
) -> None:
    jwks.get(URL_SALDO).mock(return_value=httpx.Response(200, json=SALDO))
    token = emissor.bearer()
    caplog.set_level(logging.INFO, logger="ia_svc")
    async with cliente_http(montar(config)) as c:
        await c.get("/v1/ia/estado?email=fulano@exemplo.com", headers={"authorization": token, "x-request-id": "req-123"})
    registros = [r for r in caplog.records if r.getMessage() == "requisição"]
    assert len(registros) == 1
    linha = FormatoJson("t").format(registros[0])
    dados = json.loads(linha)
    assert dados["reqId"] == "req-123"
    assert dados["rota"] == "/v1/ia/estado"
    assert dados["status"] == 200
    texto = caplog.text + linha
    assert "fulano" not in texto
    assert token.split(" ")[1] not in texto


async def test_id_de_requisicao_malicioso_trocado(
    jwks: respx.MockRouter, config: Config, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="ia_svc")
    async with cliente_http(montar(config)) as c:
        await c.get("/v1/ia/estado", headers={"x-request-id": "a b<script>" + "x" * 200})
    (registro,) = [r for r in caplog.records if r.getMessage() == "requisição"]
    assert "<script>" not in str(registro.__dict__["reqId"])


def test_formato_json_uma_linha_com_excecao() -> None:
    try:
        raise ValueError("falhou")
    except ValueError:
        import sys

        registro = logging.LogRecord("x", logging.ERROR, __file__, 1, "erro\ncom quebra", None, sys.exc_info())
    linha = FormatoJson("1.0").format(registro)
    assert "\n" not in linha
    dados = json.loads(linha)
    assert dados["level"] == 50
    assert dados["servico"] == "ia-svc"
    assert dados["err"]["type"] == "ValueError"


def test_configurar_logs_desliga_acesso_do_uvicorn() -> None:
    configurar_logs("INFO", "1.0")
    assert logging.getLogger("uvicorn.access").disabled
    assert logging.getLogger("httpx").level == logging.WARNING
    assert isinstance(logging.getLogger().handlers[0].formatter, FormatoJson)


# ---------- inicialização ----------
def test_app_do_ambiente_sem_chave_sobe(monkeypatch: pytest.MonkeyPatch) -> None:
    app = criar_app_do_ambiente(env_base())
    assert isinstance(app, FastAPI)
    for k, v in env_base().items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setattr(principal, "_app", None)
    assert isinstance(principal.app, FastAPI)
    assert principal.app is principal.app
    with pytest.raises(AttributeError):
        _ = principal.inexistente


async def test_ciclo_de_vida_fecha_o_http(config: Config) -> None:
    fechado: list[bool] = []

    async def fechar() -> None:
        fechado.append(True)

    http = httpx.AsyncClient()
    app = criar_app(
        config,
        autenticador_oidc(ISSUER, PROJETO, http),
        ClienteCreditos(PROJETO_SVC, http),
        ClienteModelo(config),
        ao_encerrar=fechar,
    )
    async with app.router.lifespan_context(app):
        pass
    assert fechado == [True]
