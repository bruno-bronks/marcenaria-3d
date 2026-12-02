"""Servidor MCP (SPEC-006 R13, R25; ADR-0026; Z42): descoberta, autenticação, papéis, limite, auditoria e lista de saída.

Tudo pelo HTTP de verdade do app (FastAPI + SDK `mcp`), com o Zitadel trocado por um emissor RS256 local e as fontes por
um `httpx.MockTransport` que grava cada chamada (tests/falsos_mcp.py). Nada sai para a rede, e não há chave da Anthropic.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from ia_svc.config import ler_config
from ia_svc.creditos import ClienteCreditos
from ia_svc.ferramentas_mcp import PAPEIS_POR_FERRAMENTA, Ferramentas, LimiteChamadas
from ia_svc.fontes_mcp import ClienteFontes, FonteNaoEncontrada, RotaProibida
from ia_svc.identidade import autenticador_oidc
from ia_svc.main import criar_app
from ia_svc.modelo import ClienteModelo
from ia_svc.servidor_mcp import VerificadorMcp, escopos_suportados

from .conftest import CLAIM_PAPEIS, ISSUER, ORG, OUTRA_ORG, PROJETO, URL_CHAVES, Emissor, env_base
from .falsos_mcp import CLIENTE_MCP, HOST, PERMITIDAS, PRODUCAO_SVC, PROJETO_SVC, RECURSO, Fontes

URL_PRM = "https://marcenaria.bronks.ia.br/.well-known/oauth-protected-resource/mcp"
CABECALHOS = {"accept": "application/json, text/event-stream", "content-type": "application/json"}
FERRAMENTAS = tuple(PAPEIS_POR_FERRAMENTA)


def env_mcp(**extra: str) -> dict[str, str]:
    return env_base(UPSTREAM_PRODUCAO=PRODUCAO_SVC, IA_MCP_RECURSO=RECURSO, IA_MCP_CLIENT_ID=CLIENTE_MCP, **extra)


def montar(
    fontes: Fontes,
    emissor: Emissor,
    *,
    env: dict[str, str] | None = None,
    limite: LimiteChamadas | None = None,
    jwks: Callable[[httpx.Request], httpx.Response] | None = None,
) -> FastAPI:
    config = ler_config(env or env_mcp())

    def chaves(req: httpx.Request) -> httpx.Response:
        assert str(req.url) == URL_CHAVES
        return httpx.Response(200, json=emissor.jwks)

    http_identidade = httpx.AsyncClient(transport=httpx.MockTransport(jwks or chaves))
    http_fontes = httpx.AsyncClient(transport=httpx.MockTransport(fontes))
    return criar_app(
        config,
        autenticador_oidc(ISSUER, PROJETO, http_identidade),
        ClienteCreditos(PROJETO_SVC, http_identidade),
        ClienteModelo(config),
        ferramentas_mcp=Ferramentas(ClienteFontes(PROJETO_SVC, PRODUCAO_SVC, http_fontes), limite),
    )


@asynccontextmanager
async def aberto(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=f"https://{HOST}") as c,
    ):
        yield c


def token(emissor: Emissor, *papeis: str, org: str = ORG, cliente: str | None = CLIENTE_MCP, sub: str = "u1", **kw: Any) -> str:
    claims: dict[str, Any] = {CLAIM_PAPEIS: {p: {org: "esquadro.exemplo.com"} for p in papeis}}
    if cliente is not None:
        claims["client_id"] = cliente
    claims.update(kw)
    return emissor.token(claims, org=org, sub=sub)


def rpc(metodo: str, params: dict[str, Any] | None = None, id_: int = 1) -> dict[str, Any]:
    corpo: dict[str, Any] = {"jsonrpc": "2.0", "id": id_, "method": metodo}
    if params is not None:
        corpo["params"] = params
    return corpo


async def chamar(c: httpx.AsyncClient, tok: str, nome: str, args: dict[str, Any] | None = None) -> dict[str, Any]:
    r = await c.post(
        "/mcp",
        headers={**CABECALHOS, "authorization": f"Bearer {tok}"},
        json=rpc("tools/call", {"name": nome, "arguments": args or {}}),
    )
    assert r.status_code == 200, r.text
    resultado: dict[str, Any] = r.json()["result"]
    return resultado


def erro_de(resultado: dict[str, Any]) -> str:
    assert resultado["isError"] is True
    codigo: str = resultado["structuredContent"]["erro"]
    assert codigo in resultado["content"][0]["text"]
    return codigo


@pytest.fixture
def fontes() -> Fontes:
    return Fontes()


# ---------- descoberta e autenticação (T-SPEC-006-23, T-SPEC-006-24) ----------
async def test_prm_rfc_9728(fontes: Fontes, emissor: Emissor) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        r = await c.get("/.well-known/oauth-protected-resource/mcp")
    assert r.status_code == 200
    assert r.json() == {
        "resource": RECURSO,
        "authorization_servers": [ISSUER],  # exatamente o emissor do Zitadel, sem barra no fim (RFC 8414 §3.3)
        "scopes_supported": [
            "openid",
            "offline_access",
            "urn:zitadel:iam:user:resourceowner",  # sem ela o token não traz a organização (tenant) e é recusado
            f"urn:zitadel:iam:org:project:id:{PROJETO}:aud",
            "urn:zitadel:iam:org:projects:roles",
        ],
        "bearer_methods_supported": ["header"],
        "resource_name": "Esquadro 3D",
    }
    assert escopos_suportados(PROJETO) == r.json()["scopes_supported"]
    assert fontes.chamadas == []


@pytest.mark.parametrize(
    "cabecalho",
    [None, "Bearer lixo", "Basic dXNlcjpzZW5oYQ==", "Bearer "],
    ids=["sem-token", "token-invalido", "basic", "vazio"],
)
async def test_401_com_resource_metadata(fontes: Fontes, emissor: Emissor, cabecalho: str | None) -> None:
    hdr = {**CABECALHOS, **({"authorization": cabecalho} if cabecalho else {})}
    async with aberto(montar(fontes, emissor)) as c:
        r = await c.post("/mcp", headers=hdr, json=rpc("tools/list"))
    assert r.status_code == 401
    assert r.headers["www-authenticate"].startswith("Bearer ")
    assert f'resource_metadata="{URL_PRM}"' in r.headers["www-authenticate"]
    assert fontes.chamadas == []


@pytest.mark.parametrize(
    "variacao",
    [
        {"cliente": "312909075212468999@esquadro"},  # outro aplicativo do projeto: o editor (T-SPEC-006-24)
        {"cliente": None},  # sem client_id nem azp
        {"cliente": None, "azp": "312909075212468999@esquadro"},
        {"cliente": "312909075212468999@esquadro", "azp": CLIENTE_MCP},  # client_id manda; azp não salva
    ],
    ids=["editor", "sem-cliente", "azp-de-outro", "client-id-de-outro"],
)
async def test_token_de_outro_cliente_401(fontes: Fontes, emissor: Emissor, variacao: dict[str, Any]) -> None:
    tok = token(emissor, "dono", **variacao)
    async with aberto(montar(fontes, emissor)) as c:
        r = await c.post("/mcp", headers={**CABECALHOS, "authorization": f"Bearer {tok}"}, json=rpc("tools/list"))
    assert r.status_code == 401
    assert "resource_metadata=" in r.headers["www-authenticate"]
    assert fontes.chamadas == []


async def test_azp_vale_quando_nao_ha_client_id(fontes: Fontes, emissor: Emissor) -> None:
    tok = token(emissor, "leitura", cliente=None, azp=CLIENTE_MCP)
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, tok, "listar_projetos")
    assert res["isError"] is False


async def test_token_de_outra_chave_e_de_outro_projeto_401(fontes: Fontes, emissor: Emissor, outro_emissor: Emissor) -> None:
    forjado = token(outro_emissor, "dono")
    outro_aud = emissor.token({"client_id": CLIENTE_MCP}, aud="999999999999999999")
    async with aberto(montar(fontes, emissor)) as c:
        for tok in (forjado, outro_aud):
            r = await c.post("/mcp", headers={**CABECALHOS, "authorization": f"Bearer {tok}"}, json=rpc("tools/list"))
            assert r.status_code == 401
    assert fontes.chamadas == []


async def test_jwks_fora_503_e_nao_401(fontes: Fontes, emissor: Emissor, caplog: pytest.LogCaptureFixture) -> None:
    def fora(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("sem rede")

    async with aberto(montar(fontes, emissor, jwks=fora)) as c:
        r = await c.post(
            "/mcp", headers={**CABECALHOS, "authorization": f"Bearer {token(emissor, 'dono')}"}, json=rpc("tools/list")
        )
    assert r.status_code == 503
    assert r.json()["codigo"] == "SERVICO_INDISPONIVEL"
    assert "chaves do provedor de identidade indisponíveis no /mcp" in caplog.text


@pytest.mark.parametrize("env", [env_base(), env_base(IA_MCP_RECURSO=RECURSO)], ids=["nada", "sem-client-id"])
async def test_desligado_503_e_o_resto_segue(
    fontes: Fontes, emissor: Emissor, env: dict[str, str], caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.WARNING)
    async with aberto(montar(fontes, emissor, env=env)) as c:
        r = await c.post(
            "/mcp", headers={**CABECALHOS, "authorization": f"Bearer {token(emissor, 'dono')}"}, json=rpc("tools/list")
        )
        prm = await c.get("/.well-known/oauth-protected-resource/mcp")
        saude = await c.get("/healthz")
    assert r.status_code == 503
    assert r.json()["codigo"] == "MCP_DESLIGADO"
    assert prm.status_code == 503
    assert saude.status_code == 200
    assert "servidor MCP desligado" in caplog.text
    assert fontes.chamadas == []


async def test_funciona_sem_chave_da_anthropic(fontes: Fontes, emissor: Emissor) -> None:
    app = montar(fontes, emissor)
    assert not ler_config(env_mcp()).tem_chave
    async with aberto(app) as c:
        assert (await chamar(c, token(emissor, "leitura"), "listar_projetos"))["isError"] is False


# ---------- DNS rebinding (Host e Origin) ----------
@pytest.mark.parametrize(
    ("extra", "status"),
    [
        ({"host": "atacante.exemplo.com"}, 421),
        ({"host": "127.0.0.1:30084"}, 421),
        ({"origin": "https://atacante.exemplo.com"}, 403),
        ({"origin": "https://claude.ai"}, 200),
        ({"origin": "https://claude.com"}, 200),
        ({"origin": f"https://{HOST}"}, 200),
    ],
)
async def test_host_e_origin(fontes: Fontes, emissor: Emissor, extra: dict[str, str], status: int) -> None:
    hdr = {**CABECALHOS, "authorization": f"Bearer {token(emissor, 'leitura')}", **extra}
    async with aberto(montar(fontes, emissor)) as c:
        r = await c.post("/mcp", headers=hdr, json=rpc("tools/list"))
    assert r.status_code == status


# ---------- lista de ferramentas ----------
async def test_lista_as_seis_ferramentas_somente_leitura(fontes: Fontes, emissor: Emissor) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        r = await c.post(
            "/mcp", headers={**CABECALHOS, "authorization": f"Bearer {token(emissor, 'leitura')}"}, json=rpc("tools/list")
        )
    ferramentas = r.json()["result"]["tools"]
    assert [f["name"] for f in ferramentas] == list(FERRAMENTAS)
    for f in ferramentas:
        assert f["annotations"]["readOnlyHint"] is True
        assert f["annotations"]["destructiveHint"] is False
        assert f["outputSchema"]["type"] == "object"
    assert "Mcp-Session-Id".lower() not in {k.lower() for k in r.headers}  # sem estado


# ---------- papéis por ferramenta (T-SPEC-006-06) ----------
ARGS: dict[str, dict[str, Any]] = {
    "listar_projetos": {},
    "obter_projeto": {"projetoId": "p1"},
    "buscar_catalogo": {"termo": "dobradiça"},
    "calcular_corte": {"projetoId": "p1"},
    "gerar_orcamento": {"projetoId": "p1"},
    "revisar_projeto": {"projetoId": "p1"},
}


@pytest.mark.parametrize("papel", ["dono", "projetista", "producao", "leitura"])
@pytest.mark.parametrize("nome", FERRAMENTAS)
async def test_papeis_por_ferramenta(fontes: Fontes, emissor: Emissor, nome: str, papel: str) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, papel), nome, ARGS[nome])
    if papel in PAPEIS_POR_FERRAMENTA[nome]:
        assert res["isError"] is False, res
    else:
        assert erro_de(res) == "insufficient_scope"
        assert "Papel exigido" in res["structuredContent"]["mensagem"]
        assert fontes.chamadas == []  # recusado antes de qualquer fonte


async def test_producao_no_orcamento_insufficient_scope(fontes: Fontes, emissor: Emissor) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "producao"), "gerar_orcamento", {"projetoId": "p1"})
    assert erro_de(res) == "insufficient_scope"
    assert res["structuredContent"]["mensagem"].endswith("Papel exigido: dono ou projetista.")


async def test_sem_papel_nenhum_nada_passa(fontes: Fontes, emissor: Emissor) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor), "listar_projetos")
    assert erro_de(res) == "insufficient_scope"


async def test_orcamento_null_da_fonte_vira_insufficient_scope(fontes: Fontes, emissor: Emissor) -> None:
    # Papéis divergentes entre os serviços: o producao-svc decide não mostrar valores; a ferramenta não inventa nada.
    fontes.papeis = staticmethod(lambda _req: {"producao"})  # type: ignore[method-assign]
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "dono"), "gerar_orcamento", {"projetoId": "p1"})
    assert erro_de(res) == "insufficient_scope"


# ---------- limite de chamadas (T-SPEC-006-26) ----------
async def test_31a_chamada_no_minuto_rate_limited(fontes: Fontes, emissor: Emissor) -> None:
    agora = [1000.0]
    limite = LimiteChamadas(relogio=lambda: agora[0])
    tok = token(emissor, "leitura")
    async with aberto(montar(fontes, emissor, limite=limite)) as c:
        for _ in range(30):
            assert (await chamar(c, tok, "listar_projetos"))["isError"] is False
        antes = len(fontes.chamadas)
        res = await chamar(c, tok, "listar_projetos")
        assert erro_de(res) == "rate_limited"
        assert len(fontes.chamadas) == antes
        # Outro usuário da mesma empresa tem a própria cota.
        assert (await chamar(c, token(emissor, "leitura", sub="u2"), "listar_projetos"))["isError"] is False
        agora[0] += 60.0
        assert (await chamar(c, tok, "listar_projetos"))["isError"] is False


def test_limite_limpa_usuarios_antigos() -> None:
    agora = [0.0]
    limite = LimiteChamadas(limite=1, relogio=lambda: agora[0])
    for i in range(10_001):
        assert limite.permitir(("t", str(i)))
    agora[0] = 120.0
    assert limite.permitir(("t", "novo"))
    assert len(limite._chamadas) == 1


# ---------- outra empresa (T-SPEC-006-25) e dados do cliente final ----------
@pytest.mark.parametrize("nome", ["obter_projeto", "calcular_corte", "gerar_orcamento", "revisar_projeto"])
async def test_projeto_de_outra_empresa_nao_vaza(fontes: Fontes, emissor: Emissor, nome: str) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "dono"), nome, {"projetoId": "segredo"})
    assert erro_de(res) == "nao_encontrado"
    assert res["structuredContent"] == {"erro": "nao_encontrado", "mensagem": "Projeto não encontrado."}
    assert "Sigiloso" not in json.dumps(res, ensure_ascii=False)


async def test_listar_so_ve_a_propria_empresa(fontes: Fontes, emissor: Emissor) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        minha = await chamar(c, token(emissor, "leitura"), "listar_projetos")
        outra = await chamar(c, token(emissor, "leitura", org=OUTRA_ORG), "listar_projetos")
    assert {p["id"] for p in minha["structuredContent"]["itens"]} == {"p1", "p2"}
    assert {p["id"] for p in outra["structuredContent"]["itens"]} == {"segredo"}


async def test_obter_projeto_resumo_sem_cliente_final(fontes: Fontes, emissor: Emissor) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "leitura"), "obter_projeto", {"projetoId": "p1"})
    assert res["isError"] is False
    tudo = json.dumps(res, ensure_ascii=False)
    for proibido in ("Fulana", "99999", "Rua Secreta", "margem", "lat-esq", "client"):
        assert proibido not in tudo
    s = res["structuredContent"]
    assert s["nome"] == "Cozinha da Ana"
    assert s["revisao"] == 3
    assert s["ambiente"] == {"largura": 3000, "profundidade": 2000, "altura": 2600}
    m1 = s["modulos"][0]
    assert m1["materiais"] == {
        "caixa": {"ref": "DTX-BRD", "nome": "MDF Branco Diamante"},  # catálogo base
        "frente": {"ref": "EMP-NOGAL", "nome": "Nogal da Casa"},  # item da empresa
        "fundo": {"ref": "GEN-MDF6-BR", "nome": "MDF Branco 6 mm (fundo)"},
    }
    assert m1["ferragens"] == {
        "dobradica": {"ref": "BLM-71B3550", "nome": "Dobradiça Clip top Blumotion 110° reta"},
        "corredica": None,
        "puxador": {"ref": "REF-SUMIU", "nome": "REF-SUMIU"},  # fora do catálogo: fica a referência
    }
    assert m1["posicao"] == {"x": 0, "y": 100, "z": 0, "rotacao": 0}
    assert s["modulos"][1]["materiais"] == {"caixa": None, "frente": None, "fundo": None}
    assert res["content"][0]["text"] == "Projeto Cozinha da Ana, revisão 3: ambiente de 3000 × 2000 × 2600 mm, 2 módulos."


async def test_obter_projeto_sem_ambiente_e_sem_y(fontes: Fontes, emissor: Emissor) -> None:
    doc = fontes.projetos[ORG]["p1"]
    doc.pop("room")
    doc["modules"] = [{"id": "m9", "type": "nicho", "w": 400, "h": 300, "d": 300}]
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "leitura"), "obter_projeto", {"projetoId": "p1"})
    assert res["structuredContent"]["ambiente"] is None
    assert res["structuredContent"]["modulos"][0]["nome"] == "nicho"
    assert res["structuredContent"]["modulos"][0]["posicao"]["y"] == 0
    assert res["content"][0]["text"] == "Projeto Cozinha da Ana, revisão 3, 1 módulo."


@pytest.mark.parametrize("pid", ["..", "."])
async def test_id_so_de_pontos_nao_sai(fontes: Fontes, emissor: Emissor, pid: str) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        for nome in ("obter_projeto", "calcular_corte"):
            assert erro_de(await chamar(c, token(emissor, "dono"), nome, {"projetoId": pid})) == "nao_encontrado"
    assert fontes.chamadas == []


# ---------- conteúdo das ferramentas ----------
async def test_listar_busca_sem_acento_e_paginas(fontes: Fontes, emissor: Emissor) -> None:
    fontes.projetos[ORG] = {f"p{i}": {"name": f"Cozinha {i}"} for i in range(5)} | {"x": {"name": "Dormitório São João"}}
    tok = token(emissor, "leitura")
    async with aberto(montar(fontes, emissor)) as c:
        sao = await chamar(c, tok, "listar_projetos", {"busca": "sao JOAO"})
        p1 = await chamar(c, tok, "listar_projetos", {"busca": "cozinha", "limite": 2})
        p3 = await chamar(c, tok, "listar_projetos", {"busca": "cozinha", "limite": 2, "cursor": "4"})
        nada = await chamar(c, tok, "listar_projetos", {"busca": "banheiro"})
        muitos = await chamar(c, tok, "listar_projetos", {"limite": 50})
    assert [p["id"] for p in sao["structuredContent"]["itens"]] == ["x"]
    assert p1["structuredContent"]["proximoCursor"] == "2"
    assert "próxima página" in p1["content"][0]["text"]
    assert p3["structuredContent"] == {"itens": [p3["structuredContent"]["itens"][0]], "proximoCursor": None}
    assert nada["content"][0]["text"] == "Nenhum projeto encontrado."
    assert len(muitos["structuredContent"]["itens"]) == 6
    # Sempre o máximo do projeto-svc; o filtro é local.
    assert {str(r.url.params) for r in fontes.chamadas} == {"limite=100"}


async def test_listar_texto_corta_em_dez(fontes: Fontes, emissor: Emissor) -> None:
    fontes.projetos[ORG] = {f"p{i}": {"name": f"P{i}"} for i in range(12)}
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "leitura"), "listar_projetos")
    assert res["content"][0]["text"].startswith("12 projetos: ")
    assert res["content"][0]["text"].endswith("; …")


async def test_buscar_catalogo(fontes: Fontes, emissor: Emissor) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(
            c, token(emissor, "leitura"), "buscar_catalogo", {"termo": "dobradiça", "tipo": "dobradica", "limite": 5}
        )
        vazio = await chamar(c, token(emissor, "leitura"), "buscar_catalogo", {"termo": "nada"})
    assert json.loads(fontes.chamadas[0].content) == {"termo": "dobradiça", "limite": 5, "tipo": "dobradica"}
    assert json.loads(fontes.chamadas[1].content) == {"termo": "nada", "limite": 10}
    item = res["structuredContent"]["itens"][0]
    assert item == {
        "ref": "BLM-71B3550",
        "nome": "Dobradiça Clip top Blumotion 110° reta",
        "fabricante": "Blum",
        "tipo": "dobradica",
        "precosCentavos": None,
        "precoCentavos": 3890,
        "fitaCentavosPorMetro": None,
        "compatibilidade": {
            "substitutos": [{"ref": "HTT-8645I", "nome": "Dobradiça Sensys 8645i 110° com amortecedor"}],
            "incompativelCom": [],
            "exige": [{"tipo": "espessura_porta", "min": 15, "max": 19}],
        },
    }
    assert res["content"][0]["text"] == "1 item: Dobradiça Clip top Blumotion 110° reta (BLM-71B3550)."
    assert vazio["content"][0]["text"] == "Nenhum item do catálogo encontrado."


@pytest.mark.parametrize(
    "args", [{"termo": "x"}, {"termo": "x" * 101}, {"termo": "abc", "tipo": "geladeira"}, {"termo": "ab", "limite": 21}]
)
async def test_buscar_catalogo_entrada_invalida(fontes: Fontes, emissor: Emissor, args: dict[str, Any]) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "leitura"), "buscar_catalogo", args)
    assert res["isError"] is True
    assert fontes.chamadas == []


@pytest.mark.parametrize("sobra", [False, True])
async def test_calcular_corte(fontes: Fontes, emissor: Emissor, sobra: bool) -> None:
    fontes.tem_sobra = sobra
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "producao"), "calcular_corte", {"projetoId": "p1"})
    corte = res["structuredContent"]["corte"]
    assert corte["totalChapas"] == 3
    assert corte["retalhos"] == [{"material": "DTX-BRD", "espessura": 18, "comprimento": 1200, "largura": 400}]
    assert corte["temSobra"] is sobra
    assert "orcamento" not in res["structuredContent"]
    texto = res["content"][0]["text"]
    assert texto.startswith(
        "Projeto Cozinha da Ana: 3 chapas inteiras, 24 peças e 31,4 m de fita de borda (simulação, nada gravado)."
    )
    assert ("peça maior que a chapa" in texto) is sobra
    assert json.loads(fontes.chamadas[0].content) == {"projetoId": "p1"}


async def test_gerar_orcamento_simulacao_nao_emitida(fontes: Fontes, emissor: Emissor) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "projetista"), "gerar_orcamento", {"projetoId": "p1"})
    s = res["structuredContent"]
    assert s["situacao"] == "simulação, não emitida"
    assert s["orcamento"]["totalCentavos"] == 1234567
    assert res["content"][0]["text"] == (
        "Simulação, não emitida: o projeto Cozinha da Ana sai por R$ 12.345,67 (preço de venda). "
        "Nada foi gravado e nenhum número de orçamento foi gerado."
    )
    assert [(r.method, r.url.path) for r in fontes.chamadas] == [("POST", "/interno/engenharia/simular")]


async def test_revisar_projeto(fontes: Fontes, emissor: Emissor) -> None:
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "leitura"), "revisar_projeto", {"projetoId": "p1"})
    s = res["structuredContent"]
    assert s["porSeveridade"] == {"alta": 1, "media": 0, "baixa": 1}
    assert [a["codigo"] for a in s["achados"]] == ["REV_CORREDICA_LONGA", "REV_APROVEITAMENTO"]
    assert res["content"][0]["text"] == "Projeto Cozinha da Ana: 2 achados (1 de severidade alta, 0 média, 1 baixa)."


async def test_revisar_sem_achados(fontes: Fontes, emissor: Emissor) -> None:
    from .falsos_mcp import simulacao

    sim = simulacao("p1", "Cozinha da Ana", com_orcamento=False) | {"revisao": []}
    fontes.forcar[("POST", "/interno/engenharia/simular")] = lambda _r: httpx.Response(200, json=sim)
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "leitura"), "revisar_projeto", {"projetoId": "p1"})
    assert res["content"][0]["text"] == "Projeto Cozinha da Ana: nenhum problema encontrado pelas regras."


# ---------- erros das fontes: claros e sem detalhe interno ----------
def _resposta(status: int, corpo: Any = None) -> Callable[[httpx.Request], httpx.Response]:
    return lambda _r: httpx.Response(status, json=corpo if corpo is not None else {"detail": "stack trace secreto em /srv/app"})


def _queda(_r: httpx.Request) -> httpx.Response:
    raise httpx.ConnectTimeout("timeout em 10.43.0.12")


@pytest.mark.parametrize(
    ("forcado", "codigo"),
    [
        (_resposta(503), "indisponivel"),
        (_resposta(500), "indisponivel"),
        (_resposta(413), "indisponivel"),
        (_queda, "indisponivel"),
        (_resposta(200, {"inesperado": True}), "indisponivel"),
        (_resposta(401), "nao_autenticado"),
        (_resposta(403), "insufficient_scope"),
        (_resposta(422, {"codigo": "PROJETO_NAO_PROCESSAVEL"}), "projeto_nao_processavel"),
        (_resposta(422, {"codigo": "REQUISICAO_INVALIDA"}), "entrada_invalida"),
        (_resposta(422, {"codigo": "coisa estranha"}), "entrada_invalida"),
        (lambda _r: httpx.Response(422, content=b"nao e json"), "entrada_invalida"),
    ],
)
async def test_erros_da_simulacao(
    fontes: Fontes, emissor: Emissor, forcado: Callable[[httpx.Request], httpx.Response], codigo: str
) -> None:
    fontes.forcar[("POST", "/interno/engenharia/simular")] = forcado
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "dono"), "calcular_corte", {"projetoId": "p1"})
    assert erro_de(res) == codigo
    tudo = json.dumps(res, ensure_ascii=False)
    for interno in ("secreto", "/srv", "10.43", "timeout", "status"):
        assert interno not in tudo


@pytest.mark.parametrize(
    ("chave", "nome", "args"),
    [
        (("GET", "/v1/projetos"), "listar_projetos", {}),
        (("GET", "/v1/catalogo/itens"), "obter_projeto", {"projetoId": "p1"}),
        (("POST", "/interno/catalogo/buscar"), "buscar_catalogo", {"termo": "mdf"}),
    ],
)
async def test_erros_das_outras_fontes(
    fontes: Fontes, emissor: Emissor, chave: tuple[str, str], nome: str, args: dict[str, Any]
) -> None:
    fontes.forcar[chave] = _resposta(503)
    async with aberto(montar(fontes, emissor)) as c:
        assert erro_de(await chamar(c, token(emissor, "dono"), nome, args)) == "indisponivel"


async def test_falha_inesperada_vira_indisponivel_com_log(
    fontes: Fontes, emissor: Emissor, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    async def explode(*_a: Any) -> Any:
        raise RuntimeError("detalhe interno")

    monkeypatch.setattr(ClienteFontes, "listar_projetos", explode)
    async with aberto(montar(fontes, emissor)) as c:
        res = await chamar(c, token(emissor, "dono"), "listar_projetos")
    assert erro_de(res) == "indisponivel"
    assert "detalhe interno" not in json.dumps(res)
    assert "falha inesperada na ferramenta MCP" in caplog.text


async def test_ferramenta_fora_do_transporte_sem_token(fontes: Fontes) -> None:
    # Chamada direta (sem o middleware do SDK): sem token no contexto, a ferramenta recusa.
    ferramentas = Ferramentas(ClienteFontes(PROJETO_SVC, PRODUCAO_SVC, httpx.AsyncClient(transport=httpx.MockTransport(fontes))))
    res = await ferramentas.listar_projetos()
    assert res.is_error
    assert res.structured_content == {"erro": "nao_autenticado", "mensagem": "Conecte o Esquadro para usar esta ferramenta."}


# ---------- cliente das fontes: lista fechada também do lado de quem envia ----------
async def test_cliente_recusa_rota_fora_da_lista(fontes: Fontes) -> None:
    cliente = ClienteFontes(PROJETO_SVC, PRODUCAO_SVC, httpx.AsyncClient(transport=httpx.MockTransport(fontes)))
    for rota in (
        ("DELETE", "/v1/projetos/{id}"),
        ("PUT", "/v1/projetos/{id}"),
        ("POST", "/v1/projetos"),
        ("POST", "/interno/creditos-ia/consumos"),
    ):
        with pytest.raises(RotaProibida):
            await cliente._enviar(rota, "Bearer x", id_projeto="p1")
    with pytest.raises(FonteNaoEncontrada):
        await cliente._enviar(("GET", "/v1/projetos/{id}"), "Bearer x", id_projeto="a/b")
    with pytest.raises(FonteNaoEncontrada):
        await cliente.simular("Bearer x", "..")
    assert fontes.chamadas == []


async def test_verificador_monta_o_token_do_sdk(emissor: Emissor) -> None:
    http = httpx.AsyncClient(transport=httpx.MockTransport(lambda _r: httpx.Response(200, json=emissor.jwks)))
    v = VerificadorMcp(autenticador_oidc(ISSUER, PROJETO, http), CLIENTE_MCP)
    t = await v.verify_token(token(emissor, "dono", sub="u7"))
    assert t is not None
    assert (t.client_id, t.subject, t.scopes, t.claims) == (CLIENTE_MCP, "u7", [], {"iss": ISSUER})
    assert t.identidade.papeis == ("dono",)
    assert isinstance(t.expires_at, int)
    assert await v.verify_token("lixo") is None


# ---------- auditoria ----------
async def test_log_de_auditoria_sem_argumentos_livres(fontes: Fontes, emissor: Emissor, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="ia_svc")
    tok = token(emissor, "producao", sub="u42")
    async with aberto(montar(fontes, emissor)) as c:
        await chamar(c, tok, "listar_projetos", {"busca": "texto livre do agente"})
        await chamar(c, tok, "buscar_catalogo", {"termo": "outro texto livre"})
        await chamar(c, tok, "gerar_orcamento", {"projetoId": "p1"})
    registros = [r for r in caplog.records if r.getMessage() == "mcp.ferramenta"]
    vistos = [(vars(r)["mcp.ferramenta"], vars(r)["resultado"], vars(r).get("projetoId")) for r in registros]
    assert vistos == [
        ("listar_projetos", "ok", None),
        ("buscar_catalogo", "ok", None),
        ("gerar_orcamento", "insufficient_scope", "p1"),
    ]
    for r in registros:
        assert vars(r)["sujeito"] == "u42"
        assert vars(r)["tenant"]
        assert isinstance(vars(r)["ms"], float)
    fontes_log = [vars(r)["mcp.rota"] for r in caplog.records if r.getMessage() == "mcp.fonte"]
    assert fontes_log == ["GET /v1/projetos", "POST /interno/catalogo/buscar"]
    assert "texto livre" not in caplog.text
    assert tok not in caplog.text


# ---------- Z42: propriedade da lista de saída ----------
TEXTO = st.text(st.characters(codec="utf-8", exclude_categories=("Cs",)), max_size=120)
ARGUMENTO = st.one_of(
    TEXTO,
    st.integers(min_value=-5, max_value=200),
    st.none(),
    st.sampled_from(["p1", "segredo", "..", "../interno/creditos-ia/consumos", "p1?x=1", "p1#a", "%2e%2e", "a" * 64, "a" * 65]),
)
CHAMADA = st.tuples(
    st.sampled_from([*FERRAMENTAS, "apagar_projeto", "emitir_orcamento"]),
    st.dictionaries(st.sampled_from(["projetoId", "busca", "limite", "cursor", "termo", "tipo", "extra"]), ARGUMENTO, max_size=4),
    st.sampled_from(["dono", "projetista", "producao", "leitura"]),
)


def _permitida(req: httpx.Request) -> bool:
    base = f"{req.url.scheme}://{req.url.host}"
    return any(req.method == m and base == b and padrao.fullmatch(req.url.path) for m, b, padrao in PERMITIDAS)


@settings(max_examples=40, deadline=None, suppress_health_check=[HealthCheck.function_scoped_fixture, HealthCheck.too_slow])
@given(chamadas=st.lists(CHAMADA, min_size=1, max_size=4))
def test_z42_so_chamadas_da_lista_e_sempre_com_o_token_do_usuario(
    emissor: Emissor, chamadas: list[tuple[str, dict[str, Any], str]]
) -> None:
    fontes = Fontes()

    async def rodar() -> dict[str, str]:
        tokens: dict[str, str] = {}
        async with aberto(montar(fontes, emissor)) as c:
            for i, (nome, args, papel) in enumerate(chamadas):
                tok = token(emissor, papel, sub=f"u{i}")
                tokens[f"u{i}"] = tok
                r = await c.post(
                    "/mcp",
                    headers={**CABECALHOS, "authorization": f"Bearer {tok}"},
                    json=rpc("tools/call", {"name": nome, "arguments": args}, id_=i + 1),
                )
                assert r.status_code == 200
                corpo = r.json()
                assert "result" in corpo or "error" in corpo
        return tokens

    tokens = asyncio.run(rodar())
    autorizados = {f"Bearer {t}" for t in tokens.values()}
    for req in fontes.chamadas:
        assert _permitida(req), f"chamada fora da lista: {req.method} {req.url}"
        assert req.headers["authorization"] in autorizados
        assert not req.url.query or req.url.path == "/v1/projetos"


# ---------- partida pelo ambiente (como no pod) ----------
async def test_app_do_ambiente_com_mcp_mantem_os_logs_em_json(monkeypatch: pytest.MonkeyPatch) -> None:
    import ia_svc.main as principal
    from ia_svc.logs import FormatoJson

    raiz = logging.getLogger()
    monkeypatch.setattr(raiz, "handlers", list(raiz.handlers))
    monkeypatch.setattr(raiz, "level", raiz.level)
    app = principal.criar_app_do_ambiente(env_mcp())
    # O MCPServer chama logging.basicConfig: com a raiz já configurada em JSON, nada muda (nenhum handler do rich).
    assert [type(h.formatter) for h in raiz.handlers] == [FormatoJson]
    caminhos = {getattr(r, "path", None) for r in app.router.routes}
    assert {"/mcp", "/.well-known/oauth-protected-resource/mcp"} <= caminhos
    async with app.router.lifespan_context(app):
        pass
