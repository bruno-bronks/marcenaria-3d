"""Servidor MCP do Esquadro (SPEC-006 R13, ADR-0026; Z42): `/mcp` e a PRM no app FastAPI do ia-svc.

Montagem, só com peças públicas do SDK oficial `mcp` 2.x:
- `MCPServer` com as seis ferramentas, transporte *Streamable HTTP* SEM estado (`stateless_http=True`: nenhuma sessão
  guardada, cada requisição traz o token) e respostas JSON (`json_response=True`: nenhuma ferramenta transmite progresso);
- autenticação como servidor de recursos: `AuthenticationMiddleware` + `BearerAuthBackend` (com o `VerificadorMcp`),
  `AuthContextMiddleware` (o token chega à ferramenta por `get_access_token()`) e `RequireAuthMiddleware`, que responde 401
  com `WWW-Authenticate: Bearer …, resource_metadata="<PRM>"`;
- PRM (RFC 9728) por `create_protected_resource_routes`, com `scopes_supported` próprio.

Por que não `MCPServer(auth=AuthSettings(...))`: ali `scopes_supported` da PRM e `required_scopes` do token são a MESMA
lista. Os escopos que o cliente precisa pedir ao Zitadel (`openid`, audience do projeto e papéis) não voltam como
`scope` no token de acesso JWT, então exigir esses escopos recusaria todo token. A permissão vem dos papéis (R13.3).
Também não há `validate_token_resource`: o Zitadel não liga o token ao `resource` da RFC 8707; o verificador confere o
`aud` (projeto) e o `client_id` do cliente MCP, que é o que prende o token a este servidor.

DNS rebinding: a proteção do SDK fica LIGADA, com `allowed_hosts` = o host de `IA_MCP_RECURSO` (o nginx fixa
`Host: marcenaria.bronks.ia.br`) e `allowed_origins` = a própria origem e as do Claude. Sem isso, o padrão do SDK para
`host="127.0.0.1"` só aceitaria `Host: 127.0.0.1:*` e recusaria todo pedido vindo da borda com 421.

Sem `IA_MCP_CLIENT_ID` (ou `IA_MCP_RECURSO`) o `/mcp` e a PRM respondem 503 e o resto do serviço segue (R12).
"""

from __future__ import annotations

import logging
from contextlib import AbstractAsyncContextManager
from typing import Any
from urllib.parse import urlsplit

from fastapi import FastAPI
from mcp.server.auth.middleware.auth_context import AuthContextMiddleware
from mcp.server.auth.middleware.bearer_auth import BearerAuthBackend, RequireAuthMiddleware
from mcp.server.auth.routes import build_resource_metadata_url, create_protected_resource_routes
from mcp.server.mcpserver import MCPServer
from mcp.server.streamable_http_manager import StreamableHTTPASGIApp
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import AnyHttpUrl, BaseModel, ConfigDict
from starlette.middleware.authentication import AuthenticationMiddleware
from starlette.responses import JSONResponse
from starlette.routing import Route
from starlette.types import ASGIApp, Receive, Scope, Send

from .config import Config
from .ferramentas_mcp import Ferramentas, TokenMcp
from .identidade import Autenticador, JwksIndisponivel, TokenInvalido
from .problemas import TIPO_BASE

log = logging.getLogger("ia_svc.mcp")

CAMINHO_MCP_PADRAO = "/mcp"
CAMINHO_PRM_PADRAO = "/.well-known/oauth-protected-resource/mcp"
# Clientes MCP aceitos (ADR-0026 §2): o Claude chama do servidor dele; um navegador só manda Origin destas origens.
ORIGENS_CLIENTES = ("https://claude.ai", "https://claude.com")
LIMITE_CORPO = 64 * 1024  # o mesmo `client_max_body_size` do nginx no /mcp
INSTRUCOES = (
    "Ferramentas de consulta do Esquadro 3D (móveis planejados). Todas só leem ou simulam: nada é gravado, nenhum "
    "orçamento é emitido. Medidas em mm, dinheiro em centavos. Use listar_projetos para achar o id de um projeto."
)


class _Url(BaseModel):
    # Sem isso o pydantic acrescenta "/" a uma URL sem caminho, e o `issuer` da PRM deixaria de ser igual, byte a byte, ao
    # do Zitadel (RFC 8414 §3.3 compara o emissor exatamente).
    model_config = ConfigDict(url_preserve_empty_path=True)
    url: AnyHttpUrl


def url_exata(valor: str) -> AnyHttpUrl:
    return _Url.model_validate({"url": valor}).url


def escopos_suportados(audiencia: str) -> list[str]:
    """Escopos que o cliente pede ao Zitadel (R13.1), os mesmos efeitos dos que o BFF pede:

    `urn:zitadel:iam:user:resourceowner` põe a organização (o tenant) no token. Sem ela, o token é recusado.
    `urn:zitadel:iam:org:project:id:<projeto>:aud` põe o projeto no `aud`, e `urn:zitadel:iam:org:projects:roles`, os papéis.
    `offline_access` dá o refresh token, para o agente não pedir login a cada hora.
    """
    return [
        "openid",
        "offline_access",
        "urn:zitadel:iam:user:resourceowner",
        f"urn:zitadel:iam:org:project:id:{audiencia}:aud",
        "urn:zitadel:iam:org:projects:roles",
    ]


class VerificadorMcp:
    """`TokenVerifier` do SDK: a mesma validação do ia-svc (`Autenticador.validar`) e o `client_id` do cliente MCP.

    O Zitadel põe `client_id` no token de acesso JWT; `azp` é aceito quando `client_id` não vem. Token de outro aplicativo
    do projeto (o editor, pelo BFF) → None → 401 (T-SPEC-006-24). Falha ao buscar as chaves → `JwksIndisponivel`, que a
    porta transforma em 503 (não é culpa do token).
    """

    def __init__(self, autenticador: Autenticador, client_id: str) -> None:
        self.autenticador = autenticador
        self.client_id = client_id

    async def verify_token(self, token: str) -> TokenMcp | None:
        try:
            identidade, claims = await self.autenticador.validar(token)
        except TokenInvalido as e:
            log.info("token recusado no /mcp", extra={"motivo": str(e)})
            return None
        cliente = claims.get("client_id")
        if not isinstance(cliente, str):
            cliente = claims.get("azp")
        if cliente != self.client_id:
            log.info("token recusado no /mcp", extra={"motivo": "token de outro cliente"})
            return None
        exp = claims.get("exp")
        return TokenMcp(
            token=token,
            client_id=self.client_id,
            scopes=[],
            expires_at=int(exp) if isinstance(exp, int | float) else None,
            subject=identidade.sujeito,
            claims={"iss": claims.get("iss")},
            identidade=identidade,
        )


def _problema(status: int, codigo: str, titulo: str, caminho: str) -> JSONResponse:
    corpo = {"type": f"{TIPO_BASE}{codigo}", "title": titulo, "status": status, "codigo": codigo, "instance": caminho}
    return JSONResponse(corpo, status_code=status, media_type="application/problem+json")


class Desligado:
    """`/mcp` e PRM quando o servidor MCP não está configurado: 503, sem tocar em token nem em fonte."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        await _problema(503, "MCP_DESLIGADO", "Servidor MCP desligado", scope["path"])(scope, receive, send)


class Porta:
    """Primeira camada do `/mcp`: chaves do Zitadel fora → 503 (e não 401, que mandaria o cliente refazer o login)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        iniciou = False

        async def enviar(mensagem: Any) -> None:
            nonlocal iniciou
            if mensagem["type"] == "http.response.start":
                iniciou = True
            await send(mensagem)

        try:
            await self.app(scope, receive, enviar)
        except JwksIndisponivel:
            log.error("chaves do provedor de identidade indisponíveis no /mcp")
            if iniciou:  # pragma: no cover — a autenticação acontece antes de qualquer resposta
                raise
            await _problema(503, "SERVICO_INDISPONIVEL", "Serviço indisponível", scope["path"])(scope, receive, send)


def criar_servidor(config: Config, ferramentas: Ferramentas) -> MCPServer[Any]:
    servidor: MCPServer[Any] = MCPServer(
        name="esquadro", title="Esquadro 3D", version=config.versao, instructions=INSTRUCOES, log_level="WARNING"
    )
    ferramentas.registrar(servidor)
    return servidor


def montar_mcp(
    app: FastAPI, config: Config, autenticador: Autenticador | None, ferramentas: Ferramentas
) -> AbstractAsyncContextManager[None] | None:
    """Registra `/mcp` e a PRM no app. Devolve o ciclo de vida do gerenciador do SDK (o `lifespan` do app o executa),
    ou None quando o MCP está desligado."""
    if autenticador is None or config.mcp_recurso is None or config.mcp_client_id is None:
        log.warning(
            "servidor MCP desligado: defina IA_MCP_RECURSO e IA_MCP_CLIENT_ID (script configurar-zitadel-mcp.py)",
            extra={"recurso": config.mcp_recurso is not None, "clientId": config.mcp_client_id is not None},
        )
        desligado = Desligado()
        app.router.routes.append(Route(CAMINHO_MCP_PADRAO, endpoint=desligado))
        app.router.routes.append(Route(CAMINHO_PRM_PADRAO, endpoint=desligado))
        return None

    recurso = url_exata(config.mcp_recurso)
    partes = urlsplit(config.mcp_recurso)
    url_prm = build_resource_metadata_url(recurso)
    seguranca = TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=[partes.netloc],
        allowed_origins=[f"{partes.scheme}://{partes.netloc}", *ORIGENS_CLIENTES],
    )
    servidor = criar_servidor(config, ferramentas)
    # Cria o gerenciador de transporte (sem estado, JSON); a Starlette devolvida não é usada: as rotas vão no app FastAPI.
    servidor.streamable_http_app(
        streamable_http_path=partes.path,
        stateless_http=True,
        json_response=True,
        transport_security=seguranca,
        max_request_body_size=LIMITE_CORPO,
    )
    gerenciador = servidor.session_manager

    verificador = VerificadorMcp(autenticador, config.mcp_client_id)
    protegido: ASGIApp = RequireAuthMiddleware(StreamableHTTPASGIApp(gerenciador), [], url_prm)
    protegido = AuthContextMiddleware(protegido)
    protegido = AuthenticationMiddleware(protegido, backend=BearerAuthBackend(verificador))
    app.router.routes.append(Route(partes.path, endpoint=Porta(protegido)))
    app.router.routes.extend(
        create_protected_resource_routes(
            resource_url=recurso,
            authorization_servers=[url_exata(config.oidc_issuer)],
            scopes_supported=escopos_suportados(config.oidc_audiencia),
            resource_name="Esquadro 3D",
        )
    )
    app.state.servidor_mcp = servidor
    log.info("servidor MCP ligado", extra={"recurso": config.mcp_recurso, "prm": str(url_prm)})
    return gerenciador.run()


__all__ = ["VerificadorMcp", "criar_servidor", "escopos_suportados", "montar_mcp"]
