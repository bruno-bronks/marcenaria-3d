"""Falsos da pergunta com fontes (F5.3): fontes no formato da rota interna, saídas gravadas do modelo e busca falsa."""

from __future__ import annotations

from typing import Any

from ia_svc.conhecimento import BuscaIndisponivel, BuscaRecusada
from ia_svc.esquemas import Fonte

DOC = "6a1f3c2e-8b4d-4e7f-9a10-2b3c4d5e6f70"


def fonte(tipo: str = "ficha-tecnica", **kw: Any) -> dict[str, Any]:
    """Uma fonte como `/interno/conhecimento/buscar` devolve (fornecedor fictício)."""
    base: dict[str, Any] = {
        "ficha-tecnica": {
            "id": "trecho-1",
            "tipo": "ficha-tecnica",
            "titulo": "Corrediça telescópica CX-45 — Fornecedora Exemplo",
            "documentoId": DOC,
            "pagina": 3,
            "texto": "Capacidade de carga: 35 kg por par. Comprimentos de 250 a 550 mm, de 50 em 50 mm.",
        },
        "boas-praticas": {
            "id": "global-1",
            "tipo": "boas-praticas",
            "titulo": "Revisão técnica — alturas",
            "texto": "A altura final da bancada de cozinha fica entre 850 e 950 mm.",
        },
        "catalogo": {
            "id": "item-1",
            "tipo": "catalogo",
            "titulo": "Corrediça telescópica 450 mm",
            "ref": "FGV-TEL-45",
            "texto": "Corrediça telescópica 450 mm; preço R$ 38,90 o par.",
        },
    }[tipo]
    return {**base, **kw}


def fontes_padrao() -> list[dict[str, Any]]:
    return [
        fonte(),
        fonte("boas-praticas"),
        fonte("catalogo"),
        fonte(id="trecho-2", pagina=4, texto="Folga lateral de 13 mm por lado entre a gaveta e a caixa."),
    ]


def como_fontes(dados: list[dict[str, Any]]) -> list[Fonte]:
    return [Fonte.model_validate(d) for d in dados]


def saida_pergunta(
    texto: str = "A corrediça CX-45 aguenta 35 kg por par [1].",
    citacoes: list[int] | None = None,
    *,
    suficiente: bool = True,
) -> dict[str, Any]:
    return {"suficiente": suficiente, "texto": texto, "citacoes": [{"n": n} for n in (citacoes if citacoes is not None else [1])]}


class BuscadorFalso:
    def __init__(self, *respostas: list[dict[str, Any]] | Exception) -> None:
        self.respostas = list(respostas) or [fontes_padrao()]
        self.chamadas: list[tuple[str, str]] = []

    async def buscar(self, authorization: str, pergunta: str) -> list[Fonte]:
        self.chamadas.append((authorization, pergunta))
        r = self.respostas.pop(0) if len(self.respostas) > 1 else self.respostas[0]
        if isinstance(r, Exception):
            raise r
        return como_fontes(r)


__all__ = [
    "DOC",
    "BuscaIndisponivel",
    "BuscaRecusada",
    "BuscadorFalso",
    "como_fontes",
    "fonte",
    "fontes_padrao",
    "saida_pergunta",
]
