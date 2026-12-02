"""Gera a seção de esquemas de docs/contracts/mcp/esquadro-mcp.md a partir do servidor MCP (a fonte da verdade é o código).

Uso, na pasta services/ia-svc: `uv run python -m tests.contrato_mcp` reescreve a seção entre os marcadores. O teste
`test_contrato_mcp.py` falha se o documento estiver desatualizado.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import httpx

from ia_svc.config import ler_config
from ia_svc.ferramentas_mcp import PAPEIS_POR_FERRAMENTA, ErroMcp, Ferramentas
from ia_svc.fontes_mcp import ClienteFontes
from ia_svc.servidor_mcp import criar_servidor

DOCUMENTO = Path(__file__).resolve().parents[3] / "docs" / "contracts" / "mcp" / "esquadro-mcp.md"
INICIO = "<!-- esquemas:inicio (gerado por services/ia-svc/tests/contrato_mcp.py; não edite à mão) -->"
FIM = "<!-- esquemas:fim -->"


async def _ferramentas() -> list[dict[str, Any]]:
    config = ler_config({"OIDC_ISSUER": "https://auth.exemplo.com", "OIDC_AUDIENCE": "1"})
    fontes = ClienteFontes("http://projeto-svc", "http://producao-svc", httpx.AsyncClient())
    servidor = criar_servidor(config, Ferramentas(fontes))
    saida = []
    for t in await servidor.list_tools():
        d = t.model_dump(mode="json", by_alias=True, exclude_none=True)
        saida.append(
            {
                "name": d["name"],
                "title": d.get("title"),
                "papeis": list(PAPEIS_POR_FERRAMENTA[d["name"]]),
                "description": d.get("description"),
                "inputSchema": d["inputSchema"],
                "outputSchema": d.get("outputSchema"),
            }
        )
    await fontes.http.aclose()
    return saida


def secao() -> str:
    ferramentas = asyncio.run(_ferramentas())
    partes = [INICIO, ""]
    for f in ferramentas:
        partes += [f"### `{f['name']}`", "", "```json", json.dumps(f, ensure_ascii=False, indent=2), "```", ""]
    partes += [
        "### Erro da ferramenta (`structuredContent` com `isError: true`)",
        "",
        "```json",
        json.dumps(ErroMcp.model_json_schema(), ensure_ascii=False, indent=2),
        "```",
        "",
        FIM,
    ]
    return "\n".join(partes)


def documento_atual() -> str:
    return DOCUMENTO.read_text(encoding="utf-8")


def documento_atualizado() -> str:
    atual = documento_atual()
    antes, resto = atual.split(INICIO, 1)
    _, depois = resto.split(FIM, 1)
    return antes + secao() + depois


if __name__ == "__main__":
    DOCUMENTO.write_text(documento_atualizado(), encoding="utf-8", newline="\n")
    print(f"atualizado: {DOCUMENTO}")
