"""Falsos da sugestão de item (F5.6): fontes no formato da rota interna (fornecedor fictício), saídas gravadas do modelo e
o catálogo da empresa falso."""

from __future__ import annotations

from typing import Any

from .falsos_perguntar import DOC, fonte

REF = "FEX-TEL-450"
REF_CHAPA = "FEX-MDF-BET"


def fonte_corredica(**kw: Any) -> dict[str, Any]:
    """Tabela de preços com a referência pedida (R$ 38,90 o par) e uma vizinha (R$ 42,50)."""
    base: dict[str, Any] = {
        "id": "tabela-1",
        "titulo": "Tabela de preços 2026 — Fornecedora Exemplo",
        "documentoId": DOC,
        "pagina": 2,
        "texto": (
            "Ref. FEX-TEL-450 — Corrediça telescópica 450 mm (par), aço zincado, 35 kg: R$ 38,90. "
            "Ref. FEX-TEL-500 — Corrediça telescópica 500 mm (par): R$ 42,50."
        ),
    }
    return fonte(**{**base, **kw})


def fonte_chapa(**kw: Any) -> dict[str, Any]:
    """Tabela de chapas: MDF Bétula em 15 e 18 mm e a fita de borda por metro."""
    base: dict[str, Any] = {
        "id": "tabela-2",
        "titulo": "Tabela de chapas — Fornecedora Exemplo",
        "documentoId": DOC,
        "pagina": 5,
        "texto": (
            "FEX-MDF-BET MDF Bétula, padrão amadeirado, chapa 2750 × 1850 mm: 15 mm R$ 249,90; 18 mm R$ 1.289,00. "
            "Fita de borda Bétula 22 mm: R$ 2,20 o metro."
        ),
    }
    return fonte(**{**base, **kw})


def fontes_sugestao() -> list[dict[str, Any]]:
    return [fonte_corredica(), fonte("boas-praticas"), fonte_chapa()]


def preco(centavos: int, n: int) -> dict[str, int]:
    return {"centavos": centavos, "fonte": n}


def saida_sugestao(**kw: Any) -> dict[str, Any]:
    """Saída gravada do modelo para a corrediça FEX-TEL-450, com o preço da fonte 1."""
    base: dict[str, Any] = {
        "identificado": True,
        "fab": "Fornecedora Exemplo",
        "nome": "Corrediça telescópica 450 mm (par)",
        "tipo": "corredica",
        "cor": "#9AA0A6",
        "tex": "liso",
        "espessuras": [],
        "precos": [],
        "preco": preco(3890, 1),
        "fita": None,
        "confianca": "alta",
        "justificativa": "A tabela de preços [1] traz esta referência com o nome e o preço do par.",
        "citacoes": [{"n": 1}],
    }
    return {**base, **kw}


def saida_chapa(**kw: Any) -> dict[str, Any]:
    """Saída gravada para a chapa FEX-MDF-BET: dois preços por espessura e a fita, todos da fonte 3."""
    return saida_sugestao(
        **{
            "nome": "MDF Bétula",
            "tipo": "chapa",
            "cor": "#d8c3a5",
            "tex": "madeira",
            "espessuras": [15, 18],
            "precos": [{"espessura": 15, **preco(24990, 3)}, {"espessura": 18, **preco(128900, 3)}],
            "preco": None,
            "fita": preco(220, 3),
            "citacoes": [{"n": 3}],
            **kw,
        }
    )


def nao_identificado(**kw: Any) -> dict[str, Any]:
    return saida_sugestao(
        **{
            "identificado": False,
            "fab": "",
            "nome": "",
            "tipo": "",
            "cor": "",
            "tex": "",
            "preco": None,
            "confianca": "baixa",
            "justificativa": "Nenhuma fonte cita esta referência e ela não indica o fabricante.",
            "citacoes": [],
            **kw,
        }
    )


class CatalogoFalso:
    """`GET /v1/catalogo/itens` da empresa: `ref → nome`, ou uma exceção."""

    def __init__(self, itens: dict[str, str] | Exception | None = None) -> None:
        self.itens = itens if itens is not None else {"EMP-001": "Puxador da casa"}
        self.chamadas: list[str] = []

    async def nomes_da_empresa(self, authorization: str) -> dict[str, str]:
        self.chamadas.append(authorization)
        if isinstance(self.itens, Exception):
            raise self.itens
        return dict(self.itens)


__all__ = [
    "REF",
    "REF_CHAPA",
    "CatalogoFalso",
    "fonte_chapa",
    "fonte_corredica",
    "fontes_sugestao",
    "nao_identificado",
    "preco",
    "saida_chapa",
    "saida_sugestao",
]
