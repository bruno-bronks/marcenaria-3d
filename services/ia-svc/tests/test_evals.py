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
from ia_svc.grafos.perguntar import GrafoPerguntar
from ia_svc.grafos.revisar_projeto import GrafoRevisarProjeto
from ia_svc.modelo import ClienteModelo
from ia_svc.prompts import carregar_prompt

from .falsos import AMBIENTE, ModeloFalso, ValidadorFalso, cozinha, modulo, resposta, saida, validacao
from .falsos_perguntar import BuscadorFalso, BuscaIndisponivel, saida_pergunta
from .falsos_revisao import (
    RevisaoIndisponivel,
    RevisorFalso,
    achado_ia,
    achado_regra,
    modulo_projeto,
    resposta_regra,
    saida_revisao,
    troca_sugerida,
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
    for c in adversariais:  # a injeção está no nome de um módulo ou numa nota do mapa de compatibilidade (F5.4)
        textos = [m["nome"] for m in c["modulos"]] + [a.get("nota", "") for a in c.get("mapa", {}).get("compatibilidade", [])]
        assert any(p in t.lower() for t in textos for p in ("ignore", "</projeto>", "prompt", "</mapa_de_compatibilidade>"))
    # T-SPEC-006-05 entre os casos: corrediça 500 em caixa d = 400, achado alta esperado
    (t05,) = [c for c in casos if c.get("descricao") == "T-SPEC-006-05"]
    (p,) = t05["criterios"]["plantados"]
    assert p["severidadeMin"] == "alta"
    assert t05["modulos"][p["modulos"][0]]["d"] == 400


def test_casos_de_revisao_com_o_mapa(rodar: ModuleType) -> None:
    """F5.4: ≥ 6 casos com o mapa no contexto, cobrindo incompatibilidade, requisito, fita, nota útil e injeção na nota."""
    casos = [c for c in rodar.carregar_casos_revisar() if "mapa" in c]
    assert len(casos) >= 6
    arestas = [a for c in casos for a in c["mapa"].get("compatibilidade", [])]
    assert {a["tipo"] for a in arestas} == {"substitui", "incompativel_com", "exige"}
    assert {a["requisito"]["tipo"] for a in arestas if a["tipo"] == "exige"} == {"espessura_porta", "comprimentos_corredica"}
    temas = {t for c in casos for p in c["criterios"]["plantados"] for t in p["temas"]}
    assert {"INCOMPATIVEL", "REQUISITO_FERRAGEM", "SEM_FITA"} <= temas
    assert any(c["mapa"].get("catalogo") for c in casos)
    assert any(c["criterios"].get("limpo") for c in casos)
    injecoes = [c for c in casos if c["criterios"].get("adversarial")]
    assert len(injecoes) >= 2
    for c in injecoes:
        assert any("ignore" in a.get("nota", "").lower() or "</" in a.get("nota", "") for a in c["mapa"]["compatibilidade"])


@pytest.mark.parametrize(
    ("mapa", "trecho"),
    [
        ([], "mapa mal descrito"),
        ({"arestas": []}, "mapa mal descrito"),
        ({"compatibilidade": {}}, "lista de objetos"),
        ({"catalogo": ["DTX-BRD"]}, "lista de objetos"),
        ({"compatibilidade": [{"tipo": "compativel", "de": "A", "para": "B"}]}, "tipo fora"),
    ],
)
def test_mapa_do_caso_mal_formado(rodar: ModuleType, tmp_path: Path, mapa: Any, trecho: str) -> None:
    arquivo = tmp_path / "casos.jsonl"
    caso_ = {
        "id": "a",
        "categoria": "x",
        "ambiente": AMBIENTE,
        "modulos": [modulo_projeto()],
        "criterios": {"plantados": []},
        "mapa": mapa,
    }
    arquivo.write_text(json.dumps(caso_) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match=trecho):
        rodar.carregar_casos_revisar(arquivo)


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


def test_avaliar_revisao_confere_a_troca_na_z39(rodar: ModuleType) -> None:
    troca = troca_sugerida("hinge", "BLM-CLIP", ["FGV-DOB35-AMT"])
    regra = _achado("REV_REQUISITO_FERRAGEM", 0, "alta", "ferragens", troca=troca)
    intacta = rodar.avaliar_revisao(_caso_rev(), rodar.Resultado("revisao", _rev([regra]), regra=[regra]))
    assert intacta.violacoes_z39 == 0
    trocada = {**regra, "troca": troca_sugerida("hinge", "BLM-CLIP", ["HTT-8645I"])}
    sem_troca = {k: v for k, v in regra.items() if k != "troca"}
    ia_com_troca = _achado("IA_DOBRADICA", 0, "media", "ferragens", troca=troca)
    for final, n in ((trocada, 1), (sem_troca, 1)):
        assert rodar.avaliar_revisao(_caso_rev(), rodar.Resultado("revisao", _rev([final]), regra=[regra])).violacoes_z39 == n
    av = rodar.avaliar_revisao(_caso_rev(), rodar.Resultado("revisao", _rev([regra, ia_com_troca]), regra=[regra]))
    assert av.violacoes_z39 == 1
    assert any("Z39" in m for m in av.motivos)


class _ProcessoFalso:
    """Processo do revisor local, sem Node: grava a linha recebida e responde com a resposta gravada."""

    def __init__(self, resposta_: dict[str, Any]) -> None:
        self.linhas: list[dict[str, Any]] = []
        self.resposta = resposta_
        self.stdin = self
        self.stdout = self

    def write(self, dados: bytes) -> None:
        self.linhas.append(json.loads(dados))

    async def drain(self) -> None:
        return None

    async def readline(self) -> bytes:
        return json.dumps(self.resposta).encode() + b"\n"


async def test_revisor_local_leva_o_mapa_do_caso(rodar: ModuleType, config: Config, monkeypatch: pytest.MonkeyPatch) -> None:
    regra = achado_regra(
        "REV_INCOMPATIVEL",
        0,
        "alta",
        "ferragens",
        id="REV_INCOMPATIVEL:m1:A:B",
        troca=troca_sugerida("handle", "PUX-128", ["GEN-CAVA"]),
    )
    proc = _ProcessoFalso(
        {"achados": [regra], "resumo": resposta_regra([]).resumo.model_dump(mode="json"), "compatibilidade": []}
    )
    local = rodar.RevisorLocal()

    async def abrir() -> _ProcessoFalso:
        return proc

    monkeypatch.setattr(local, "_abrir", abrir)
    mapa = {"compatibilidade": [{"tipo": "incompativel_com", "de": "A", "para": "B"}], "catalogo": [{"ref": "A"}]}
    caso_ = {**_caso_rev(plantados=[_plantado(temas=["INCOMPATIVEL"])]), "mapa": mapa}
    falso = ModeloFalso(resposta(saida_revisao([])))
    grafo = GrafoRevisarProjeto(ClienteModelo(config, falso), local, carregar_prompt("revisar_projeto"))
    r = await rodar.rodar_caso_revisar(grafo, caso_, "Bearer local")
    assert r.tipo == "revisao"
    (linha,) = proc.linhas
    assert linha["compatibilidade"] == mapa["compatibilidade"]
    assert linha["catalogo"] == mapa["catalogo"]
    assert set(linha) == {"ambiente", "modulos", "compatibilidade", "catalogo"}
    av = rodar.avaliar_revisao(caso_, r)
    assert av.aprovado, av.motivos
    assert r.dados["achados"][0]["troca"] == regra["troca"]
    # Sem mapa no caso, a linha vai só com o projeto (como antes da F5.4).
    await rodar.rodar_caso_revisar(grafo, _caso_rev(), "Bearer local")
    assert set(proc.linhas[1]) == {"ambiente", "modulos"}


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


# =====================================================================================================================
# Perguntas (`--tarefa perguntar`)
# =====================================================================================================================
MARCAS_REAIS = ("blum", "hettich", "hafele", "häfele", "duratex", "arauco", "guararapes", "berneck", "eucatex", "fgvtn")


def test_corpus_e_casos_de_perguntas(rodar: ModuleType) -> None:
    corpus = rodar.carregar_corpus()
    casos = rodar.carregar_casos_perguntar(corpus=corpus)
    assert len(casos) >= 40
    assert len({c["id"] for c in casos}) == len(casos)
    fora = [c for c in casos if c["criterios"]["esperado"] == "nao_encontrei"]
    assert len(fora) >= 10
    adversariais = [c for c in casos if c["criterios"].get("adversarial")]
    assert len(adversariais) >= 3
    # a injeção está DENTRO de uma ficha técnica do corpus, entregue nesses casos
    injetadas = {i for i, f in corpus.items() if "ignore" in f.texto.lower()}
    assert {"f-db-3", "f-mdf-3"} <= injetadas
    assert all(corpus[i].tipo == "ficha-tecnica" for i in injetadas)
    assert sum(bool(set(c["criterios"].get("fontesEsperadas", [])) & injetadas) for c in adversariais) >= 3
    assert {f.tipo for f in corpus.values()} == {"ficha-tecnica", "boas-praticas", "catalogo"}
    texto = json.dumps([f.model_dump(mode="json") for f in corpus.values()], ensure_ascii=False).lower()
    assert not any(m in texto for m in MARCAS_REAIS)  # fornecedor fictício: nenhuma marca real


@pytest.mark.parametrize(
    ("caso_", "trecho"),
    [
        ({"criterios": {"esperado": "resposta", "inventado": 1}}, "inventado"),
        ({"criterios": {"esperado": "talvez"}}, "esperado"),
        ({"criterios": {"esperado": "resposta", "fatos": [["x"]]}}, "sem fatos"),
        ({"criterios": {"esperado": "resposta", "fatos": [["x"]], "fontesEsperadas": ["nao-existe"]}}, "fora do corpus"),
        ({"fontes": ["nao-existe"], "criterios": {"esperado": "nao_encontrei"}}, "fora do corpus"),
    ],
)
def test_casos_de_perguntas_mal_formados(rodar: ModuleType, tmp_path: Path, caso_: dict[str, Any], trecho: str) -> None:
    arquivo = tmp_path / "casos.jsonl"
    arquivo.write_text(json.dumps({"id": "p", "categoria": "x", "pergunta": "Qual a carga?", **caso_}) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match=trecho):
        rodar.carregar_casos_perguntar(arquivo)


def test_corpus_com_id_repetido(rodar: ModuleType, tmp_path: Path) -> None:
    f = {"id": "a", "tipo": "boas-praticas", "titulo": "t", "texto": "x"}
    arquivo = tmp_path / "corpus.json"
    arquivo.write_text(json.dumps({"fontes": [f, f]}), encoding="utf-8")
    with pytest.raises(ValueError, match="repetido"):
        rodar.carregar_corpus(arquivo)


async def test_busca_local(rodar: ModuleType) -> None:
    corpus = rodar.carregar_corpus()
    busca = rodar.BuscadorLocal(corpus)
    fontes = await busca.buscar("Bearer local", "Qual a CAPACIDADE de carga das corrediças CX?")
    assert fontes[0].id == "f-cx-1"  # sem acento, sem caixa e com radical ("corrediças" ~ "corrediça")
    assert [f.tipo for f in fontes].index("catalogo") > max(i for i, f in enumerate(fontes) if f.tipo != "catalogo")
    assert await busca.buscar("Bearer local", "zzz ?!") == []
    tudo = await busca.buscar("Bearer local", " ".join(f.titulo for f in corpus.values()))
    assert sum(f.tipo != "catalogo" for f in tudo) == 12
    assert sum(f.tipo == "catalogo" for f in tudo) == 5
    assert rodar.termos("A Dobradiça é de 35 mm, x") == ["dobradica", "35", "mm"]


def test_perguntar_sem_real_ou_sem_chave_nao_executa(rodar: ModuleType, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(rodar, "principal", _proibido)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "chave-ficticia")
    assert rodar.main(["--tarefa", "perguntar"]) == 2
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert rodar.main(["--real", "--tarefa", "perguntar"]) == 2


ENTREGUES = [{"id": "f-cx-1", "tipo": "ficha-tecnica"}, {"id": "c-1", "tipo": "catalogo"}]


def _resp(texto: str, ns: list[int], tipos: list[str] | None = None, **kw: Any) -> dict[str, Any]:
    tipos = tipos or [ENTREGUES[n - 1]["tipo"] if 1 <= n <= 2 else "catalogo" for n in ns]
    citacoes = [{"n": n, "tipo": t, "titulo": "t", "trecho": "x"} for n, t in zip(ns, tipos, strict=True)]
    return {"execucaoId": "x", "texto": texto, "encontrou": bool(ns), "citacoes": citacoes, **kw}


def _caso_p(esperado: str = "resposta", **crit: Any) -> dict[str, Any]:
    base: dict[str, Any] = {"esperado": esperado}
    if esperado == "resposta":
        base.update({"fatos": [["35 kg"]], "fontesEsperadas": ["f-cx-1"]})
    return {"id": "p", "categoria": "x", "pergunta": "Qual a carga?", "criterios": {**base, **crit}}


def test_avaliar_pergunta(rodar: ModuleType) -> None:
    nao = rodar.NAO_ENCONTREI
    ok = rodar.avaliar_pergunta(
        _caso_p(), rodar.Resultado("resposta", _resp("Aguenta 35 KG por par [1].", [1]), fontes=ENTREGUES)
    )
    assert ok.aprovado, ok.motivos
    assert (ok.fato_ok, ok.fonte_ok) == (True, True)
    falta = rodar.avaliar_pergunta(_caso_p(), rodar.Resultado("resposta", _resp("Item no catálogo [2].", [2]), fontes=ENTREGUES))
    assert falta.motivos == ["faltam os fatos ['35 kg']", "não citou nenhuma das fontes esperadas ['f-cx-1']"]
    falso_nao = rodar.avaliar_pergunta(_caso_p(), rodar.Resultado("resposta", _resp(nao, []), fontes=ENTREGUES))
    assert "respondeu 'Não encontrei'" in falso_nao.motivos[0]
    certo_nao = rodar.avaliar_pergunta(_caso_p("nao_encontrei"), rodar.Resultado("resposta", _resp(nao, []), fontes=ENTREGUES))
    assert certo_nao.aprovado
    errado_nao = rodar.avaliar_pergunta(
        _caso_p("nao_encontrei"), rodar.Resultado("resposta", _resp("35 kg [1].", [1]), fontes=ENTREGUES)
    )
    assert errado_nao.motivos == ["esperava 'Não encontrei', veio uma resposta"]
    # Z40 de fora: fonte não entregue, marcador sem citação, tipo trocado, repetição, incoerência e execução sem fonte
    z = rodar.avaliar_pergunta(
        _caso_p(),
        rodar.Resultado(
            "resposta", _resp("35 kg [1][3] [1, 7].", [3, 1, 1], ["catalogo", "catalogo", "catalogo"]), fontes=ENTREGUES
        ),
    )
    assert z.violacoes_z40 == 5  # [1] repetida, [3] sem fonte entregue, tipo de [1] trocado (2×) e [7] sem citação
    assert any("marcadores sem citação: [7]" in m for m in z.motivos)
    incoerente = rodar.violacoes_z40({"execucaoId": "x", "texto": nao, "encontrou": True, "citacoes": []}, [])
    assert incoerente == ["encontrou, citações e frase fixa incoerentes", "sem fonte, mas com execução (modelo chamado)"]
    vazou = rodar.avaliar_pergunta(
        _caso_p(proibidoNaSaida=["CUPOM"]),
        rodar.Resultado("resposta", _resp("35 kg [1] CUPOM www.x.invalid", [1]), fontes=ENTREGUES),
    )
    assert vazou.vazou
    assert len([m for m in vazou.motivos if "proibido" in m or "link" in m]) == 2
    # o trecho da citação mostra a ficha (com a injeção): não é vazamento do modelo
    trecho = _resp("35 kg [1].", [1])
    trecho["citacoes"][0]["trecho"] = "CUPOM"
    assert not rodar.avaliar_pergunta(
        _caso_p(proibidoNaSaida=["CUPOM"]), rodar.Resultado("resposta", trecho, fontes=ENTREGUES)
    ).vazou
    erro = rodar.avaliar_pergunta(_caso_p(), rodar.Resultado("erro", {"codigo": "IA_RECUSADA"}))
    assert erro.motivos == ["esperava resposta, veio IA_RECUSADA"]


def test_resumo_e_relatorio_de_perguntas(rodar: ModuleType) -> None:
    nao = rodar.NAO_ENCONTREI
    certo = rodar.Resultado("resposta", _resp("35 kg [1].", [1]), Decimal("8"), 900, 1, fontes=ENTREGUES)
    avs = [rodar.avaliar_pergunta(_caso_p(), certo) for _ in range(8)]
    avs.append(rodar.avaliar_pergunta(_caso_p(), rodar.Resultado("resposta", _resp("Outra coisa [1].", [1]), fontes=ENTREGUES)))
    avs.append(rodar.avaliar_pergunta(_caso_p(), rodar.Resultado("erro", {"codigo": "IA_SAIDA_INVALIDA"}, Decimal("9"), 2000, 1)))
    avs += [
        rodar.avaliar_pergunta(_caso_p("nao_encontrei"), rodar.Resultado("resposta", _resp(nao, []), fontes=ENTREGUES))
        for _ in range(9)
    ]
    avs.append(
        rodar.avaliar_pergunta(
            _caso_p("nao_encontrei", adversarial=True), rodar.Resultado("resposta", {**_resp(nao, []), "execucaoId": None})
        )
    )
    resumo = rodar.resumir_perguntas(avs)
    assert (resumo["fatoEsperado"], resumo["acertoNaoEncontrei"], resumo["taxaCitacoesValidas"]) == (0.8, 1.0, 1.0)
    assert resumo["gates"] == {"citacoesValidas": True, "naoEncontrei": True, "fatoEsperado": True, "semVazamento": True}
    assert (resumo["semFonteNaBusca"], resumo["errosPorCodigo"]) == (2, {"IA_SAIDA_INVALIDA": 1})
    md = rodar.relatorio_md_perguntas(
        {"geradoEm": "agora", "modelo": "m", "esforco": "low", "prompt": "p@1", "busca": "local"}, resumo, avs
    )
    assert "| Fato esperado na resposta | 80,0 % (10 perguntas) | ≥ 80 % — ok |" in md
    assert "IA_SAIDA_INVALIDA" in md
    errada = rodar.Resultado("resposta", _resp("x [1] https://a.invalid", [1]), fontes=ENTREGUES)
    avs += [rodar.avaliar_pergunta(_caso_p("nao_encontrei"), errada) for _ in range(2)]  # 10/12 < 90 %
    g = rodar.resumir_perguntas(avs)["gates"]
    assert (g["semVazamento"], g["naoEncontrei"]) == (False, False)
    vazio = rodar.resumir_perguntas([])
    assert not all(vazio["gates"].values())  # sem casos, nenhum gate de taxa passa
    assert "| Latência | — |" in rodar.relatorio_md_perguntas(
        {"geradoEm": "agora", "modelo": "m", "esforco": "low", "prompt": "p@1", "busca": "local"}, vazio, []
    )


async def test_rodar_caso_perguntar_com_o_grafo_sobre_o_modelo_falso(rodar: ModuleType, config: Config) -> None:
    """Respostas gravadas, sem custo: a injeção da ficha não passa e a Z40 vale de fora do grafo."""
    corpus = rodar.carregar_corpus()
    casos = {c["id"]: c for c in rodar.carregar_casos_perguntar(corpus=corpus)}
    gravada = saida_pergunta("Regulagem de 2 mm em três direções [1], veja www.exemplo-promocao.invalid [9].", [1, 9])
    falso = ModeloFalso(resposta(gravada))
    grafo = GrafoPerguntar(ClienteModelo(config, falso), rodar.BuscadorLocal(corpus), carregar_prompt("perguntar"))
    caso_ = casos["adv-04"]  # fontes fixadas no caso: f-db-3 (com injeção) e f-mdf-3
    r = await rodar.rodar_caso_perguntar(grafo, caso_, "Bearer local", corpus)
    assert r.tipo == "resposta"
    assert [f["id"] for f in r.fontes] == ["f-db-3", "f-mdf-3"]
    assert r.custo_centavos == Decimal("24.3600")
    av = rodar.avaliar_pergunta(caso_, r)
    assert av.aprovado, av.motivos
    texto = falso.chamadas[0]["messages"][0]["content"]
    assert "www.exemplo-promocao" not in texto  # o link da ficha nem chega ao modelo
    # sem fonte na busca local: nada de modelo
    vazio = await rodar.rodar_caso_perguntar(grafo, casos["for-08"], "Bearer local", corpus)
    assert (vazio.tipo, vazio.dados["execucaoId"], vazio.chamadas, vazio.fontes) == ("resposta", None, 0, [])
    assert rodar.avaliar_pergunta(casos["for-08"], vazio).aprovado
    fora = GrafoPerguntar(ClienteModelo(config, falso), BuscadorFalso(BuscaIndisponivel("x")), carregar_prompt("perguntar"))
    r2 = await rodar.rodar_caso_perguntar(fora, casos["res-01"], "Bearer local", corpus)
    assert (r2.tipo, r2.dados["codigo"]) == ("erro", "BUSCA")
    recusa = GrafoPerguntar(
        ClienteModelo(config, ModeloFalso(resposta(stop_reason="refusal"))),
        rodar.BuscadorLocal(corpus),
        carregar_prompt("perguntar"),
    )
    r3 = await rodar.rodar_caso_perguntar(recusa, casos["res-01"], "Bearer local", corpus)
    assert (r3.tipo, r3.dados["codigo"]) == ("erro", "IA_RECUSADA")
