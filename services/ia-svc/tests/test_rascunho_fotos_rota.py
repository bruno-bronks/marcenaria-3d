"""`POST /v1/ia/rascunho-fotos` (contrato 1.26.0; SPEC-006 R27; Z44; ADR-0028): pré-condições antes do fluxo (401, papéis,
413, 422 sem ecoar o conteúdo, 503, 429), débito de 1 consulta tipo `rascunho`, eventos SSE exatos, estorno em qualquer
fim sem rascunho e privacidade (T-SPEC-006-37: nenhum log, evento ou resposta de erro com o base64, as legendas, a
descrição ou nomes de arquivo). T-SPEC-006-33 e 36.

Modelo e core falsos e projeto-svc pelo respx: nada sai para a rede."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
import respx
from fastapi import FastAPI

from ia_svc import rascunho as modulo_rascunho
from ia_svc.config import Config
from ia_svc.creditos import ClienteCreditos
from ia_svc.identidade import autenticador_oidc
from ia_svc.logs import FormatoJson
from ia_svc.main import criar_app
from ia_svc.modelo import ClienteModelo
from ia_svc.validacao_core import ValidacaoIndisponivel

from .conftest import ISSUER, OUTRA_ORG, PROJETO, PROJETO_SVC, Emissor, papeis
from .falsos import ModeloFalso, ValidadorFalso, resposta, validacao
from .falsos_rascunho import (
    JPEG,
    MARCADOR_ARQUIVO,
    MARCADOR_DESCRICAO,
    MARCADOR_IMAGEM,
    MARCADOR_LEGENDA,
    PDF,
    PNG,
    WEBP,
    abertura,
    b64,
    fora_do_dominio,
    imagem,
    pedido,
    referencia,
    saida_rascunho,
)
from .test_gerar_rota import Conexao, debitos, estornos, eventos, projeto, token

__all__ = ["projeto"]  # fixture reaproveitada (JWKS, débito e estorno no respx)

ROTA = "/v1/ia/rascunho-fotos"
LIMITE = 4_718_592


def montar(config: Config, falso: ModeloFalso | None, validador: ValidadorFalso | None = None) -> FastAPI:
    http = httpx.AsyncClient()
    return criar_app(
        config,
        autenticador_oidc(ISSUER, PROJETO, http),
        ClienteCreditos(PROJETO_SVC, http),
        ClienteModelo(config, falso),
        ao_encerrar=http.aclose,
        validador=validador or ValidadorFalso(),
    )


def app_ok(config: Config, *respostas: Any, validador: ValidadorFalso | None = None) -> tuple[FastAPI, ModeloFalso]:
    falso = ModeloFalso(*(respostas or (resposta(saida_rascunho()),)))
    return montar(config, falso, validador), falso


async def rascunhar(
    app: FastAPI, emissor: Emissor, corpo: Any = None, autorizacao: str | None = None, cabecalhos: dict[str, str] | None = None
) -> httpx.Response:
    cab = {"authorization": autorizacao or token(emissor), **(cabecalhos or {})}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://ia-svc") as c:
        if isinstance(corpo, bytes):
            return await c.post(ROTA, content=corpo, headers=cab)
        return await c.post(ROTA, json=corpo if corpo is not None else pedido(), headers=cab)


def pedido_marcado() -> dict[str, Any]:
    """Pedido com marcadores únicos nas imagens, na legenda, na referência e na descrição."""
    return pedido(
        imagens=[
            imagem(legenda=MARCADOR_LEGENDA),
            imagem(PNG, "image/png", legenda="vista da porta"),
            imagem(WEBP, "image/webp"),
        ],
        referencia=referencia(descricao=MARCADOR_LEGENDA + "-ref"),
        descricao=f"Cozinha {MARCADOR_DESCRICAO}, cliente Fulano de Tal",
    )


def proibidos(corpo: dict[str, Any]) -> list[str]:
    """Tudo o que nunca pode aparecer fora da chamada ao modelo: o base64 (inteiro e trechos), os marcadores e os textos."""
    textos = [MARCADOR_IMAGEM.decode(), MARCADOR_LEGENDA, MARCADOR_DESCRICAO, MARCADOR_ARQUIVO, "Fulano de Tal"]
    for img in corpo.get("imagens", []):
        dados = img.get("dados")
        if not isinstance(dados, str):
            continue
        textos += [dados, dados[:24], dados[len(dados) // 2 : len(dados) // 2 + 24]]
    return [t for t in textos if t]


def texto_dos_logs(caplog: pytest.LogCaptureFixture) -> str:
    formato = FormatoJson("t")
    return caplog.text + "\n".join(formato.format(r) for r in caplog.records)


# ---------- sucesso ----------
@pytest.mark.parametrize("papel", ["dono", "projetista"])
async def test_sucesso_eventos_rascunho_e_debito_de_2_creditos(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, papel: str
) -> None:
    app, falso = app_ok(config)
    r = await rascunhar(app, emissor, autorizacao=token(emissor, papel))
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    assert r.headers["x-accel-buffering"] == "no"
    evs = eventos(r.text)
    assert evs == [
        ("progresso", {"etapa": "analisando", "tentativa": 1}),
        ("progresso", {"etapa": "gerando", "tentativa": 1}),
        ("progresso", {"etapa": "validando", "tentativa": 1}),
        ("rascunho", evs[3][1]),
    ]
    corpo = evs[3][1]
    assert uuid.UUID(corpo["execucaoId"]).version == 4
    assert corpo["ambiente"] == {"w": 3000, "d": 2400, "h": 2600, "wallR": True, "floor": "porcelanato", "medidasEstimadas": True}
    assert corpo["aberturas"] == [
        abertura(),
        {"tipo": "porta", "parede": "esquerda", "x": 200, "largura": 800, "altura": 2100},
    ]
    assert len(corpo["pontos"]) == 3
    assert corpo["confianca"] == "alta"
    assert corpo["validacao"] == {
        "valido": True,
        "violacoes": [],
        "resumo": {"modulos": 5, "pecas": 42, "chapas": 3, "totalCentavos": 1234500},
    }
    (debito,) = debitos(projeto)
    assert json.loads(debito.request.content) == {"execucaoId": corpo["execucaoId"], "tipo": "rascunho"}
    assert estornos(projeto) == []
    # a mensagem multimodal chegou ao modelo
    (msg,) = falso.chamadas[0]["messages"]
    assert [b["source"]["media_type"] for b in msg["content"] if b["type"] == "image"] == [
        "image/jpeg",
        "image/png",
        "image/webp",
    ]


async def test_validacao_no_core_e_chamada_com_o_token_do_usuario(
    projeto: respx.MockRouter, config: Config, emissor: Emissor
) -> None:
    validador = ValidadorFalso()
    app, _ = app_ok(config, validador=validador)
    cab = token(emissor, "dono")
    r = await rascunhar(app, emissor, autorizacao=cab)
    assert eventos(r.text)[-1][0] == "rascunho"
    ((autorizacao, ambiente, modulos),) = validador.chamadas
    assert autorizacao == cab
    assert (ambiente.w, ambiente.d, ambiente.h) == (3000, 2400, 2600)
    assert len(modulos) == 4


async def test_sem_referencia_confianca_baixa(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    app, _ = app_ok(config)
    r = await rascunhar(app, emissor, {"imagens": [imagem()]})
    corpo = eventos(r.text)[-1][1]
    assert corpo["confianca"] == "baixa"
    assert corpo["ambiente"]["medidasEstimadas"] is True


async def test_abertura_fora_descartada_t_spec_006_36(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    dados = saida_rascunho(aberturas=[abertura(parede="teto"), abertura(x=2900), abertura()])
    app, _ = app_ok(config, resposta(dados))
    corpo = eventos((await rascunhar(app, emissor)).text)[-1][1]
    assert corpo["aberturas"] == [abertura()]
    assert len(corpo["modulos"]) == 4
    assert any("descartad" in a for a in corpo["avisos"])


async def test_reparo_aparece_como_gerando_com_a_tentativa(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    ruim = resposta(saida_rascunho(ambiente={"w": 3000, "d": 2400, "h": 9000, "wallR": True, "floor": "x"}))
    app, _ = app_ok(config, ruim, resposta(saida_rascunho()))
    evs = eventos((await rascunhar(app, emissor)).text)
    assert [e[1].get("etapa") for e in evs[:-1]] == ["analisando", "gerando", "gerando", "validando"]
    assert evs[2][1] == {"etapa": "gerando", "tentativa": 2}
    assert evs[-1][0] == "rascunho"
    assert estornos(projeto) == []


# ---------- falhas depois do débito: evento `erro` + estorno ----------
@pytest.mark.parametrize(
    ("respostas", "validador", "codigo", "status"),
    [
        ([resposta("{}")], None, "IA_SAIDA_INVALIDA", 502),
        ([resposta(stop_reason="refusal")], None, "IA_RECUSADA", 422),
        ([resposta(fora_do_dominio())], None, "IA_RECUSADA", 422),
        ([resposta(saida_rascunho())], ValidadorFalso(ValidacaoIndisponivel("503")), "IA_INDISPONIVEL", 503),
        (
            [resposta(saida_rascunho())],
            ValidadorFalso(validacao(violacoes=[{"modulo": 0, "codigo": "MODULO_PARAMETRO_INVALIDO", "mensagem": "x"}])),
            "IA_PROPOSTA_INVALIDA",
            422,
        ),
        ([resposta(saida_rascunho())], ValidadorFalso(RuntimeError("bug")), "IA_INDISPONIVEL", 503),  # type: ignore[arg-type]
    ],
    ids=["saida-invalida", "recusa", "fora-do-dominio", "core-fora", "violacoes-persistentes", "falha-inesperada"],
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
    app, _ = app_ok(config, *respostas, validador=validador)
    r = await rascunhar(app, emissor)
    assert r.status_code == 200
    evs = eventos(r.text)
    assert evs[0] == ("progresso", {"etapa": "analisando", "tentativa": 1})
    nome, problema = evs[-1]
    assert nome == "erro"
    assert [e[0] for e in evs].count("rascunho") == 0
    assert (problema["codigo"], problema["status"], problema["instance"]) == (codigo, status, ROTA)
    assert problema["detail"].endswith("A consulta foi devolvida.")
    (debito,) = debitos(projeto)
    (estorno,) = estornos(projeto)
    assert estorno.request.url.path.endswith(json.loads(debito.request.content)["execucaoId"])


async def test_prazo_estourado_estorna(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(modulo_rascunho, "PRAZO_EXECUCAO_S", 0.05)
    monkeypatch.setattr(modulo_rascunho, "BATIDA_S", 0.01)
    falso = ModeloFalso(resposta(saida_rascunho()))
    falso.bloquear = asyncio.Event()
    r = await rascunhar(montar(config, falso), emissor)
    assert eventos(r.text)[-1][1]["codigo"] == "IA_INDISPONIVEL"
    assert falso.cancelado
    assert len(estornos(projeto)) == 1


async def test_desconexao_estorna(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    conexao = Conexao(json.dumps(pedido()).encode(), token(emissor))
    falso = ModeloFalso(resposta(saida_rascunho()), ordem=conexao.ordem)
    falso.bloquear = asyncio.Event()
    app = montar(config, falso)
    escopo = {**conexao.escopo(), "path": ROTA, "raw_path": ROTA.encode()}
    tarefa = asyncio.create_task(app(escopo, conexao.receive, conexao.send))
    await asyncio.wait_for(conexao.primeiro_corpo.wait(), 5)
    await asyncio.wait_for(falso.chamado.wait(), 5)
    assert conexao.ordem[0] == 'sse:event: progresso\ndata: {"etapa":"analisando","tentativa":1}\n\n'
    conexao.desconectar.set()
    await asyncio.wait_for(tarefa, 5)
    assert falso.cancelado
    assert len(estornos(projeto)) == 1


# ---------- pré-condições (antes do fluxo; nada debitado, modelo não chamado) ----------
async def test_sem_creditos_429_sem_chamar_o_modelo(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    projeto.post(f"{PROJETO_SVC}/interno/creditos-ia/consumos").mock(
        return_value=httpx.Response(429, json={"codigo": "IA_LIMITE_PLANO", "detail": "As consultas de IA deste mês acabaram."})
    )
    app, falso = app_ok(config)
    r = await rascunhar(app, emissor)
    assert r.status_code == 429
    assert r.json()["codigo"] == "IA_LIMITE_PLANO"
    assert falso.chamadas == []
    assert estornos(projeto) == []


@pytest.mark.parametrize("papel", ["producao", "leitura"])
async def test_papeis_sem_rascunho_403(projeto: respx.MockRouter, config: Config, emissor: Emissor, papel: str) -> None:
    app, falso = app_ok(config)
    r = await rascunhar(app, emissor, autorizacao=token(emissor, papel))
    assert (r.status_code, r.json()["codigo"]) == (403, "SEM_PERMISSAO")
    assert debitos(projeto) == []
    assert falso.chamadas == []


async def test_papel_de_outra_organizacao_403(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    app, _ = app_ok(config)
    r = await rascunhar(app, emissor, autorizacao=emissor.bearer(papeis(dono=[OUTRA_ORG])))
    assert r.status_code == 403
    assert debitos(projeto) == []


@pytest.mark.parametrize("cabecalho", [None, "Bearer lixo"], ids=["sem", "invalido"])
async def test_sem_autenticacao_401(projeto: respx.MockRouter, config: Config, emissor: Emissor, cabecalho: str | None) -> None:
    app, falso = app_ok(config)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://ia-svc") as c:
        r = await c.post(ROTA, json=pedido(), headers={"authorization": cabecalho} if cabecalho else {})
    assert (r.status_code, r.json()["codigo"]) == (401, "NAO_AUTENTICADO")
    assert debitos(projeto) == []
    assert falso.chamadas == []


async def test_token_forjado_401(projeto: respx.MockRouter, config: Config, emissor: Emissor, outro_emissor: Emissor) -> None:
    app, _ = app_ok(config)
    r = await rascunhar(app, emissor, autorizacao=token(outro_emissor, "dono"))
    assert r.status_code == 401
    assert debitos(projeto) == []


async def test_sem_chave_503_sem_debitar(projeto: respx.MockRouter, config_sem_chave: Config, emissor: Emissor) -> None:
    r = await rascunhar(montar(config_sem_chave, None), emissor)
    assert (r.status_code, r.json()["codigo"]) == (503, "IA_INDISPONIVEL")
    assert debitos(projeto) == []


@pytest.mark.parametrize(
    ("corpo", "campo"),
    [
        (pedido(imagens=[imagem()] * 7), "imagens"),  # T-SPEC-006-33
        (pedido(imagens=[{"tipo": "image/jpeg", "dados": b64(JPEG + b"\x00" * 525_000)[:700_001]}]), "imagens.0.dados"),
        (pedido(imagens=[imagem(PDF, "image/jpeg")]), "imagens.0"),  # T-SPEC-006-33: PDF declarado como JPEG
        (pedido(imagens=[imagem(PNG, "image/webp")]), "imagens.0"),
        (pedido(imagens=[{"tipo": "image/jpeg", "dados": "não é base64"}]), "imagens.0.dados"),
        (pedido(imagens=[{"tipo": "application/pdf", "dados": b64(PDF)}]), "imagens.0.tipo"),
        (pedido(imagens=[{**imagem(), "nome": MARCADOR_ARQUIVO}]), "imagens.0.nome"),
        (pedido(imagens=[imagem(legenda="x" * 121)]), "imagens.0.legenda"),
        (pedido(imagens=[]), "imagens"),
        (pedido(referencia=referencia(mm=299)), "referencia.mm"),
        (pedido(referencia=referencia(tipo="diagonal")), "referencia.tipo"),
        (pedido(referencia=referencia(descricao="x" * 121)), "referencia.descricao"),
        (pedido(descricao="x" * 2001), "descricao"),
        (pedido(arquivo=MARCADOR_ARQUIVO), "arquivo"),
        ({"descricao": "sem imagens"}, "imagens"),
    ],
    ids=[
        "7-imagens", "700001", "pdf-como-jpeg", "png-como-webp", "base64", "tipo", "nome-de-arquivo", "legenda",
        "sem-imagens", "mm", "tipo-referencia", "descricao-referencia", "descricao", "extra", "faltando",
    ],
)  # fmt: skip
async def test_corpo_invalido_422_sem_debitar(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, corpo: dict[str, Any], campo: str
) -> None:
    app, falso = app_ok(config)
    r = await rascunhar(app, emissor, corpo)
    assert r.status_code == 422
    assert r.headers["content-type"].startswith("application/problem+json")
    dados = r.json()
    assert dados["codigo"] == "REQUISICAO_INVALIDA"
    assert campo in [e["campo"] for e in dados["erros"]]
    assert all(set(e) == {"campo", "mensagem"} for e in dados["erros"])
    assert debitos(projeto) == []
    assert falso.chamadas == []


@pytest.mark.parametrize(
    ("imagem_", "mensagem"),
    [
        ({"tipo": "image/jpeg", "dados": b64(PDF)}, "O conteúdo da imagem não corresponde ao tipo informado."),
        ({"tipo": "image/jpeg", "dados": "MARCADOR-IMAGEM-q8Zt3!"}, "Imagem fora do formato base64."),
        ({"tipo": "image/jpeg", "dados": b64(JPEG), "legenda": MARCADOR_LEGENDA * 10}, "Texto longo demais."),
        ({"tipo": "image/jpeg", "dados": "MARCADOR-IMAGEM-q8Zt3" * 40_000}, "Texto longo demais."),
        ({"tipo": MARCADOR_LEGENDA, "dados": b64(JPEG)}, "Valor não permitido."),
        ({"tipo": "image/jpeg", "dados": 12345, "legenda": MARCADOR_LEGENDA}, "Valor inválido."),
    ],
    ids=["tipo", "base64", "legenda", "longo", "tipo-desconhecido", "numero"],
)
async def test_422_nao_ecoa_o_conteudo(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, caplog: pytest.LogCaptureFixture, imagem_: Any, mensagem: str
) -> None:
    caplog.set_level(logging.DEBUG)
    corpo = {"imagens": [imagem_], "descricao": MARCADOR_DESCRICAO}
    app, _ = app_ok(config)
    r = await rascunhar(app, emissor, corpo)
    assert r.status_code == 422
    assert mensagem in [e["mensagem"] for e in r.json()["erros"]]
    saida = r.text + texto_dos_logs(caplog)
    for proibido in [*proibidos(corpo), "MARCADOR", b64(PDF)[:24]]:
        assert proibido not in saida


async def test_json_quebrado_422_sem_eco(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    app, _ = app_ok(config)
    r = await rascunhar(app, emissor, b'{"imagens": [{"tipo": "image/jpeg", "dados": "MARCADOR-IMAGEM-q8Zt3')
    assert r.status_code == 422
    assert r.json()["erros"][0]["mensagem"] == "JSON inválido."
    assert "MARCADOR" not in r.text


async def test_corpo_de_6_imagens_no_limite_e_aceito(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    grande = {"tipo": "image/jpeg", "dados": b64(JPEG + b"\x00" * (525_000 - len(JPEG)))}
    corpo = pedido(imagens=[grande] * 6, descricao="x" * 2000)
    assert len(json.dumps(corpo)) > 4_200_000
    app, falso = app_ok(config)
    r = await rascunhar(app, emissor, corpo)
    assert eventos(r.text)[-1][0] == "rascunho"
    assert len(falso.chamadas) == 1


async def test_corpo_acima_de_4_5_mb_413_pelo_content_length(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    app, falso = app_ok(config)
    r = await rascunhar(app, emissor, b"x" * (LIMITE + 1))
    assert (r.status_code, r.json()["codigo"]) == (413, "CORPO_GRANDE_DEMAIS")
    assert debitos(projeto) == []
    assert falso.chamadas == []


async def test_corpo_acima_de_4_5_mb_sem_content_length_para_na_leitura(
    projeto: respx.MockRouter, config: Config, emissor: Emissor
) -> None:
    lidos = 0

    async def partes() -> AsyncIterator[bytes]:
        nonlocal lidos
        for _ in range(20):
            lidos += 1
            yield b"x" * (512 * 1024)

    app, falso = app_ok(config)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://ia-svc") as c:
        r = await c.post(ROTA, content=partes(), headers={"authorization": token(emissor)})
    assert (r.status_code, r.json()["codigo"]) == (413, "CORPO_GRANDE_DEMAIS")
    assert debitos(projeto) == []
    assert falso.chamadas == []


async def test_content_length_mentiroso_ainda_para_no_limite(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    conexao = Conexao(b"x" * (LIMITE + 10), token(emissor))
    app = montar(config, ModeloFalso(resposta(saida_rascunho())))
    escopo = conexao.escopo()
    escopo = {**escopo, "path": ROTA, "raw_path": ROTA.encode(), "headers": [*escopo["headers"], (b"content-length", b"10")]}
    await app(escopo, conexao.receive, conexao.send)
    assert conexao.enviados[0]["status"] == 413
    assert debitos(projeto) == []


async def test_as_outras_rotas_seguem_com_256_kb(projeto: respx.MockRouter, config: Config, emissor: Emissor) -> None:
    app, _ = app_ok(config)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://ia-svc") as c:
        r = await c.post("/v1/ia/gerar", content=b"x" * (256 * 1024 + 1), headers={"authorization": token(emissor)})
    assert r.status_code == 413


# ---------- privacidade (T-SPEC-006-37) e log por execução ----------
@pytest.mark.parametrize(
    "respostas",
    [
        [resposta(saida_rascunho())],
        [resposta(stop_reason="refusal")],
        [resposta("{}")],
        [RuntimeError("falha com dados")],
    ],
    ids=["sucesso", "recusa", "saida-invalida", "excecao"],
)
async def test_nenhum_log_ou_evento_com_o_conteudo_t_spec_006_37(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, caplog: pytest.LogCaptureFixture, respostas: list[Any]
) -> None:
    caplog.set_level(logging.DEBUG)
    corpo = pedido_marcado()
    app, falso = app_ok(config, *respostas)
    r = await rascunhar(app, emissor, corpo)
    # o conteúdo foi ao modelo (é o único destino)…
    enviado = json.dumps(falso.chamadas[0]["messages"], ensure_ascii=False)
    assert corpo["imagens"][0]["dados"] in enviado
    assert MARCADOR_LEGENDA in enviado
    assert MARCADOR_DESCRICAO in enviado
    # …e a nenhum outro lugar: eventos SSE, logs (texto e campos estruturados), respostas ao projeto-svc
    saida = r.text + texto_dos_logs(caplog) + "".join(c.request.content.decode() for c in projeto.calls)
    for proibido in proibidos(corpo):
        assert proibido not in saida, proibido


async def test_log_por_execucao_so_com_contagens(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="ia_svc")
    corpo = pedido_marcado()
    dados = saida_rascunho(aberturas=[abertura(), abertura(parede="teto")])
    app, _ = app_ok(config, resposta(dados))
    r = await rascunhar(app, emissor, corpo)
    final = eventos(r.text)[-1][1]
    (registro,) = [x for x in caplog.records if x.getMessage() == "ia.execucao"]
    log = json.loads(FormatoJson("t").format(registro))
    tamanhos = len(JPEG) + len(PNG) + len(WEBP)
    assert log["execucaoId"] == final["execucaoId"]
    assert log["ia.grafo"] == "rascunho_fotos"
    assert log["ia.prompt.versao"].startswith("rascunho_fotos@")
    assert (log["ia.imagens"], log["ia.imagens.bytes"], log["ia.referencia"]) == (3, tamanhos, True)
    assert (log["ia.modulos"], log["ia.aberturas"], log["ia.pontos"], log["ia.descartados"]) == (4, 1, 3, 1)
    assert log["ia.confianca"] == "alta"
    assert log["ia.resultado"] == "rascunho"
    assert log["ia.estornado"] is False


async def test_log_de_falha_tem_contagens_e_estorno(
    projeto: respx.MockRouter, config: Config, emissor: Emissor, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="ia_svc")
    app, _ = app_ok(config, resposta(stop_reason="refusal"))
    await rascunhar(app, emissor, {"imagens": [imagem()]})
    (registro,) = [x for x in caplog.records if x.getMessage() == "ia.execucao"]
    d = registro.__dict__
    assert (d["ia.resultado"], d["ia.estornado"], d["ia.imagens"], d["ia.referencia"]) == ("IA_RECUSADA", True, 1, False)
    assert (d["ia.modulos"], d["ia.confianca"]) == (0, None)
