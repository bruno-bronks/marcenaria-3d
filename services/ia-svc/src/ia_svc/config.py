"""Configuração somente por variáveis de ambiente (12-factor), validada na partida.

A chave da Anthropic é OPCIONAL: sem ela o serviço sobe e responde `disponivel: false` com motivo `sem-chave`
(ADR-0023 §10). Ela nunca aparece em `repr`, em log nem em mensagem de erro.

O servidor MCP (SPEC-006 R13, ADR-0026) também é opcional: só liga com `IA_MCP_RECURSO` (URL pública do `/mcp`) E
`IA_MCP_CLIENT_ID` (o aplicativo "Esquadro MCP" no Zitadel). Sem um dos dois, o `/mcp` responde 503 e o resto segue.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import Literal

Esforco = Literal["low", "medium", "high", "xhigh", "max"]
ESFORCOS: tuple[Esforco, ...] = ("low", "medium", "high", "xhigh", "max")
NIVEIS_LOG = ("CRITICAL", "ERROR", "WARNING", "INFO", "DEBUG")

# Mesmas regras dos serviços TypeScript: issuer https://<domínio> sem barra no fim; http só em 127.0.0.1/localhost.
_URL_SEGURA = re.compile(r"https://[a-z0-9.-]+(:[0-9]+)?")
_URL_LOCAL = re.compile(r"http://(127\.0\.0\.1|localhost)(:[0-9]+)?")
# Serviços dentro do cluster (http://projeto-svc) ou locais nos testes.
_URL_UPSTREAM = re.compile(r"https?://[a-z0-9.-]+(:[0-9]+)?")
_AUDIENCIA = re.compile(r"[A-Za-z0-9_-]{1,64}")
_MODELO = re.compile(r"[a-z0-9][a-z0-9.-]{0,63}")
# URL do recurso MCP (RFC 9728 `resource`): https://<domínio>/<caminho>, sem query, fragmento nem barra no fim.
_RECURSO_SEGURO = re.compile(r"https://[a-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._~-]+)+")
_RECURSO_LOCAL = re.compile(r"http://(127\.0\.0\.1|localhost)(:[0-9]+)?(/[A-Za-z0-9._~-]+)+")
# Client id do Zitadel (ex.: 312909075212468632@esquadro): não é segredo.
_CLIENTE_MCP = re.compile(r"[A-Za-z0-9@._-]{1,128}")


class ErroDeConfiguracao(ValueError):
    """Variável de ambiente ausente ou inválida (o processo não deve subir)."""


@dataclass(frozen=True)
class Config:
    porta: int
    nivel_log: str
    versao: str
    oidc_issuer: str
    oidc_audiencia: str
    upstream_projeto: str
    upstream_producao: str
    ia_modelo: str
    ia_esforco: Esforco
    cotacao_usd_brl: Decimal
    # Servidor MCP (R13): os dois juntos ligam o `/mcp`; sem um deles, o `/mcp` responde 503 (desligado).
    mcp_recurso: str | None = None
    mcp_client_id: str | None = None
    # repr=False: a chave nunca sai num log de depuração do objeto de configuração.
    anthropic_api_key: str | None = field(default=None, repr=False)

    @property
    def tem_chave(self) -> bool:
        return bool(self.anthropic_api_key)

    @property
    def mcp_ligado(self) -> bool:
        return self.mcp_recurso is not None and self.mcp_client_id is not None


def _nivel_log(valor: str) -> str:
    # Aceita os nomes do pino (TS) para manter os mesmos valores nos values.yaml.
    equivalentes = {"FATAL": "CRITICAL", "WARN": "WARNING", "TRACE": "DEBUG", "SILENT": "CRITICAL"}
    nivel = equivalentes.get(valor.upper(), valor.upper())
    if nivel not in NIVEIS_LOG:
        raise ErroDeConfiguracao(f"LOG_LEVEL inválido: {valor}")
    return nivel


def ler_config(env: Mapping[str, str]) -> Config:
    def obrigatoria(nome: str) -> str:
        valor = env.get(nome)
        if not valor:
            raise ErroDeConfiguracao(f"variável obrigatória ausente: {nome}")
        return valor

    try:
        porta = int(env.get("PORT", "8080"))
    except ValueError:
        raise ErroDeConfiguracao(f"PORT inválida: {env.get('PORT')}") from None
    if not 1 <= porta <= 65535:
        raise ErroDeConfiguracao(f"PORT inválida: {porta}")

    issuer = obrigatoria("OIDC_ISSUER")
    if not (_URL_SEGURA.fullmatch(issuer) or _URL_LOCAL.fullmatch(issuer)):
        raise ErroDeConfiguracao("OIDC_ISSUER precisa ser https://<domínio>, sem barra no fim")
    audiencia = obrigatoria("OIDC_AUDIENCE")
    if not _AUDIENCIA.fullmatch(audiencia):
        raise ErroDeConfiguracao("OIDC_AUDIENCE inválida")

    upstreams: dict[str, str] = {}
    for nome, padrao in (("UPSTREAM_PROJETO", "http://projeto-svc"), ("UPSTREAM_PRODUCAO", "http://producao-svc")):
        valor = env.get(nome) or padrao
        if not _URL_UPSTREAM.fullmatch(valor):
            raise ErroDeConfiguracao(f"{nome} precisa ser http(s)://<host>[:porta], sem barra no fim")
        upstreams[nome] = valor

    modelo = env.get("IA_MODELO") or "claude-opus-5-5"
    if not _MODELO.fullmatch(modelo):
        raise ErroDeConfiguracao("IA_MODELO inválido")
    esforco = env.get("IA_ESFORCO") or "low"
    if esforco not in ESFORCOS:
        raise ErroDeConfiguracao(f"IA_ESFORCO inválido: {esforco} (use {', '.join(ESFORCOS)})")

    try:
        cotacao = Decimal(env.get("COTACAO_USD_BRL") or "5.80")
    except InvalidOperation:
        raise ErroDeConfiguracao("COTACAO_USD_BRL inválida") from None
    if not cotacao.is_finite() or cotacao <= 0:
        raise ErroDeConfiguracao("COTACAO_USD_BRL inválida")

    recurso = (env.get("IA_MCP_RECURSO") or "").strip() or None
    if recurso is not None and not (_RECURSO_SEGURO.fullmatch(recurso) or _RECURSO_LOCAL.fullmatch(recurso)):
        raise ErroDeConfiguracao("IA_MCP_RECURSO precisa ser https://<domínio>/<caminho>, sem barra no fim")
    # Vazio = ausente: o ConfigMap/Secret opcional `ia-mcp` só existe depois do script do Zitadel.
    cliente_mcp = (env.get("IA_MCP_CLIENT_ID") or "").strip() or None
    if cliente_mcp is not None and not _CLIENTE_MCP.fullmatch(cliente_mcp):
        raise ErroDeConfiguracao("IA_MCP_CLIENT_ID inválido")

    # Vazio = ausente (Secret opcional não montado ou chave em branco): a IA fica indisponível, o serviço sobe.
    chave = (env.get("ANTHROPIC_API_KEY") or "").strip() or None

    return Config(
        porta=porta,
        nivel_log=_nivel_log(env.get("LOG_LEVEL") or "info"),
        versao=env.get("SERVICE_VERSION") or "0.0.0-dev",
        oidc_issuer=issuer,
        oidc_audiencia=audiencia,
        upstream_projeto=upstreams["UPSTREAM_PROJETO"],
        upstream_producao=upstreams["UPSTREAM_PRODUCAO"],
        ia_modelo=modelo,
        ia_esforco=esforco,
        cotacao_usd_brl=cotacao,
        mcp_recurso=recurso,
        mcp_client_id=cliente_mcp,
        anthropic_api_key=chave,
    )
