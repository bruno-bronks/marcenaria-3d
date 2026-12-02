"""Falsos do servidor MCP: projeto-svc e producao-svc num `httpx.MockTransport` que grava TODA chamada recebida.

O falso imita a RLS: cada empresa (org do token) só enxerga os próprios projetos; projeto de outra empresa → 404, como o
projeto-svc faz. Nenhuma chamada sai para a rede.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import httpx
import jwt

from .conftest import CLAIM_ORG, ORG, OUTRA_ORG

PROJETO_SVC = "http://projeto-svc.teste"
PRODUCAO_SVC = "http://producao-svc.teste"
CLIENTE_MCP = "312909075212468632@esquadro"
RECURSO = "https://marcenaria.bronks.ia.br/mcp"
HOST = "marcenaria.bronks.ia.br"

# Z42: lista permitida do lado de quem RECEBE (método, serviço, caminho exato por regex).
PERMITIDAS: tuple[tuple[str, str, re.Pattern[str]], ...] = (
    ("GET", PROJETO_SVC, re.compile(r"/v1/projetos")),
    ("GET", PROJETO_SVC, re.compile(r"/v1/projetos/(?!\.+$)[A-Za-z0-9_.-]{1,64}")),
    ("GET", PROJETO_SVC, re.compile(r"/v1/catalogo/itens")),
    ("POST", PROJETO_SVC, re.compile(r"/interno/catalogo/buscar")),
    ("POST", PRODUCAO_SVC, re.compile(r"/interno/engenharia/simular")),
)


def modulo(**kw: Any) -> dict[str, Any]:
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
        "shelves": 1,
        "div": 0,
        "mat": "DTX-BRD",
        "matF": "EMP-NOGAL",
        "matB": "GEN-MDF6-BR",
        "hinge": "BLM-71B3550",
        "handle": "REF-SUMIU",
        "ov": {"lat-esq": {"mat": "DTX-HAN"}},
    }
    return {**base, **kw}


def documento(id_: str, nome: str, **kw: Any) -> dict[str, Any]:
    return {
        "id": id_,
        "name": nome,
        "client": {"name": "Fulana de Tal", "phone": "(11) 99999-0000", "addr": "Rua Secreta, 42"},
        "room": {"w": 3000, "d": 2000, "h": 2600, "wallR": False, "floor": "madeira"},
        "settings": {"margem": 35, "impostos": 8},
        "modules": [modulo(), modulo(id="m2", type="aereo", nome="Aéreo", y=1500, mat=None, matF=None, matB=None, hinge=None)],
        **kw,
    }


def resumo(id_: str, nome: str, rev: int = 3) -> dict[str, Any]:
    return {"id": id_, "nome": nome, "rev": rev, "qtdModulos": 2, "atualizadoEm": "2026-12-01T12:00:00.000Z"}


def simulacao(id_: str, nome: str, *, com_orcamento: bool, tem_sobra: bool = False) -> dict[str, Any]:
    return {
        "projeto": {"id": id_, "nome": nome, "revisao": 3},
        "corte": {
            "totalChapas": 3,
            "chapas": [
                {"material": "DTX-BRD", "nome": "MDF Branco Diamante", "espessura": 18, "quantidade": 2, "aproveitamento": 0.812},
                {
                    "material": "GEN-MDF6-BR",
                    "nome": "MDF Branco 6 mm (fundo)",
                    "espessura": 6,
                    "quantidade": 1,
                    "aproveitamento": 0.4,
                },
            ],
            "pecas": 24,
            "metrosFita": 31.4,
            "retalhos": [{"material": "DTX-BRD", "espessura": 18, "comprimento": 1200, "largura": 400}],
            "temSobra": tem_sobra,
        },
        "orcamento": {
            "totalCentavos": 1234567,
            "grupos": [{"grupo": "Chapas", "centavos": 400000}, {"grupo": "Ferragens", "centavos": 120000}],
            "config": {"margem": 35, "impostos": 8, "descontoVista": 5, "parcelas": 10, "validade": 15},
        }
        if com_orcamento
        else None,
        "revisao": [
            {
                "id": "REV_CORREDICA_LONGA:m1",
                "origem": "regra",
                "severidade": "alta",
                "categoria": "ferragens",
                "modulo": 0,
                "moduloId": "m1",
                "codigo": "REV_CORREDICA_LONGA",
                "mensagem": "Corrediça maior que a caixa.",
            },
            {
                "id": "REV_APROVEITAMENTO",
                "origem": "regra",
                "severidade": "baixa",
                "categoria": "aproveitamento",
                "modulo": None,
                "codigo": "REV_APROVEITAMENTO",
                "mensagem": "Aproveitamento baixo no fundo.",
            },
        ],
    }


ITEM_BUSCA = {
    "ref": "BLM-71B3550",
    "nome": "Dobradiça Clip top Blumotion 110° reta",
    "fab": "Blum",
    "tipo": "dobradica",
    "preco": 3890,
    "compatibilidade": {
        "substitutos": [{"ref": "HTT-8645I", "nome": "Dobradiça Sensys 8645i 110° com amortecedor"}],
        "incompativelCom": [],
        "exige": [{"tipo": "espessura_porta", "min": 15, "max": 19}],
    },
}


@dataclass
class Fontes:
    """Estado das fontes falsas e o registro das chamadas recebidas."""

    projetos: dict[str, dict[str, dict[str, Any]]] = field(
        default_factory=lambda: {
            ORG: {"p1": documento("p1", "Cozinha da Ana"), "p2": documento("p2", "Dormitório São João")},
            OUTRA_ORG: {"segredo": documento("segredo", "Projeto Sigiloso da Outra Empresa")},
        }
    )
    itens_empresa: list[dict[str, Any]] = field(default_factory=lambda: [{"ref": "EMP-NOGAL", "nome": "Nogal da Casa"}])
    chamadas: list[httpx.Request] = field(default_factory=list)
    tem_sobra: bool = False
    # Respostas forçadas por (método, caminho): status, corpo JSON ou exceção.
    forcar: dict[tuple[str, str], Callable[[httpx.Request], httpx.Response]] = field(default_factory=dict)

    @staticmethod
    def org(req: httpx.Request) -> str:
        token = req.headers.get("authorization", "").removeprefix("Bearer ")
        claims = jwt.decode(token, options={"verify_signature": False})
        return str(claims[CLAIM_ORG])

    @staticmethod
    def papeis(req: httpx.Request) -> set[str]:
        token = req.headers.get("authorization", "").removeprefix("Bearer ")
        claims = jwt.decode(token, options={"verify_signature": False})
        brutos = next((v for k, v in claims.items() if k.endswith(":roles")), {}) or {}
        return set(brutos)

    def __call__(self, req: httpx.Request) -> httpx.Response:
        self.chamadas.append(req)
        chave = (req.method, req.url.path)
        if chave in self.forcar:
            return self.forcar[chave](req)
        base = f"{req.url.scheme}://{req.url.host}"
        meus = self.projetos.get(self.org(req), {})
        caminho = req.url.path
        if base == PROJETO_SVC and req.method == "GET" and caminho == "/v1/projetos":
            return httpx.Response(200, json={"itens": [resumo(k, v["name"]) for k, v in meus.items()], "proximoCursor": None})
        if base == PROJETO_SVC and req.method == "GET" and caminho.startswith("/v1/projetos/"):
            doc = meus.get(caminho.removeprefix("/v1/projetos/"))
            if doc is None:
                return _nao_encontrado()
            return httpx.Response(
                200,
                json={
                    "id": doc["id"],
                    "rev": 3,
                    "criadoEm": "2026-11-01T00:00:00Z",
                    "atualizadoEm": "2026-12-01T00:00:00Z",
                    "projeto": doc,
                },
            )
        if base == PROJETO_SVC and req.method == "GET" and caminho == "/v1/catalogo/itens":
            return httpx.Response(200, json={"itens": self.itens_empresa, "proximoCursor": None, "versao": "1"})
        if base == PROJETO_SVC and req.method == "POST" and caminho == "/interno/catalogo/buscar":
            corpo = json.loads(req.content)
            itens = [] if corpo["termo"] == "nada" else [ITEM_BUSCA]
            return httpx.Response(200, json={"itens": itens})
        if base == PRODUCAO_SVC and req.method == "POST" and caminho == "/interno/engenharia/simular":
            pid = json.loads(req.content)["projetoId"]
            doc = meus.get(pid)
            if doc is None:
                return _nao_encontrado()
            com_orcamento = bool({"dono", "projetista"} & self.papeis(req))
            return httpx.Response(200, json=simulacao(pid, doc["name"], com_orcamento=com_orcamento, tem_sobra=self.tem_sobra))
        return httpx.Response(404, json={"codigo": "RECURSO_NAO_ENCONTRADO"})


def _nao_encontrado() -> httpx.Response:
    return httpx.Response(
        404,
        json={"type": "https://esquadro.app/erros/PROJETO_NAO_ENCONTRADO", "status": 404, "codigo": "PROJETO_NAO_ENCONTRADO"},
        headers={"content-type": "application/problem+json"},
    )
