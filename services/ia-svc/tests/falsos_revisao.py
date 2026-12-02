"""Falsos da revisão (F5.2, F5.4): módulos no formato do editor, achados de regra do core (com `troca`), o mapa de
compatibilidade das referências usadas e saídas gravadas do modelo."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from ia_svc.esquemas import Ambiente, ModuloProjeto, RespostaRevisaoRegra
from ia_svc.revisao_core import RevisaoIndisponivel

from .falsos import AMBIENTE


def modulo_projeto(**kw: Any) -> dict[str, Any]:
    """Schema `Modulo` (como o editor manda)."""
    base: dict[str, Any] = {
        "id": "m1",
        "type": "balcao",
        "nome": "Balcão da pia",
        "x": 0,
        "y": 100,
        "z": 0,
        "rot": 0,
        "w": 800,
        "h": 720,
        "d": 560,
        "t": 18,
        "doors": 2,
        "drawers": 0,
        "drawerPos": "topo",
        "shelves": 1,
        "div": 0,
        "feet": True,
        "panel": False,
        "top": False,
        "mat": "DTX-BRD",
        "matF": "DTX-BRD",
        "matB": "DTX-FDO",
        "hinge": "BLM-CLIP",
        "slide": "FGV-TEL-45",
        "handle": "PUX-128",
        "ov": {},
    }
    return {**base, **kw}


def projeto_cozinha() -> list[dict[str, Any]]:
    return [
        modulo_projeto(id="m1", nome="Balcão da pia", x=0, w=1200),
        modulo_projeto(id="m2", type="gaveteiro", nome="Gaveteiro", x=1200, w=600, doors=0, drawers=3, shelves=0),
        modulo_projeto(id="m3", type="aereo", nome="Aéreo", x=0, y=1500, w=1200, h=700, d=350, feet=False),
    ]


def achado_regra(
    codigo: str = "REV_ALTURA_BANCADA",
    modulo: int | None = 0,
    severidade: str = "media",
    categoria: str = "ergonomia",
    modulo_id: str | None = "m1",
    **kw: Any,
) -> dict[str, Any]:
    dados: dict[str, Any] = {
        "id": f"{codigo}:{modulo_id}" if modulo is not None else codigo,
        "origem": "regra",
        "severidade": severidade,
        "categoria": categoria,
        "modulo": modulo,
        "codigo": codigo,
        "mensagem": f"Mensagem da regra {codigo}.",
        "sugestao": "Sugestão da regra.",
        **kw,
    }
    if modulo is not None and modulo_id is not None:
        dados["moduloId"] = modulo_id
    return dados


def resumo_corte(**kw: Any) -> dict[str, Any]:
    return {
        "modulos": 3,
        "pecas": 30,
        "chapas": 2,
        "temSobra": False,
        "totalCentavos": 987600,
        "aproveitamento": [{"material": "DTX-BRD", "espessura": 18, "chapas": 2, "ocupacao": 0.71}],
        **kw,
    }


def troca_sugerida(
    campo: str = "hinge", atual: str = "BLM-CLIP", substitutos: list[str] | None = None, motivo: str = "mesmo-tipo"
) -> dict[str, Any]:
    """Schema `TrocaSugerida` (R22): só em achado de regra."""
    refs = substitutos if substitutos is not None else ["FGV-DOB35-AMT"]
    return {"campo": campo, "atual": atual, "substitutos": [{"ref": r, "nome": f"Item {r}", "motivo": motivo} for r in refs]}


def mapa_ref(ref: str = "BLM-CLIP", **kw: Any) -> dict[str, Any]:
    """Uma entrada de `compatibilidade` da rota interna (R24)."""
    return {
        "ref": ref,
        "nome": kw.pop("nome", f"Item {ref}"),
        "substitutos": kw.pop(
            "substitutos", [{"ref": "HTT-8645I", "nome": "Dobradiça Sensys", "motivo": "cadastrado", "nota": "mesma furação"}]
        ),
        "incompativelCom": kw.pop("incompativelCom", [{"ref": "DTX-PTX", "nome": "MDF Preto"}]),
        "exige": kw.pop("exige", [{"tipo": "espessura_porta", "min": 16, "max": 19}]),
        **kw,
    }


def resposta_regra(
    achados: list[dict[str, Any]] | None = None, compatibilidade: list[dict[str, Any]] | None = None, **resumo: Any
) -> RespostaRevisaoRegra:
    dados: dict[str, Any] = {"achados": achados or [], "resumo": resumo_corte(**resumo)}
    if compatibilidade is not None:
        dados["compatibilidade"] = compatibilidade
    return RespostaRevisaoRegra.model_validate(dados)


def achado_ia(
    codigo: str = "IA_CIRCULACAO", modulo: int | None = 0, severidade: str = "media", categoria: str = "ergonomia", **kw: Any
) -> dict[str, Any]:
    return {
        "severidade": severidade,
        "categoria": categoria,
        "modulo": modulo,
        "codigo": codigo,
        "mensagem": kw.pop("mensagem", f"Achado da IA {codigo}."),
        "sugestao": kw.pop("sugestao", "Sugestão da IA."),
        **kw,
    }


def saida_revisao(achados: list[dict[str, Any]] | None = None, resumo: str = "Projeto bem resolvido.") -> dict[str, Any]:
    return {"achados": achados if achados is not None else [achado_ia()], "resumo": resumo}


class RevisorFalso:
    def __init__(self, *respostas: RespostaRevisaoRegra | Exception) -> None:
        self.respostas = list(respostas) or [resposta_regra([achado_regra()])]
        self.chamadas: list[tuple[str, Ambiente, list[ModuloProjeto], dict[str, Any] | None]] = []

    async def revisar(
        self, authorization: str, ambiente: Ambiente, modulos: Sequence[ModuloProjeto], settings: dict[str, Any] | None
    ) -> RespostaRevisaoRegra:
        self.chamadas.append((authorization, ambiente, list(modulos), settings))
        r = self.respostas.pop(0) if len(self.respostas) > 1 else self.respostas[0]
        if isinstance(r, Exception):
            raise r
        return r


__all__ = [
    "AMBIENTE",
    "RevisaoIndisponivel",
    "RevisorFalso",
    "achado_ia",
    "achado_regra",
    "mapa_ref",
    "modulo_projeto",
    "projeto_cozinha",
    "resposta_regra",
    "resumo_corte",
    "saida_revisao",
    "troca_sugerida",
]
