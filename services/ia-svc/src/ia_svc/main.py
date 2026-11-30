"""ia-svc (SPEC-006, ADR-0023): FastAPI. Na F5.0, saúde e `GET /v1/ia/estado`; os grafos chegam na F5.1.

Uvicorn: `uvicorn ia_svc.main:app` — `app` é criado sob demanda (PEP 562) a partir das variáveis de ambiente,
para que importar este módulo nos testes não exija configuração.
"""

from __future__ import annotations

import logging
import os
import re
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any, Literal, Protocol

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

from .config import Config, ler_config
from .creditos import (
    MENOR_CONSUMO,
    ClienteCreditos,
    CreditosIa,
    CreditosIndisponiveis,
    NaoAutenticadoNoProjeto,
    SemPermissao,
)
from .identidade import Identidade, JwksIndisponivel, TokenInvalido, autenticador_oidc
from .logs import NOME_SERVICO, agora_ms, configurar_logs
from .modelo import ClienteModelo
from .problemas import nao_autenticado, problema

log = logging.getLogger("ia_svc")
_ID_REQUISICAO = re.compile(r"[A-Za-z0-9._:-]{1,128}")
Motivo = Literal["sem-chave", "provedor-indisponivel", "sem-creditos"]


class Autenticar(Protocol):
    async def __call__(self, cabecalho: str | None) -> Identidade | None: ...


class EstadoIa(BaseModel):
    disponivel: bool
    motivo: Motivo | None
    creditos: CreditosIa | None


def motivo_indisponivel(modelo: ClienteModelo, creditos: CreditosIa | None) -> Motivo | None:
    """Ordem: chave → circuito → créditos.

    Créditos desconhecidos (projeto-svc fora) NÃO tornam a IA indisponível: `creditos` vai `null` e o motivo vem só da
    chave e do circuito. O débito antes de cada execução (Z38) continua sendo a barreira real; esconder a IA por uma falha
    passageira do projeto-svc puniria o usuário sem necessidade.
    """
    if not modelo.tem_chave:
        return "sem-chave"
    if modelo.circuito.estado == "aberto":
        return "provedor-indisponivel"
    if creditos is not None and creditos.restantes < MENOR_CONSUMO:
        return "sem-creditos"
    return None


def criar_app(
    config: Config,
    autenticar: Autenticar,
    creditos: ClienteCreditos,
    modelo: ClienteModelo,
    ao_encerrar: Callable[[], Awaitable[None]] | None = None,
) -> FastAPI:
    @asynccontextmanager
    async def ciclo(_: FastAPI) -> AsyncIterator[None]:
        log.info("ia-svc pronto", extra={"modelo": config.ia_modelo, "esforco": config.ia_esforco, "chave": config.tem_chave})
        yield
        if ao_encerrar:
            await ao_encerrar()

    # Sem /docs, /redoc nem /openapi.json: o contrato oficial é docs/contracts/openapi/esquadro-api.yaml.
    app = FastAPI(title=NOME_SERVICO, version=config.versao, docs_url=None, redoc_url=None, openapi_url=None, lifespan=ciclo)

    @app.middleware("http")
    async def cabecalhos_e_log(request: Request, seguir: Callable[[Request], Awaitable[Response]]) -> Response:
        inicio = agora_ms()
        bruto = request.headers.get("x-request-id", "")
        id_req = bruto if _ID_REQUISICAO.fullmatch(bruto) else str(uuid.uuid4())
        resposta = await seguir(request)
        resposta.headers["x-content-type-options"] = "nosniff"
        resposta.headers["referrer-policy"] = "no-referrer"
        resposta.headers["cache-control"] = "no-store"
        if request.url.path not in ("/healthz", "/readyz"):
            # Sem query string, IP, cabeçalhos ou corpo: nada de dado pessoal no log.
            log.info(
                "requisição",
                extra={
                    "reqId": id_req,
                    "metodo": request.method,
                    "rota": request.url.path,
                    "status": resposta.status_code,
                    "ms": round(agora_ms() - inicio, 1),
                },
            )
        return resposta

    @app.get("/healthz")
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/readyz")
    async def readyz() -> dict[str, str]:
        # Não depende da Anthropic nem do projeto-svc: sem chave ou com o provedor fora, o serviço segue de pé e
        # responde `disponivel: false` (R12). Tirar o pod de rota esconderia o motivo do editor.
        return {"status": "pronto"}

    @app.get("/v1/ia/estado", response_model=None)
    async def estado(request: Request) -> Any:
        cabecalho = request.headers.get("authorization")
        try:
            identidade = await autenticar(cabecalho)
        except TokenInvalido as e:
            log.info("token recusado", extra={"motivo": str(e)})
            identidade = None
        except JwksIndisponivel:
            log.error("chaves do provedor de identidade indisponíveis")
            return problema(request, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível")
        if identidade is None or cabecalho is None:
            return nao_autenticado(request)

        saldo: CreditosIa | None
        try:
            saldo = await creditos.saldo(cabecalho)
        except NaoAutenticadoNoProjeto:
            return nao_autenticado(request)
        except (CreditosIndisponiveis, SemPermissao):
            saldo = None
        motivo = motivo_indisponivel(modelo, saldo)
        corpo = EstadoIa(disponivel=motivo is None, motivo=motivo, creditos=saldo)
        return corpo.model_dump(mode="json")

    @app.exception_handler(StarletteHTTPException)
    async def erro_http(request: Request, exc: StarletteHTTPException) -> Response:
        if exc.status_code == 404:
            return problema(request, 404, "RECURSO_NAO_ENCONTRADO", "Recurso não encontrado")
        if exc.status_code == 405:
            return problema(request, 405, "METODO_NAO_PERMITIDO", "Método não permitido")
        return problema(request, exc.status_code, "REQUISICAO_INVALIDA", "Requisição inválida")

    @app.exception_handler(RequestValidationError)
    async def erro_validacao(request: Request, _exc: RequestValidationError) -> Response:
        return problema(request, 422, "REQUISICAO_INVALIDA", "Requisição inválida")

    @app.exception_handler(Exception)
    async def erro_inesperado(request: Request, exc: Exception) -> Response:
        log.error("erro inesperado", extra={"erro": type(exc).__name__})
        return problema(request, 500, "ERRO_INTERNO", "Erro interno")

    return app


def criar_app_do_ambiente(env: dict[str, str] | None = None) -> FastAPI:
    config = ler_config(os.environ if env is None else env)
    configurar_logs(config.nivel_log, config.versao)
    http = httpx.AsyncClient(follow_redirects=False)
    return criar_app(
        config,
        autenticador_oidc(config.oidc_issuer, config.oidc_audiencia, http),
        ClienteCreditos(config.upstream_projeto, http),
        ClienteModelo(config),
        ao_encerrar=http.aclose,
    )


_app: FastAPI | None = None


def __getattr__(nome: str) -> FastAPI:
    global _app
    if nome == "app":
        if _app is None:
            _app = criar_app_do_ambiente()
        return _app
    raise AttributeError(nome)
