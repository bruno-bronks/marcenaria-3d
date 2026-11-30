"""Logs JSON em uma linha (mesmos campos-base dos serviços TS: servico, versao), sem dados pessoais.

Nunca registre cabeçalhos de autorização, a chave da Anthropic, IP do cliente nem texto digitado pelo usuário.
"""

from __future__ import annotations

import json
import logging
import sys
import time
from typing import Any

NOME_SERVICO = "ia-svc"
_ATRIBUTOS_PADRAO = set(vars(logging.makeLogRecord({}))) | {"message", "asctime", "taskName", "color_message"}
_NIVEIS = {"CRITICAL": 60, "ERROR": 50, "WARNING": 40, "INFO": 30, "DEBUG": 20}  # números do pino


class FormatoJson(logging.Formatter):
    def __init__(self, versao: str) -> None:
        super().__init__()
        self.versao = versao

    def format(self, record: logging.LogRecord) -> str:
        linha: dict[str, Any] = {
            "level": _NIVEIS.get(record.levelname, 30),
            "time": int(record.created * 1000),
            "servico": NOME_SERVICO,
            "versao": self.versao,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        for chave, valor in vars(record).items():
            if chave not in _ATRIBUTOS_PADRAO and not chave.startswith("_"):
                linha[chave] = valor
        if record.exc_info and record.exc_info[0] is not None:
            linha["err"] = {"type": record.exc_info[0].__name__, "message": str(record.exc_info[1])}
        return json.dumps(linha, ensure_ascii=False, default=str)


def configurar_logs(nivel: str, versao: str) -> None:
    """Troca os handlers do root e do Uvicorn pelo formato JSON; o log de acesso do Uvicorn (com IP) fica desligado."""
    manipulador = logging.StreamHandler(sys.stdout)
    manipulador.setFormatter(FormatoJson(versao))
    raiz = logging.getLogger()
    raiz.handlers = [manipulador]
    raiz.setLevel(nivel)
    for nome in ("uvicorn", "uvicorn.error"):
        lg = logging.getLogger(nome)
        lg.handlers = []
        lg.propagate = True
    acesso = logging.getLogger("uvicorn.access")
    acesso.handlers = []
    acesso.propagate = False
    acesso.disabled = True
    # O SDK e o httpx registram URLs e cabeçalhos em DEBUG: ficam em WARNING mesmo com LOG_LEVEL=debug.
    for nome in ("anthropic", "httpx", "httpcore"):
        logging.getLogger(nome).setLevel(logging.WARNING)


def agora_ms() -> float:
    return time.perf_counter() * 1000
