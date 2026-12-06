"""`POST /v1/ia/gerar` (contrato 1.21.0): pré-condições antes do fluxo, eventos SSE na ordem e no formato exatos,
estorno do crédito em qualquer fim sem proposta (inclusive desconexão) e log por execução sem dados pessoais.

Modelo falso (respostas gravadas), core falso e projeto-svc pelo respx: nada sai para a rede."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from typing import Any

import httpx
import pytest
import respx
from fastapi import FastAPI

from ia_svc import gerar as modulo_gerar
from ia_svc.config import Config
from ia_svc.creditos import ClienteCreditos
from ia_svc.identidade import Identidade, JwksIndisponivel, autenticador_oidc
from ia_svc.logs import FormatoJson
from ia_svc.main import criar_app
from ia_svc.modelo import ClienteModelo
from ia_svc.validacao_core import ValidacaoIndisponivel

from .conftest import ISSUER, ORG, OUTRA_ORG, PROJETO, PROJETO_SVC, URL_CHAVES, Emissor, papeis
from .falsos import AMBIENTE, ModeloFalso, ValidadorFalso, modulo, resposta, saida, validacao

URL_DEBITO = f"{PROJETO_SVC}/interno/creditos-ia/consumos"
URL_ESTORNO = rf"^{PROJETO_SVC}/interno/creditos-ia/consumos/[0-9a-f-]{{36}}$"
DESCRICAO = "Cozinha: balcão de 2 m com pia e 3 gavetas, aéreo em cima. Cliente: Fulano de Tal, CPF 123.456.789-00"
CORPO = {"descricao": DESCRICAO, "ambiente": AMBIENTE}


@pytest.fixture
def projeto(respx_mock: respx.MockRouter, emissor: Emissor) -> respx.MockRouter:
    respx_mock.get(URL_CHAVES).mock(return_value=httpx.Response(200, json=emissor.jwks))
    respx_mock.post(URL_DEBITO).mock(return_value=httpx.Response(201, json={"restantes": 4}))
    respx_mock.route(method="DELETE", url__regex=URL_ESTORNO).mock(return_value=httpx.Response(204))
    return respx_mock


def debitos(r: respx.MockRouter) -> list[Any]:
    return [c for c in r.calls if c.request.method == "POST"]


def estornos(r: respx.MockRouter) -> list[Any]:
    return [c for c in r.calls if c.request.method == "DELETE"]


def montar(config: Config, falso: ModeloFalso | None, validador: ValidadorFalso | None = None, autenticar: Any = None) -> FastAPI:
    http = httpx.AsyncClient()
    return criar_app(
        config,
        autenticar or autenticador_oidc(ISSUER, PROJETO, http),
        ClienteCreditos(PROJETO_SVC, http),
        ClienteModelo(config, falso),
        ao_encerrar=http.aclose,
        validador=validador or ValidadorFalso(),
    )


def cliente(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://ia-svc")


def eventos(texto: str) -> list[tuple[str, dict[str, Any]]]:
    """Parser SSE estrito: cada evento é exatamente `event: <nome>` + `data: <json>` + linha em branco."""
    assert texto.endswith("\n\n")
    saida_: list[tuple[str, dict[str, Any]]] = []
    for bloco in texto[:-2].split("\n\n"):
        if bloco.startswith(":"):
            continue
        linhas = bloco.split("\n")
        assert len(linhas) == 2, bloco
        assert linhas[0].startswith("event: ")
        assert linhas[1].startswith("data: ")
        saida_.append((linhas[0][7:], json.loads(linhas[1][6:])))
    return saida_


def token(emissor: Emissor, papel: str = "projetista", org: str = ORG) -> str:
    return emissor.bearer(papeis(**{papel: [org]}), org=org)


async def gerar(app: FastAPI, emissor: Emissor, corpo: Any = CORPO, **kw: Any) -> httpx.Response:
    cab = {"authorization": kw.pop("autorizacao", token(emissor)), **kw.pop("cabecalhos", {})}
    async with cliente(app) as c:
        if isinstance(corpo, bytes):
            return await c.post("/v1/ia/gerar", content=corpo, headers=cab)
        return await c.post("/v1/ia/gerar", json=corpo, headers=cab)


# ---------- sucesso: formato exato do fluxo ----------
async def test_sucesso_eventos_na_ordem_e_proposta_completa(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    falso = ModeloFalso(resposta())
    r = await gerar(montar(config, falso), emissor)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    assert r.headers["cache-control"] == "no-store"
    assert r.headers["x-accel-buffering"] == "no"
    evs = eventos(r.text)
    assert [e[0] for e in evs] == ["progresso", "progresso", "progresso", "proposta"]
    assert [e[1] for e in evs[:3]] == [
        {"etapa": "interpretando", "tentativa": 1},
        {"etapa": "gerando", "tentativa": 1},
        {"etapa": "validando", "tentativa": 1},
    ]
    proposta = evs[3][1]
    assert set(proposta) == {"execucaoId", "ambiente", "modulos", "observacoes", "avisos", "validacao", "modelo"}
    assert uuid.UUID(proposta["execucaoId"]).version == 4
    assert proposta["ambiente"] == AMBIENTE
    assert proposta["validacao"] == {
        "valido": True,
        "violacoes": [],
        "resumo": {"modulos": 5, "pecas": 42, "chapas": 3, "totalCentavos": 1234500},
    }
    assert proposta["modelo"] == "claude-opus-5-5"
    assert set(proposta["modulos"][0]) == {
        "type", "nome", "x", "y", "z", "rot", "w", "h", "d", "doors", "drawers", "drawerPos", "shelves", "div",
    }  # fmt: skip
    # débito com o execucaoId da proposta, tipo geração, com o token do usuário; sem estorno em sucesso
    (debito,) = debitos(projeto)
    assert json.loads(debito.request.content) == {"execucaoId": proposta["execucaoId"], "tipo": "geracao"}
    assert debito.request.headers["authorization"].startswith("Bearer ")
    assert estornos(projeto) == []


async def test_execucao_id_novo_a_cada_pedido(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    app = montar(config, ModeloFalso(resposta()))
    await gerar(app, emissor)
    await gerar(app, emissor)
    ids = {json.loads(c.request.content)["execucaoId"] for c in debitos(projeto)}
    assert len(ids) == 2


async def test_reparo_aparece_como_corrigindo_com_tentativa(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    ruim = saida([modulo(type="geladeira")])
    r = await gerar(montar(config, ModeloFalso(resposta(ruim), resposta())), emissor)
    evs = eventos(r.text)
    assert [e[1].get("etapa") for e in evs[:-1]] == ["interpretando", "gerando", "corrigindo", "validando"]
    assert evs[2][1] == {"etapa": "corrigindo", "tentativa": 2}
    assert evs[-1][0] == "proposta"
    assert "geladeira" not in r.text  # T-SPEC-006-02: nunca chega ao cliente
    assert estornos(projeto) == []


# ---------- falhas depois do débito: evento `erro` + estorno ----------
@pytest.mark.parametrize(
    ("respostas", "validador", "codigo", "status"),
    [
        ([resposta("{}")], None, "IA_SAIDA_INVALIDA", 502),
        ([resposta(stop_reason="refusal")], None, "IA_RECUSADA", 422),
        ([resposta(saida(fora=True))], None, "IA_RECUSADA", 422),
        ([resposta()], ValidadorFalso(ValidacaoIndisponivel("503")), "IA_INDISPONIVEL", 503),
        (
            [resposta()],
            ValidadorFalso(validacao(violacoes=[{"modulo": 0, "codigo": "MODULO_PARAMETRO_INVALIDO", "mensagem": "x"}])),
            "IA_PROPOSTA_INVALIDA",
            422,
        ),
    ],
    ids=["saida-invalida", "recusa", "fora-do-dominio", "core-fora", "violacoes-persistentes"],
)
async def test_falha_emite_erro_e_estorna(
    projeto: respx.MockRouter,
    config: Config,
    emissor: Emissor,
    respostas: list[Any],
    validador: ValidadorFalso | None,
    codigo: str,
    status: int,
) -> None:
    r = await gerar(montar(config, ModeloFalso(*respostas), validador), emissor)
    assert r.status_code == 200  # o fluxo já tinha começado
    evs = eventos(r.text)
    assert evs[0] == ("progresso", {"etapa": "interpretando", "tentativa": 1})
    nome, problema = evs[-1]
    assert nome == "erro"
    assert [e[0] for e in evs].count("proposta") == 0
    assert problema["codigo"] == codigo
    assert problema["status"] == status
    assert problema["type"] == f"https://esquadro.app/erros/{codigo}"
    assert problema["instance"] == "/v1/ia/gerar"
    assert problema["detail"].endswith("A consulta foi devolvida.")
    assert set(problema) == {"type", "title", "status", "codigo", "detail", "instance"}
    (debito,) = debitos(projeto)
    (estorno,) = estornos(projeto)
    assert estorno.request.url.path.endswith(json.loads(debito.request.content)["execucaoId"])
    assert estorno.request.headers["authorization"] == debito.request.headers["authorization"]


async def test_estorno_que_falha_nao_derruba_o_fluxo(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, caplog: pytest.LogCaptureFixture
) -> None:
    projeto.route(method="DELETE", url__regex=URL_ESTORNO).mock(return_value=httpx.Response(503))
    caplog.set_level(logging.INFO, logger="ia_svc")
    r = await gerar(montar(config, ModeloFalso(resposta(stop_reason="refusal"))), emissor)
    nome, problema = eventos(r.text)[-1]
    assert nome == "erro"
    assert "consulta" not in problema["detail"]
    assert any(x.getMessage() == "estorno da consulta falhou" for x in caplog.records)


async def test_falha_inesperada_vira_ia_indisponivel_com_estorno(
    projeto: respx.MockRouter, config: Config, emissor: Emissor
) -> None:
    r = await gerar(montar(config, ModeloFalso(resposta()), ValidadorFalso(RuntimeError("bug"))), emissor)  # type: ignore[arg-type]
    assert eventos(r.text)[-1][1]["codigo"] == "IA_INDISPONIVEL"
    assert len(estornos(projeto)) == 1


async def test_prazo_estourado_vira_ia_indisponivel_com_estorno(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(modulo_gerar, "PRAZO_EXECUCAO_S", 0.05)
    falso = ModeloFalso(resposta())
    falso.bloquear = asyncio.Event()
    r = await gerar(montar(config, falso), emissor)
    nome, problema = eventos(r.text)[-1]
    assert (nome, problema["codigo"]) == ("erro", "IA_INDISPONIVEL")
    assert "tempo limite" in problema["detail"]
    assert falso.cancelado
    assert len(estornos(projeto)) == 1


async def test_batida_mantem_a_conexao_viva(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(modulo_gerar, "BATIDA_S", 0.01)
    validador = ValidadorFalso()
    original = validador.validar

    async def devagar(*a: Any) -> Any:
        await asyncio.sleep(0.05)
        return await original(*a)

    validador.validar = devagar  # type: ignore[method-assign]
    r = await gerar(montar(config, ModeloFalso(resposta()), validador), emissor)
    assert ": ping\n\n" in r.text
    assert eventos(r.text)[-1][0] == "proposta"


# ---------- pré-condições (antes do fluxo; o modelo não é chamado) ----------
async def test_sem_creditos_429_sem_chamar_o_modelo_t_spec_006_07(
    projeto: respx.MockRouter, config: Config, emissor: Emissor
) -> None:
    detalhe = {
        "codigo": "IA_LIMITE_PLANO",
        "detail": "As consultas renovam em 01/12/2026. Para ter mais consultas, mude de plano.",
    }
    projeto.post(URL_DEBITO).mock(return_value=httpx.Response(429, json=detalhe))
    falso = ModeloFalso(resposta())
    r = await gerar(montar(config, falso), emissor)
    assert r.status_code == 429
    assert r.headers["content-type"].startswith("application/problem+json")
    assert r.json()["codigo"] == "IA_LIMITE_PLANO"
    assert r.json()["detail"] == "As consultas renovam em 01/12/2026. Para ter mais consultas, mude de plano."
    assert falso.chamadas == []
    assert estornos(projeto) == []


async def test_plano_expirado_402_sem_chamar_o_modelo(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    """SPEC-007 R9c (v1.5): sem plano (teste ou carência vencidos), a IA não roda; o texto do projeto-svc segue."""
    detalhe = {"codigo": "PLANO_EXPIRADO", "detail": "Seu teste acabou. Assine um plano para continuar usando a IA."}
    projeto.post(URL_DEBITO).mock(return_value=httpx.Response(402, json=detalhe))
    falso = ModeloFalso(resposta())
    r = await gerar(montar(config, falso), emissor)
    assert r.status_code == 402
    assert r.headers["content-type"].startswith("application/problem+json")
    assert r.json() | {"instance": None} == {
        "type": "https://esquadro.app/erros/PLANO_EXPIRADO",
        "title": "Sem plano ativo",
        "status": 402,
        "codigo": "PLANO_EXPIRADO",
        "detail": "Seu teste acabou. Assine um plano para continuar usando a IA.",
        "situacao": "expirada",
        "instance": None,
    }
    assert falso.chamadas == []
    assert estornos(projeto) == []


async def test_sem_chave_503_sem_debitar(projeto: respx.MockRouter, config_sem_chave: Config, emissor: Emissor) -> None:
    r = await gerar(montar(config_sem_chave, None), emissor)
    assert r.status_code == 503
    assert r.json()["codigo"] == "IA_INDISPONIVEL"
    assert debitos(projeto) == []


async def test_circuito_aberto_503_sem_debitar_t_spec_006_04(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    falso = ModeloFalso(resposta())
    app = montar(config, falso)
    modelo: ClienteModelo = app.state.grafo_gerar.modelo
    for _ in range(5):
        modelo.circuito.falha()
    r = await gerar(app, emissor)
    assert r.status_code == 503
    assert r.json()["codigo"] == "IA_INDISPONIVEL"
    assert debitos(projeto) == []
    assert falso.chamadas == []


@pytest.mark.parametrize(("status", "codigo"), [(401, "NAO_AUTENTICADO"), (403, "SEM_PERMISSAO")])
async def test_projeto_svc_recusa_o_debito(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, status: int, codigo: str
) -> None:
    projeto.post(URL_DEBITO).mock(return_value=httpx.Response(status))
    falso = ModeloFalso(resposta())
    r = await gerar(montar(config, falso), emissor)
    assert r.status_code == status
    assert r.json()["codigo"] == codigo
    assert falso.chamadas == []


async def test_projeto_svc_fora_no_debito_503_e_estorno_de_seguranca(
    projeto: respx.MockRouter, config: Config, emissor: Emissor
) -> None:
    projeto.post(URL_DEBITO).mock(side_effect=httpx.ReadTimeout("lento"))
    falso = ModeloFalso(resposta())
    r = await gerar(montar(config, falso), emissor)
    assert r.status_code == 503
    assert r.json()["codigo"] == "IA_INDISPONIVEL"
    assert falso.chamadas == []
    assert len(estornos(projeto)) == 1  # o débito pode ter sido gravado antes do timeout


@pytest.mark.parametrize("papel", ["producao", "leitura"])
async def test_papeis_sem_ia_403(projeto: respx.MockRouter, config: Config, emissor: Emissor, papel: str) -> None:
    falso = ModeloFalso(resposta())
    r = await gerar(montar(config, falso), emissor, autorizacao=token(emissor, papel))
    assert r.status_code == 403
    assert r.json()["codigo"] == "SEM_PERMISSAO"
    assert debitos(projeto) == []


async def test_dono_pode_gerar(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    r = await gerar(montar(config, ModeloFalso(resposta())), emissor, autorizacao=token(emissor, "dono"))
    assert eventos(r.text)[-1][0] == "proposta"


async def test_papel_de_outra_organizacao_nao_vale(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    # dono na OUTRA_ORG, mas o usuário pertence à ORG: sem papel aqui → 403
    cab = emissor.bearer(papeis(dono=[OUTRA_ORG]))
    r = await gerar(montar(config, ModeloFalso(resposta())), emissor, autorizacao=cab)
    assert r.status_code == 403
    assert debitos(projeto) == []


@pytest.mark.parametrize("cabecalho", [None, "Bearer lixo", "Basic dXNlcjpzZW5oYQ=="], ids=["sem", "invalido", "basic"])
async def test_sem_autenticacao_401(projeto: respx.MockRouter, config: Config, emissor: Emissor, cabecalho: str | None) -> None:
    async with cliente(montar(config, ModeloFalso(resposta()))) as c:
        r = await c.post("/v1/ia/gerar", json=CORPO, headers={"authorization": cabecalho} if cabecalho else {})
    assert r.status_code == 401
    assert r.json()["codigo"] == "NAO_AUTENTICADO"
    assert debitos(projeto) == []


async def test_token_forjado_401(projeto: respx.MockRouter, config: Config, emissor: Emissor, outro_emissor: Emissor) -> None:
    r = await gerar(montar(config, ModeloFalso(resposta())), emissor, autorizacao=token(outro_emissor, "dono"))
    assert r.status_code == 401
    assert debitos(projeto) == []


async def test_jwks_fora_503(config: Config, emissor: Emissor) -> None:
    async def falha(_c: str | None) -> Identidade | None:
        raise JwksIndisponivel("x")

    r = await gerar(montar(config, ModeloFalso(resposta()), autenticar=falha), emissor)
    assert r.status_code == 503
    assert r.json()["codigo"] == "SERVICO_INDISPONIVEL"


@pytest.mark.parametrize(
    ("corpo", "campo"),
    [
        ({"ambiente": AMBIENTE}, "descricao"),
        ({**CORPO, "descricao": "curta"}, "descricao"),
        ({**CORPO, "descricao": "x" * 8001}, "descricao"),
        ({**CORPO, "ambiente": {**AMBIENTE, "w": 500}}, "ambiente.w"),
        ({**CORPO, "ambiente": {**AMBIENTE, "h": 7000}}, "ambiente.h"),
        ({**CORPO, "ambiente": {**AMBIENTE, "w": "3000"}}, "ambiente.w"),
        ({**CORPO, "extra": 1}, "extra"),
        ({**CORPO, "modulosAtuais": [{**modulo(), "type": "geladeira"}]}, "modulosAtuais.0.type"),
        ({**CORPO, "modulosAtuais": [modulo()] * 41}, "modulosAtuais"),
        ({**CORPO, "modulosAtuais": [{**modulo(), "mat": "MDF"}]}, "modulosAtuais.0.mat"),
    ],
    ids=["sem-descricao", "curta", "longa", "ambiente-pequeno", "pe-direito", "texto-no-numero", "extra", "tipo", "41", "mat"],
)
async def test_corpo_invalido_422_sem_debitar(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, corpo: dict[str, Any], campo: str
) -> None:
    r = await gerar(montar(config, ModeloFalso(resposta())), emissor, corpo)
    assert r.status_code == 422
    assert r.headers["content-type"].startswith("application/problem+json")
    dados = r.json()
    assert dados["codigo"] == "REQUISICAO_INVALIDA"
    assert campo in [e["campo"] for e in dados["erros"]]
    assert all(set(e) == {"campo", "mensagem"} for e in dados["erros"])
    assert debitos(projeto) == []


async def test_json_quebrado_422(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    r = await gerar(montar(config, ModeloFalso(resposta())), emissor, b"{nao e json")
    assert r.status_code == 422
    assert r.json()["erros"][0]["mensagem"] == "JSON inválido."


async def test_corpo_grande_demais_413(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    r = await gerar(montar(config, ModeloFalso(resposta())), emissor, b"x" * (256 * 1024 + 1))
    assert r.status_code == 413
    assert r.json()["codigo"] == "CORPO_GRANDE_DEMAIS"
    assert debitos(projeto) == []


async def test_modulos_atuais_validos_aceitos(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    atual = {"type": "torre", "nome": "Torre", "x": 2400, "z": 0, "rot": 0, "w": 600, "h": 2300, "d": 600}
    falso = ModeloFalso(resposta())
    r = await gerar(montar(config, falso), emissor, {**CORPO, "modulosAtuais": [atual]})
    assert eventos(r.text)[-1][0] == "proposta"
    assert '"x": 2400' in falso.chamadas[0]["messages"][0]["content"]


# ---------- log por execução ----------
async def test_log_por_execucao_sem_descricao_nem_dados_pessoais(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="ia_svc")
    ruim = saida([modulo(type="geladeira")])
    cab = token(emissor)
    r = await gerar(montar(config, ModeloFalso(resposta(ruim), resposta())), emissor, autorizacao=cab)
    proposta = eventos(r.text)[-1][1]
    (registro,) = [x for x in caplog.records if x.getMessage() == "ia.execucao"]
    dados = json.loads(FormatoJson("t").format(registro))
    assert dados["execucaoId"] == proposta["execucaoId"]
    assert dados["tenant"]
    assert dados["gen_ai.request.model"] == "claude-opus-5-5"
    assert dados["ia.esforco"] == "low"
    assert dados["ia.prompt.versao"].startswith("gerar_layout@")
    assert dados["gen_ai.usage.input_tokens"] == 6000
    assert dados["gen_ai.usage.output_tokens"] == 3000
    assert dados["ia.custo.centavos"] == "48.7200"  # soma das duas chamadas
    assert dados["ia.tentativas"] == 2
    assert dados["ia.resultado"] == "proposta"
    assert dados["ia.estornado"] is False
    assert isinstance(dados["ia.latencia_ms"], int)
    # cada chamada ao modelo também leva a versão do prompt
    chamadas = [x for x in caplog.records if x.getMessage() == "ia.modelo.chamada"]
    assert len(chamadas) == 2
    assert all(x.__dict__["ia.prompt.versao"] == dados["ia.prompt.versao"] for x in chamadas)
    texto = caplog.text + json.dumps([x.__dict__ for x in caplog.records], default=str, ensure_ascii=False)
    for proibido in ("Fulano", "123.456.789-00", "balcão de 2 m", cab.split(" ")[1], "u1"):
        assert proibido not in texto


async def test_log_de_falha_tem_codigo_e_estorno(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="ia_svc")
    await gerar(montar(config, ModeloFalso(resposta(stop_reason="refusal"))), emissor)
    (registro,) = [x for x in caplog.records if x.getMessage() == "ia.execucao"]
    assert registro.__dict__["ia.resultado"] == "IA_RECUSADA"
    assert registro.__dict__["ia.estornado"] is True
    assert registro.__dict__["ia.tentativas"] == 1


# ---------- ASGI cru: primeiro evento antes do modelo e desconexão do cliente ----------
class Conexao:
    """Dirige o app como o Uvicorn: corpo de uma vez; `http.disconnect` quando o teste mandar."""

    def __init__(self, corpo: bytes, autorizacao: str) -> None:
        self.corpo = corpo
        self.autorizacao = autorizacao
        self.enviados: list[dict[str, Any]] = []
        self.ordem: list[str] = []
        self.desconectar = asyncio.Event()
        self.primeiro_corpo = asyncio.Event()
        self._entregue = False

    async def receive(self) -> dict[str, Any]:
        if not self._entregue:
            self._entregue = True
            return {"type": "http.request", "body": self.corpo, "more_body": False}
        await self.desconectar.wait()
        return {"type": "http.disconnect"}

    async def send(self, mensagem: dict[str, Any]) -> None:
        self.enviados.append(mensagem)
        if mensagem["type"] == "http.response.body" and mensagem.get("body"):
            self.ordem.append("sse:" + mensagem["body"].decode())
            self.primeiro_corpo.set()

    def escopo(self) -> dict[str, Any]:
        return {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/v1/ia/gerar",
            "raw_path": b"/v1/ia/gerar",
            "query_string": b"",
            "root_path": "",
            "headers": [(b"authorization", self.autorizacao.encode()), (b"content-type", b"application/json")],
            "client": ("127.0.0.1", 50000),
            "server": ("ia-svc", 80),
        }


async def test_primeiro_evento_sai_antes_da_chamada_ao_modelo(
    projeto: respx.MockRouter, config: Config, emissor: Emissor
) -> None:
    conexao = Conexao(json.dumps(CORPO).encode(), token(emissor))
    falso = ModeloFalso(resposta(), ordem=conexao.ordem)
    app = montar(config, falso)
    await app(conexao.escopo(), conexao.receive, conexao.send)
    assert conexao.ordem[0] == 'sse:event: progresso\ndata: {"etapa":"interpretando","tentativa":1}\n\n'
    assert conexao.ordem.index("modelo") > 0
    inicio = conexao.enviados[0]
    assert inicio["type"] == "http.response.start"
    assert inicio["status"] == 200
    cabecalhos = dict(inicio["headers"])
    assert cabecalhos[b"content-type"].startswith(b"text/event-stream")
    assert cabecalhos[b"x-accel-buffering"] == b"no"


async def test_desconexao_no_meio_cancela_o_modelo_e_estorna(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    conexao = Conexao(json.dumps(CORPO).encode(), token(emissor))
    falso = ModeloFalso(resposta(), ordem=conexao.ordem)
    falso.bloquear = asyncio.Event()  # o modelo "pensa" para sempre
    app = montar(config, falso)
    tarefa = asyncio.create_task(app(conexao.escopo(), conexao.receive, conexao.send))
    await asyncio.wait_for(conexao.primeiro_corpo.wait(), 5)
    await asyncio.wait_for(falso.chamado.wait(), 5)
    conexao.desconectar.set()
    await asyncio.wait_for(tarefa, 5)
    assert falso.cancelado
    (debito,) = debitos(projeto)
    (estorno,) = estornos(projeto)
    assert estorno.request.url.path.endswith(json.loads(debito.request.content)["execucaoId"])
    assert not any("proposta" in x for x in conexao.ordem)


async def test_desconexao_sem_chamada_pendente_tambem_estorna(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, caplog: pytest.LogCaptureFixture
) -> None:
    # desconexão enquanto o core valida (fora da chamada ao modelo)
    caplog.set_level(logging.INFO, logger="ia_svc")
    conexao = Conexao(json.dumps(CORPO).encode(), token(emissor))
    validador = ValidadorFalso()
    trava, chamado = asyncio.Event(), asyncio.Event()

    async def lento(*_a: Any) -> Any:
        chamado.set()
        await trava.wait()
        raise AssertionError("não deveria terminar")

    validador.validar = lento  # type: ignore[method-assign]
    app = montar(config, ModeloFalso(resposta()), validador)
    tarefa = asyncio.create_task(app(conexao.escopo(), conexao.receive, conexao.send))
    await asyncio.wait_for(chamado.wait(), 5)
    conexao.desconectar.set()
    await asyncio.wait_for(tarefa, 5)
    assert len(estornos(projeto)) == 1
    (registro,) = [x for x in caplog.records if x.getMessage() == "ia.execucao"]
    assert registro.__dict__["ia.resultado"] == "cancelada"
    assert registro.__dict__["ia.estornado"] is True


async def test_envio_que_falha_fecha_o_fluxo_e_estorna(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    # Desconexão percebida no `send` (ASGI 2.4: OSError), com o gerador parado num `yield`.
    conexao = Conexao(json.dumps(CORPO).encode(), token(emissor))
    falso = ModeloFalso(resposta())
    falso.bloquear = asyncio.Event()
    escopo = {**conexao.escopo(), "asgi": {"version": "3.0", "spec_version": "2.4"}}
    corpos = 0

    async def send(mensagem: dict[str, Any]) -> None:
        nonlocal corpos
        if mensagem["type"] == "http.response.body":
            corpos += 1
            if corpos == 2:
                raise OSError("conexão fechada")
        await conexao.send(mensagem)

    app = montar(config, falso)
    with pytest.raises(Exception):  # noqa: B017, PT011 — o Starlette converte em ClientDisconnect
        await asyncio.wait_for(app(escopo, conexao.receive, send), 5)
    assert len(estornos(projeto)) == 1
    assert falso.cancelado
