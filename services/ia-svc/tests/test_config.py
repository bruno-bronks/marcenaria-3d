"""Configuração: chave opcional (nunca exposta), padrões do F5.0 e recusa de valores inválidos."""

from __future__ import annotations

from decimal import Decimal

import pytest

from ia_svc.config import ErroDeConfiguracao, ler_config

from .conftest import env_base


def test_padroes_e_chave_ausente_nao_impede_a_partida() -> None:
    c = ler_config({"OIDC_ISSUER": "https://auth.bronks.ia.br", "OIDC_AUDIENCE": "398864433880760367"})
    assert c.porta == 8080
    assert c.upstream_projeto == "http://projeto-svc"
    assert c.upstream_producao == "http://producao-svc"
    assert c.ia_modelo == "claude-opus-5-5"
    assert c.ia_esforco == "low"
    assert c.cotacao_usd_brl == Decimal("5.80")
    assert c.nivel_log == "INFO"
    assert c.anthropic_api_key is None
    assert not c.tem_chave


@pytest.mark.parametrize("valor", ["", "   "])
def test_chave_vazia_e_ausente(valor: str) -> None:
    assert not ler_config(env_base(ANTHROPIC_API_KEY=valor)).tem_chave


def test_chave_nunca_no_repr() -> None:
    # Valor montado em tempo de execução: um literal parecido com chave dispara o Gitleaks (falso positivo).
    ficticia = "-".join(["valor", "ficticio", "123"])
    c = ler_config(env_base(ANTHROPIC_API_KEY=ficticia))
    assert c.tem_chave
    assert ficticia not in repr(c)
    assert ficticia not in str(c)


@pytest.mark.parametrize(
    ("nivel", "esperado"), [("warn", "WARNING"), ("fatal", "CRITICAL"), ("debug", "DEBUG"), ("silent", "CRITICAL")]
)
def test_niveis_do_pino(nivel: str, esperado: str) -> None:
    assert ler_config(env_base(LOG_LEVEL=nivel)).nivel_log == esperado


@pytest.mark.parametrize(
    ("extra", "mensagem"),
    [
        ({"OIDC_ISSUER": ""}, "OIDC_ISSUER"),
        ({"OIDC_ISSUER": "http://auth.bronks.ia.br"}, "OIDC_ISSUER"),
        ({"OIDC_ISSUER": "https://auth.bronks.ia.br/"}, "OIDC_ISSUER"),
        ({"OIDC_AUDIENCE": "a b"}, "OIDC_AUDIENCE"),
        ({"PORT": "0"}, "PORT"),
        ({"PORT": "abc"}, "PORT"),
        ({"LOG_LEVEL": "verboso"}, "LOG_LEVEL"),
        ({"IA_ESFORCO": "nenhum"}, "IA_ESFORCO"),
        ({"IA_MODELO": "Modelo Com Espaço"}, "IA_MODELO"),
        ({"COTACAO_USD_BRL": "abc"}, "COTACAO_USD_BRL"),
        ({"COTACAO_USD_BRL": "-1"}, "COTACAO_USD_BRL"),
        ({"COTACAO_USD_BRL": "NaN"}, "COTACAO_USD_BRL"),
        ({"UPSTREAM_PROJETO": "http://projeto-svc/"}, "UPSTREAM_PROJETO"),
        ({"UPSTREAM_PRODUCAO": "file:///etc/passwd"}, "UPSTREAM_PRODUCAO"),
    ],
)
def test_valores_invalidos(extra: dict[str, str], mensagem: str) -> None:
    with pytest.raises(ErroDeConfiguracao, match=mensagem):
        ler_config(env_base(**extra))


def test_issuer_local_para_desenvolvimento() -> None:
    assert ler_config(env_base(OIDC_ISSUER="http://127.0.0.1:8081")).oidc_issuer == "http://127.0.0.1:8081"


# ---------- servidor MCP (SPEC-006 R13, ADR-0026) ----------
def test_mcp_desligado_por_padrao() -> None:
    c = ler_config(env_base())
    assert c.mcp_recurso is None
    assert c.mcp_client_id is None
    assert not c.mcp_ligado


def test_mcp_ligado_com_recurso_e_cliente() -> None:
    c = ler_config(env_base(IA_MCP_RECURSO="https://marcenaria.bronks.ia.br/mcp", IA_MCP_CLIENT_ID="312909075212468632@esquadro"))
    assert c.mcp_ligado
    assert c.mcp_recurso == "https://marcenaria.bronks.ia.br/mcp"
    assert c.mcp_client_id == "312909075212468632@esquadro"


def test_mcp_sem_cliente_fica_desligado_mesmo_com_recurso() -> None:
    # O Secret/ConfigMap opcional `ia-mcp` ainda não existe: a variável vem vazia.
    assert not ler_config(env_base(IA_MCP_RECURSO="https://marcenaria.bronks.ia.br/mcp", IA_MCP_CLIENT_ID=" ")).mcp_ligado


def test_mcp_recurso_local_para_desenvolvimento() -> None:
    assert ler_config(env_base(IA_MCP_RECURSO="http://127.0.0.1:8080/mcp")).mcp_recurso == "http://127.0.0.1:8080/mcp"


@pytest.mark.parametrize(
    "extra",
    [
        {"IA_MCP_RECURSO": "http://marcenaria.bronks.ia.br/mcp"},
        {"IA_MCP_RECURSO": "https://marcenaria.bronks.ia.br"},
        {"IA_MCP_RECURSO": "https://marcenaria.bronks.ia.br/mcp/"},
        {"IA_MCP_RECURSO": "https://marcenaria.bronks.ia.br/mcp?x=1"},
        {"IA_MCP_CLIENT_ID": "cliente com espaço"},
        {"IA_MCP_CLIENT_ID": "x" * 129},
    ],
)
def test_mcp_valores_invalidos(extra: dict[str, str]) -> None:
    with pytest.raises(ErroDeConfiguracao, match="IA_MCP"):
        ler_config(env_base(**extra))
