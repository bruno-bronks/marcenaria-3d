"""Prompts versionados no Git (SPEC-006 R15): `services/ia-svc/prompts/<nome>.md`, nunca editados em produção.

A versão é o SHA-256 (12 primeiros hex) do texto: vai em cada log e permite comparar evals entre versões. O texto é
o prompt de sistema inteiro e estável (prefixo de cache, R6): nada por requisição entra nele.

Na imagem, os arquivos ficam em `/app/prompts` (`IA_PROMPTS_DIR`); no repositório, ao lado de `src/`.
"""

from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass
from pathlib import Path

PASTA_PADRAO = Path(__file__).resolve().parents[2] / "prompts"


@dataclass(frozen=True)
class Prompt:
    nome: str
    texto: str
    versao: str

    @property
    def rotulo(self) -> str:
        return f"{self.nome}@{self.versao}"


def pasta_de_prompts() -> Path:
    return Path(os.environ.get("IA_PROMPTS_DIR") or PASTA_PADRAO)


def carregar_prompt(nome: str, pasta: Path | None = None) -> Prompt:
    """Lê o prompt na partida (falha cedo se faltar). Normaliza fim de linha para o hash não depender do checkout."""
    texto = ((pasta or pasta_de_prompts()) / f"{nome}.md").read_text(encoding="utf-8").replace("\r\n", "\n").strip()
    if not texto:
        raise ValueError(f"prompt vazio: {nome}")
    versao = hashlib.sha256(texto.encode("utf-8")).hexdigest()[:12]
    return Prompt(nome, texto, versao)
