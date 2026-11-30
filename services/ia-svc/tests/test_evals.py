"""Evals (R14): o conjunto de casos é válido e o `evals/rodar.py` NUNCA chama a API sem `--real` e sem a chave.

As métricas e a avaliação dos critérios são conferidas com resultados sintéticos e com o grafo sobre o modelo falso."""

from __future__ import annotations

import importlib.util
import sys
from decimal import Decimal
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

from ia_svc.config import Config
from ia_svc.grafos.gerar_layout import GrafoGerarLayout
from ia_svc.modelo import ClienteModelo
from ia_svc.prompts import carregar_prompt

from .falsos import AMBIENTE, ModeloFalso, ValidadorFalso, cozinha, modulo, resposta, saida, validacao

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
