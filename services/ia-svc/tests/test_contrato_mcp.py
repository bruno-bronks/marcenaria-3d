"""O contrato das ferramentas MCP (docs/contracts/mcp/esquadro-mcp.md) é o que o servidor expõe, e o catálogo base do
`obter_projeto` é o mesmo do core."""

from __future__ import annotations

import re
from pathlib import Path

from ia_svc.catalogo_base import NOMES_BASE

from .contrato_mcp import FIM, INICIO, documento_atual, documento_atualizado

BASE_TS = Path(__file__).resolve().parents[3] / "packages" / "core" / "src" / "catalogo" / "base.ts"


def test_documento_do_contrato_esta_atualizado() -> None:
    atual = documento_atual()
    assert INICIO in atual
    assert FIM in atual
    assert documento_atualizado() == atual, "rode `uv run python -m tests.contrato_mcp` em services/ia-svc"


def test_nomes_do_catalogo_base_iguais_aos_do_core() -> None:
    fonte = BASE_TS.read_text(encoding="utf-8")
    do_core = dict(re.findall(r'\{ ref: "([^"]+)", fab: "[^"]*", nome: "([^"]+)"', fonte))
    assert len(do_core) >= 20
    assert dict(NOMES_BASE) == do_core
