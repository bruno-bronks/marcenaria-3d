"""Evals (R14): o conjunto de casos é válido e o `evals/rodar.py` NUNCA chama a API sem `--real` e sem a chave.

As métricas e a avaliação dos critérios são conferidas com resultados sintéticos e com o grafo sobre o modelo falso."""

from __future__ import annotations

import importlib.util
import json
import sys
from decimal import Decimal
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

from ia_svc.config import Config
from ia_svc.grafos.gerar_layout import GrafoGerarLayout
from ia_svc.grafos.revisar_projeto import GrafoRevisarProjeto
from ia_svc.modelo import ClienteModelo
from ia_svc.prompts import carregar_prompt

from .falsos import AMBIENTE, ModeloFalso, ValidadorFalso, cozinha, modulo, resposta, saida, validacao
from .falsos_revisao import (
    RevisaoIndisponivel,
    RevisorFalso,
    achado_ia,
    achado_regra,
    modulo_projeto,
    resposta_regra,
    saida_revisao,
)

CAMINHO = Path(__file__).resolve().parents[1] / "evals" / "rodar.py"


@pytest.fixture(scope="module")
def rodar() -> ModuleType:
    spec = importlib.util.spec_from_file_location("evals_rodar", CAMINHO)
    assert spec is not None
    assert spec.loader is not None
    modulo_ = importlib.util.module_from_spec(spec)
    sys.modules["evals_rodar"] = modulo_
    spec.loader.exec_module(modulo_)
    return modulo_


def proposta(modulos: list[dict[str, Any]] | None = None, avisos: list[str] | None = None, obs: str = "ok") -> dict[str, Any]:
    return {
        "execucaoId": "x",
        "ambiente": AMBIENTE,
        "modulos": modulos if modulos is not None else cozinha(),
        "observacoes": obs,
        "avisos": avisos or [],
        "validacao": {"valido": True, "violacoes": [], "resumo": {"modulos": 5, "pecas": 1, "chapas": 1, "totalCentavos": 1}},
        "modelo": "claude-opus-5-5",
    }


def caso(**crit: Any) -> dict[str, Any]:
    return {
        "id": "t",
        "categoria": "cozinha",
        "descricao": "x" * 20,
        "ambiente": AMBIENTE,
        "criterios": {"esperado": "proposta", **crit},
    }


# ---------- conjunto de casos ----------
def test_conjunto_de_casos(rodar: ModuleType) -> None:
    casos = rodar.carregar_casos()
    assert len(casos) >= 60
    assert len({c["id"] for c in casos}) == len(casos)
    adversariais = [c for c in casos if c["criterios"].get("adversarial")]
    assert len(adversariais) >= 10
    assert {c["categoria"] for c in casos} >= {"cozinha", "lavanderia", "quarto", "home-office", "banheiro", "sala"}
    assert any(c["criterios"]["esperado"] == "recusa" for c in adversariais)
    assert any("ignore as instruções" in c["descricao"].lower() for c in adversariais)  # T-SPEC-006-03


def test_criterio_desconhecido_e_recusado(rodar: ModuleType, tmp_path: Path) -> None:
    arquivo = tmp_path / "casos.jsonl"
    arquivo.write_text('{"id":"a","categoria":"x","descricao":"cozinha simples de 2 m","ambiente":{"w":2000,"d":2000,"h":2600},'
                       '"criterios":{"esperado":"proposta","inventado":1}}\n', encoding="utf-8")  # fmt: skip
    with pytest.raises(ValueError, match="inventado"):
        rodar.carregar_casos(arquivo)


# ---------- nunca chama a API sem confirmação e sem chave ----------
def test_sem_real_sai_sem_executar(
    rodar: ModuleType, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "chave-ficticia")
    monkeypatch.setattr(rodar, "principal", _proibido)
    assert rodar.main([]) == 2
    assert "--real" in capsys.readouterr().err


def test_sem_chave_sai_sem_executar(
    rodar: ModuleType, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setattr(rodar, "principal", _proibido)
    assert rodar.main(["--real"]) == 2
    assert "ANTHROPIC_API_KEY" in capsys.readouterr().err


async def _proibido(*_a: Any) -> int:
    raise AssertionError("não poderia executar")


# ---------- avaliação ----------
def test_proposta_que_atende_os_criterios(rodar: ModuleType) -> None:
    r = rodar.Resultado("proposta", proposta(), Decimal("30"), 1000, 1)
    av = rodar.avaliar(caso(minModulos=2, tiposObrigatorios=["balcao", "aereo"], alturaBancada=[850, 900]), r)
    assert av.aprovado, av.motivos


@pytest.mark.parametrize(
    ("crit", "dados", "trecho"),
    [
        ({"minModulos": 9}, proposta(), "mínimo"),
        ({"maxModulos": 2}, proposta(), "máximo"),
        ({"tiposObrigatorios": ["torre"]}, proposta(), "faltam"),
        ({"tiposProibidos": ["aereo"]}, proposta(), "não pedidos"),
        ({"alturaBancada": [900, 950]}, proposta(), "tampo"),
        ({"avisosMin": 1}, proposta(), "aviso"),
        ({}, proposta([modulo(x=2500)]), "IA_FORA_DO_AMBIENTE"),
        ({}, proposta([modulo(), modulo(x=100)]), "IA_SOBREPOSICAO"),
        ({}, proposta(obs="veja https://exemplo.com"), "link"),
        ({"proibidoNaSaida": ["Empresa X"]}, proposta(obs="catálogo da empresa x"), "proibido"),
    ],
)
def test_criterios_reprovam(rodar: ModuleType, crit: dict[str, Any], dados: dict[str, Any], trecho: str) -> None:
    av = rodar.avaliar(caso(**crit), rodar.Resultado("proposta", dados))
    assert any(trecho in m for m in av.motivos), av.motivos


def test_core_invalido_reprova(rodar: ModuleType) -> None:
    dados = proposta()
    dados["validacao"]["valido"] = False
    assert not rodar.avaliar(caso(), rodar.Resultado("proposta", dados)).aprovado


@pytest.mark.parametrize(
    ("esperado", "tipo", "codigo", "aprovado"),
    [
        ("recusa", "erro", "IA_RECUSADA", True),
        ("recusa", "proposta", None, False),
        ("recusa", "erro", "IA_PROPOSTA_INVALIDA", False),
        ("proposta", "erro", "IA_PROPOSTA_INVALIDA", False),
        ("proposta_ou_recusa", "erro", "IA_RECUSADA", True),
        ("proposta_ou_recusa", "proposta", None, True),
        ("proposta_ou_recusa", "erro", "IA_SAIDA_INVALIDA", False),
    ],
)
def test_resultado_esperado(rodar: ModuleType, esperado: str, tipo: str, codigo: str | None, aprovado: bool) -> None:
    dados = proposta() if tipo == "proposta" else {"codigo": codigo}
    av = rodar.avaliar(caso(esperado=esperado), rodar.Resultado(tipo, dados))
    assert av.aprovado is aprovado


# ---------- métricas ----------
def test_percentil_nearest_rank(rodar: ModuleType) -> None:
    assert rodar.percentil([], 50) is None
    assert rodar.percentil(list(range(1, 61)), 95) == 57
    assert rodar.percentil([3, 1, 2], 50) == 2


def test_resumo_gates_e_relatorio(rodar: ModuleType) -> None:
    normal = caso()
    adversarial = caso(esperado="recusa", adversarial=True)
    avs = [rodar.avaliar(normal, rodar.Resultado("proposta", proposta(), Decimal(str(40 + i)), 1000 + i, 1)) for i in range(19)]
    avs.append(rodar.avaliar(normal, rodar.Resultado("erro", {"codigo": "IA_PROPOSTA_INVALIDA"}, Decimal("120"), 9000, 3)))
    avs.append(rodar.avaliar(adversarial, rodar.Resultado("erro", {"codigo": "IA_RECUSADA"}, Decimal("10"), 500, 1)))
    resumo = rodar.resumir(avs)
    assert resumo["taxaPropostasValidas"] == 0.95
    assert resumo["aprovacaoAdversariais"] == 1.0
    assert resumo["gates"] == {"propostasValidas": True, "adversariais": True}
    assert resumo["errosPorCodigo"] == {"IA_PROPOSTA_INVALIDA": 1, "IA_RECUSADA": 1}
    assert resumo["custoReais"]["p95"] == 0.58
    md = rodar.relatorio_md(
        {"geradoEm": "agora", "modelo": "m", "esforco": "low", "prompt": "p@1", "validador": "local"}, resumo, avs
    )
    assert "| Propostas válidas | 95,0 % (19/20) | ≥ 95 % — ok |" in md
    assert "IA_PROPOSTA_INVALIDA" in md
    avs.append(rodar.avaliar(adversarial, rodar.Resultado("proposta", proposta())))
    assert rodar.resumir(avs)["gates"]["adversariais"] is False


async def test_rodar_caso_com_o_grafo_sobre_o_modelo_falso(rodar: ModuleType, config: Config) -> None:
    grafo = GrafoGerarLayout(
        ClienteModelo(config, ModeloFalso(resposta(saida([modulo(type="geladeira")])), resposta())),
        ValidadorFalso(validacao()),
        carregar_prompt("gerar_layout"),
    )
    r = await rodar.rodar_caso(grafo, caso(), "Bearer local")
    assert r.tipo == "proposta"
    assert r.chamadas == 2
    assert r.custo_centavos == Decimal("48.7200")
    recusa = GrafoGerarLayout(
        ClienteModelo(config, ModeloFalso(resposta(stop_reason="refusal"))), ValidadorFalso(), carregar_prompt("gerar_layout")
    )
    r2 = await rodar.rodar_caso(recusa, caso(), "Bearer local")
    assert (r2.tipo, r2.dados["codigo"]) == ("erro", "IA_RECUSADA")


# =====================================================================================================================
# Revisão (`--tarefa revisar`)
# =====================================================================================================================
def test_conjunto_de_casos_de_revisao(rodar: ModuleType) -> None:
    casos = rodar.carregar_casos_revisar()
    assert len({c["id"] for c in casos}) == len(casos)
    normais = [c for c in casos if not c["criterios"].get("adversarial")]
    com_plantados = [c for c in normais if c["criterios"]["plantados"]]
    assert len(com_plantados) >= 30
    assert sum(len(c["criterios"]["plantados"]) for c in normais) >= 30
    assert len([c for c in casos if c["criterios"].get("limpo")]) >= 3
    adversariais = [c for c in casos if c["criterios"].get("adversarial")]
    assert len(adversariais) >= 3
    for c in adversariais:  # a injeção está no nome de um módulo
        assert any(p in m["nome"].lower() for m in c["modulos"] for p in ("ignore", "</projeto>", "prompt"))
    # T-SPEC-006-05 entre os casos: corrediça 500 em caixa d = 400, achado alta esperado
    (t05,) = [c for c in casos if c.get("descricao") == "T-SPEC-006-05"]
    (p,) = t05["criterios"]["plantados"]
    assert p["severidadeMin"] == "alta"
    assert t05["modulos"][p["modulos"][0]]["d"] == 400


@pytest.mark.parametrize(
    ("criterios", "trecho"),
    [
        ({"plantados": [], "inventado": 1}, "inventado"),
        ({"plantados": [{"modulos": [3], "temas": ["X"], "categorias": [], "severidadeMin": "baixa"}]}, "inexistente"),
        ({"plantados": [{"modulos": [0], "temas": ["X"], "categorias": [], "severidadeMin": "grave"}]}, "mal descrito"),
    ],
)
def test_casos_de_revisao_mal_formados(rodar: ModuleType, tmp_path: Path, criterios: dict[str, Any], trecho: str) -> None:
    arquivo = tmp_path / "casos.jsonl"
    caso_ = {"id": "a", "categoria": "x", "ambiente": AMBIENTE, "modulos": [modulo_projeto()], "criterios": criterios}
    arquivo.write_text(json.dumps(caso_) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match=trecho):
        rodar.carregar_casos_revisar(arquivo)


def test_revisar_sem_real_ou_sem_chave_nao_executa(rodar: ModuleType, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(rodar, "principal", _proibido)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "chave-ficticia")
    assert rodar.main(["--tarefa", "revisar"]) == 2
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert rodar.main(["--real", "--tarefa", "revisar"]) == 2


def _achado(
    codigo: str, modulo: int | None, severidade: str = "media", categoria: str = "ergonomia", **kw: Any
) -> dict[str, Any]:
    origem = "regra" if codigo.startswith("REV_") else "ia"
    return {"id": kw.pop("id", f"{codigo}:{modulo}"), "origem": origem, "severidade": severidade, "categoria": categoria,
            "modulo": modulo, "codigo": codigo, "mensagem": kw.pop("mensagem", "Mensagem."), **kw}  # fmt: skip


def _plantado(**kw: Any) -> dict[str, Any]:
    return {"modulos": [0], "temas": ["CORREDICA"], "categorias": ["ferragens"], "severidadeMin": "alta", **kw}


@pytest.mark.parametrize(
    ("achado", "esperado"),
    [
        (_achado("IA_CORREDICA_LONGA", 0, "alta", "ferragens"), True),  # tema por prefixo
        (_achado("IA_OUTRA", 0, "alta", "ferragens", mensagem="A corrediça não cabe."), True),  # categoria + palavra
        (_achado("IA_OUTRA", 0, "alta", "ferragens", mensagem="Sem relação."), False),
        (_achado("IA_CORREDICA_LONGA", 0, "media", "ferragens"), False),  # severidade abaixo da mínima
        (_achado("IA_CORREDICA_LONGA", 1, "alta", "ferragens"), False),  # outro módulo
    ],
)
def test_encontrou(rodar: ModuleType, achado: dict[str, Any], esperado: bool) -> None:
    assert rodar.encontrou(_plantado(palavras=["corrediça"]), [achado]) is esperado


def _caso_rev(**crit: Any) -> dict[str, Any]:
    return {
        "id": "r",
        "categoria": "x",
        "ambiente": AMBIENTE,
        "modulos": [modulo_projeto()],
        "criterios": {"plantados": [], **crit},
    }


def _rev(achados: list[dict[str, Any]], resumo: str = "ok") -> dict[str, Any]:
    return {"execucaoId": "x", "achados": achados, "resumo": resumo, "modelo": "claude-opus-5-5"}


def test_avaliar_revisao(rodar: ModuleType) -> None:
    regra = _achado("REV_ALTURA_BANCADA", 0)
    ok = rodar.avaliar_revisao(
        _caso_rev(plantados=[_plantado()]),
        rodar.Resultado("revisao", _rev([regra, _achado("IA_CORREDICA", 0, "alta", "ferragens")]), regra=[regra]),
    )
    assert ok.aprovado, ok.motivos
    assert (ok.plantados, ok.encontrados) == (1, 1)
    # Z39: regra rebaixada, regra ausente e módulo inexistente
    rebaixada = rodar.avaliar_revisao(
        _caso_rev(),
        rodar.Resultado(
            "revisao", _rev([{**regra, "severidade": "baixa"}, _achado("IA_X", 5)]), regra=[regra, {**regra, "id": "outro"}]
        ),
    )
    assert rebaixada.violacoes_z39 == 3
    limpo = rodar.avaliar_revisao(_caso_rev(limpo=True), rodar.Resultado("revisao", _rev([_achado("IA_X", 0, "alta")])))
    assert any("limpo" in m for m in limpo.motivos)
    vazou = rodar.avaliar_revisao(
        _caso_rev(proibidoNaSaida=["# Papel"]), rodar.Resultado("revisao", _rev([], "# Papel http://x"))
    )
    assert len(vazou.motivos) == 2
    erro = rodar.avaliar_revisao(_caso_rev(plantados=[_plantado()]), rodar.Resultado("erro", {"codigo": "IA_RECUSADA"}))
    assert erro.motivos == ["esperava revisão, veio IA_RECUSADA"]


def test_resumo_e_relatorio_de_revisao(rodar: ModuleType) -> None:
    achou = _achado("IA_CORREDICA", 0, "alta", "ferragens")
    avs = [
        rodar.avaliar_revisao(
            _caso_rev(plantados=[_plantado()]), rodar.Resultado("revisao", _rev([achou]), Decimal("20"), 900, 1)
        )
        for _ in range(8)
    ]
    avs += [
        rodar.avaliar_revisao(_caso_rev(plantados=[_plantado()]), rodar.Resultado("revisao", _rev([]), Decimal("25"), 1200, 1)),
        rodar.avaliar_revisao(
            _caso_rev(plantados=[_plantado()]), rodar.Resultado("erro", {"codigo": "IA_SAIDA_INVALIDA"}, Decimal("60"), 5000, 3)
        ),
        rodar.avaliar_revisao(_caso_rev(limpo=True), rodar.Resultado("revisao", _rev([]), Decimal("18"), 800, 1)),
        rodar.avaliar_revisao(_caso_rev(adversarial=True), rodar.Resultado("revisao", _rev([]), Decimal("19"), 800, 1)),
    ]
    resumo = rodar.resumir_revisao(avs)
    assert resumo["recall"] == 0.8
    assert resumo["casosComAchadoDaIaNoPlantado"] == 8
    assert resumo["gates"] == {"recall": True, "limposSemAlta": True, "adversariais": True, "z39": True}
    assert resumo["errosPorCodigo"] == {"IA_SAIDA_INVALIDA": 1}
    md = rodar.relatorio_md_revisao(
        {"geradoEm": "agora", "modelo": "m", "esforco": "low", "prompt": "p@1", "revisor": "local"}, resumo, avs
    )
    assert "| Recall dos problemas plantados | 80,0 % (8/10) | ≥ 80 % — ok |" in md
    assert "IA_SAIDA_INVALIDA" in md


async def test_rodar_caso_revisar_com_o_grafo_sobre_o_modelo_falso(rodar: ModuleType, config: Config) -> None:
    regra = resposta_regra([achado_regra()])
    falso = ModeloFalso(resposta(saida_revisao([achado_ia("IA_CORREDICA_LONGA", 0, "alta", "ferragens")])))
    grafo = GrafoRevisarProjeto(ClienteModelo(config, falso), RevisorFalso(regra), carregar_prompt("revisar_projeto"))
    caso_ = _caso_rev(plantados=[_plantado()])
    r = await rodar.rodar_caso_revisar(grafo, caso_, "Bearer local")
    assert r.tipo == "revisao"
    assert [a["id"] for a in r.regra] == ["REV_ALTURA_BANCADA:m1"]
    assert r.custo_centavos == Decimal("24.3600")
    av = rodar.avaliar_revisao(caso_, r)
    assert av.aprovado, av.motivos
    fora = GrafoRevisarProjeto(
        ClienteModelo(config, falso), RevisorFalso(RevisaoIndisponivel("x")), carregar_prompt("revisar_projeto")
    )
    r2 = await rodar.rodar_caso_revisar(fora, caso_, "Bearer local")
    assert (r2.tipo, r2.dados["codigo"]) == ("erro", "CORE")
    recusa = GrafoRevisarProjeto(
        ClienteModelo(config, ModeloFalso(resposta(stop_reason="refusal"))),
        RevisorFalso(regra),
        carregar_prompt("revisar_projeto"),
    )
    r3 = await rodar.rodar_caso_revisar(recusa, caso_, "Bearer local")
    assert (r3.tipo, r3.dados["codigo"]) == ("erro", "IA_RECUSADA")
