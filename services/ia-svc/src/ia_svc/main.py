"""ia-svc (SPEC-006, ADR-0023, ADR-0024): FastAPI. Saúde, `GET /v1/ia/estado` (F5.0), `POST /v1/ia/gerar` (F5.1, SSE),
`POST /v1/ia/revisar` (F5.2, SSE), `POST /v1/ia/perguntar` (F5.3, SSE), o servidor MCP em `/mcp` com a PRM em
`/.well-known/oauth-protected-resource/mcp` (F5.5, ADR-0026), `POST /v1/ia/sugerir-item` (F5.6, SSE, ADR-0027) e
`POST /v1/ia/rascunho-fotos` (F5.7, SSE, ADR-0028).

Uvicorn: `uvicorn ia_svc.main:app` — `app` é criado sob demanda (PEP 562) a partir das variáveis de ambiente,
para que importar este módulo nos testes não exija configuração.
"""

from __future__ import annotations

import logging
import os
import re
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack, asynccontextmanager
from typing import Any, Literal, Protocol

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import Config, ler_config
from .conhecimento import Buscador, ClienteConhecimento
from .creditos import (
    MENOR_CONSUMO,
    ClienteCreditos,
    CreditosIa,
    CreditosIndisponiveis,
    NaoAutenticadoNoProjeto,
    SemPermissao,
)
from .ferramentas_mcp import Ferramentas
from .fontes_mcp import ClienteFontes
from .gerar import RotaGerar
from .grafos.gerar_layout import GrafoGerarLayout
from .grafos.perguntar import GrafoPerguntar
from .grafos.rascunho_fotos import GrafoRascunhoFotos
from .grafos.revisar_projeto import GrafoRevisarProjeto
from .grafos.sugerir_item import GrafoSugerirItem
from .identidade import Autenticador, Identidade, JwksIndisponivel, TokenInvalido, autenticador_oidc
from .logs import NOME_SERVICO, agora_ms, configurar_logs
from .modelo import ClienteModelo
from .perguntar import RotaPerguntar
from .problemas import nao_autenticado, problema
from .prompts import Prompt, carregar_prompt
from .rascunho import RotaRascunhoFotos
from .revisao_core import ClienteRevisao, Revisor
from .revisar import RotaRevisar
from .servidor_mcp import montar_mcp
from .sugerir import CatalogoDaEmpresa, RotaSugerirItem
from .validacao_core import ClienteValidacao, Validador

log = logging.getLogger("ia_svc")
_ID_REQUISICAO = re.compile(r"[A-Za-z0-9._:-]{1,128}")
Motivo = Literal["sem-chave", "provedor-indisponivel", "plano-expirado", "sem-creditos"]


class Autenticar(Protocol):
    async def __call__(self, cabecalho: str | None) -> Identidade | None: ...


class EstadoIa(BaseModel):
    disponivel: bool
    motivo: Motivo | None
    creditos: CreditosIa | None


def motivo_indisponivel(modelo: ClienteModelo, creditos: CreditosIa | None) -> Motivo | None:
    """Ordem: chave → circuito → plano (situação expirada) → consultas.

    Créditos desconhecidos (projeto-svc fora) NÃO tornam a IA indisponível: `creditos` vai `null` e o motivo vem só da
    chave e do circuito. O débito antes de cada execução (Z38) continua sendo a barreira real; esconder a IA por uma falha
    passageira do projeto-svc puniria o usuário sem necessidade.
    """
    if not modelo.tem_chave:
        return "sem-chave"
    if modelo.circuito.estado == "aberto":
        return "provedor-indisponivel"
    if creditos is not None and creditos.plano is None:
        return "plano-expirado"
    if creditos is not None and creditos.restantes < MENOR_CONSUMO:
        return "sem-creditos"
    return None


class CabecalhosELog:
    """Middleware ASGI puro (não `BaseHTTPMiddleware`): não bufferiza o SSE nem esconde a desconexão do cliente.

    Cabeçalhos de segurança em toda resposta e um log por requisição, sem query string, IP, cabeçalhos ou corpo.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        inicio = agora_ms()
        cabecalhos = dict(scope.get("headers") or [])
        bruto = cabecalhos.get(b"x-request-id", b"").decode("latin-1")
        id_req = bruto if _ID_REQUISICAO.fullmatch(bruto) else str(uuid.uuid4())
        status = 500

        async def enviar(mensagem: Message) -> None:
            nonlocal status
            if mensagem["type"] == "http.response.start":
                status = mensagem["status"]
                fixos = {b"x-content-type-options": b"nosniff", b"referrer-policy": b"no-referrer", b"cache-control": b"no-store"}
                originais = [(k, v) for k, v in mensagem.get("headers", []) if k.lower() not in fixos]
                mensagem = {**mensagem, "headers": [*originais, *fixos.items()]}
            await send(mensagem)

        try:
            await self.app(scope, receive, enviar)
        finally:
            if scope["path"] not in ("/healthz", "/readyz"):
                log.info(
                    "requisição",
                    extra={
                        "reqId": id_req,
                        "metodo": scope["method"],
                        "rota": scope["path"],
                        "status": status,
                        "ms": round(agora_ms() - inicio, 1),
                    },
                )


def criar_app(
    config: Config,
    autenticar: Autenticar,
    creditos: ClienteCreditos,
    modelo: ClienteModelo,
    ao_encerrar: Callable[[], Awaitable[None]] | None = None,
    validador: Validador | None = None,
    prompt: Prompt | None = None,
    revisor: Revisor | None = None,
    prompt_revisar: Prompt | None = None,
    buscador: Buscador | None = None,
    prompt_perguntar: Prompt | None = None,
    ferramentas_mcp: Ferramentas | None = None,
    prompt_sugerir: Prompt | None = None,
    catalogo_empresa: CatalogoDaEmpresa | None = None,
    prompt_rascunho: Prompt | None = None,
) -> FastAPI:
    validador = validador or ClienteValidacao(config.upstream_producao, creditos.http)
    grafo = GrafoGerarLayout(modelo, validador, prompt or carregar_prompt("gerar_layout"))
    grafo_rascunho = GrafoRascunhoFotos(modelo, validador, prompt_rascunho or carregar_prompt("rascunho_fotos"))
    grafo_revisar = GrafoRevisarProjeto(
        modelo,
        revisor or ClienteRevisao(config.upstream_producao, creditos.http),
        prompt_revisar or carregar_prompt("revisar_projeto"),
    )
    buscador = buscador or ClienteConhecimento(config.upstream_projeto, creditos.http)
    grafo_perguntar = GrafoPerguntar(modelo, buscador, prompt_perguntar or carregar_prompt("perguntar"))
    grafo_sugerir = GrafoSugerirItem(modelo, buscador, prompt_sugerir or carregar_prompt("sugerir_item"))
    # Uma lista fechada de leituras (Z42) para o MCP e para a sugestão (que só lê `GET /v1/catalogo/itens`).
    fontes = ClienteFontes(config.upstream_projeto, config.upstream_producao, creditos.http)

    @asynccontextmanager
    async def ciclo(_: FastAPI) -> AsyncIterator[None]:
        log.info(
            "ia-svc pronto",
            extra={
                "modelo": config.ia_modelo,
                "esforco": config.ia_esforco,
                "chave": config.tem_chave,
                "ia.prompt.versao": grafo.prompt.rotulo,
                "ia.prompt.versao.revisar": grafo_revisar.prompt.rotulo,
                "ia.prompt.versao.perguntar": grafo_perguntar.prompt.rotulo,
                "ia.prompt.versao.sugerir": grafo_sugerir.prompt.rotulo,
                "ia.prompt.versao.rascunho": grafo_rascunho.prompt.rotulo,
            },
        )
        async with AsyncExitStack() as pilha:
            if ciclo_mcp is not None:
                await pilha.enter_async_context(ciclo_mcp)
            yield
        if ao_encerrar:
            await ao_encerrar()

    # Sem /docs, /redoc nem /openapi.json: o contrato oficial é docs/contracts/openapi/esquadro-api.yaml.
    app = FastAPI(title=NOME_SERVICO, version=config.versao, docs_url=None, redoc_url=None, openapi_url=None, lifespan=ciclo)
    app.add_middleware(CabecalhosELog)
    app.state.grafo_gerar = grafo
    app.state.grafo_revisar = grafo_revisar
    app.state.grafo_perguntar = grafo_perguntar
    app.state.grafo_sugerir = grafo_sugerir
    app.state.grafo_rascunho = grafo_rascunho
    # MCP (R13): reaproveita o autenticador OIDC do serviço (mesmas chaves em cache); sem IA, sem créditos.
    ciclo_mcp = montar_mcp(
        app,
        config,
        autenticar if isinstance(autenticar, Autenticador) else None,
        ferramentas_mcp or Ferramentas(fontes),
    )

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

    rota_gerar = RotaGerar(autenticar, creditos, modelo, grafo)
    app.add_api_route("/v1/ia/gerar", rota_gerar, methods=["POST"], response_model=None)
    rota_revisar = RotaRevisar(autenticar, creditos, modelo, grafo_revisar)
    app.add_api_route("/v1/ia/revisar", rota_revisar, methods=["POST"], response_model=None)
    rota_perguntar = RotaPerguntar(autenticar, creditos, modelo, grafo_perguntar)
    app.add_api_route("/v1/ia/perguntar", rota_perguntar, methods=["POST"], response_model=None)
    rota_sugerir = RotaSugerirItem(autenticar, creditos, modelo, grafo_sugerir, catalogo_empresa or fontes)
    app.add_api_route("/v1/ia/sugerir-item", rota_sugerir, methods=["POST"], response_model=None)
    rota_rascunho = RotaRascunhoFotos(autenticar, creditos, modelo, grafo_rascunho)
    app.add_api_route("/v1/ia/rascunho-fotos", rota_rascunho, methods=["POST"], response_model=None)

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
