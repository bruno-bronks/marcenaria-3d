"""Falsos do rascunho por fotos (F5.7): imagens de poucos bytes com os *magic bytes* certos, pedidos e saídas gravadas do
modelo. Nenhuma foto real: os bytes são gerados aqui."""

from __future__ import annotations

import base64
import struct
import zlib
from typing import Any

from .falsos import modulo

# Marcadores únicos: se aparecerem em log, evento SSE ou resposta de erro, houve vazamento (T-SPEC-006-37).
MARCADOR_IMAGEM = b"MARCADOR-IMAGEM-q8Zt3"
MARCADOR_LEGENDA = "MARCADOR-LEGENDA-w4Kp9"
MARCADOR_DESCRICAO = "MARCADOR-DESCRICAO-h2Vn6"
MARCADOR_ARQUIVO = "foto-da-sala-do-cliente-MARCADOR.jpg"


def _png_1x1() -> bytes:
    """PNG válido de 1 × 1 pixel (cinza), com CRC em cada bloco."""

    def bloco(tipo: bytes, dados: bytes) -> bytes:
        return struct.pack(">I", len(dados)) + tipo + dados + struct.pack(">I", zlib.crc32(tipo + dados) & 0xFFFFFFFF)

    cabecalho = struct.pack(">IIBBBBB", 1, 1, 8, 0, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + bloco(b"IHDR", cabecalho) + bloco(b"IDAT", zlib.compress(b"\x00\x80")) + bloco(b"IEND", b"")


PNG = _png_1x1()
# JPEG e WebP: só o que importa para a conferência (os bytes iniciais), com o marcador no meio.
JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" + MARCADOR_IMAGEM * 4 + b"\xff\xd9"
WEBP = b"RIFF" + struct.pack("<I", 4 + 8 + 32) + b"WEBPVP8L" + struct.pack("<I", 32) + MARCADOR_IMAGEM + b"\x00" * 11
PDF = b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<< /Type /Catalog >>\nendobj\n" + MARCADOR_IMAGEM


def b64(dados: bytes) -> str:
    return base64.b64encode(dados).decode("ascii")


def imagem(dados: bytes = JPEG, tipo: str = "image/jpeg", legenda: str | None = None) -> dict[str, Any]:
    corpo: dict[str, Any] = {"tipo": tipo, "dados": b64(dados)}
    if legenda is not None:
        corpo["legenda"] = legenda
    return corpo


def referencia(mm: int = 3000, tipo: str = "largura-parede", descricao: str | None = "parede da pia") -> dict[str, Any]:
    corpo: dict[str, Any] = {"tipo": tipo, "mm": mm}
    if descricao is not None:
        corpo["descricao"] = descricao
    return corpo


def pedido(**kw: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "imagens": [imagem(legenda="parede da pia"), imagem(PNG, "image/png"), imagem(WEBP, "image/webp")],
        "referencia": referencia(),
        "descricao": "Cozinha com balcão sob a janela e aéreos.",
    }
    return {**base, **kw}


AMBIENTE_IA = {"w": 3000, "d": 2400, "h": 2600, "wallR": True, "floor": "porcelanato"}


def abertura(**kw: Any) -> dict[str, Any]:
    base = {"tipo": "janela", "parede": "fundo", "x": 900, "largura": 1200, "altura": 1000, "peitoril": 1100}
    return {**base, **kw}


def ponto(**kw: Any) -> dict[str, Any]:
    base = {"tipo": "agua", "parede": "fundo", "x": 1500, "altura": 600}
    return {**base, **kw}


def cozinha_sob_janela() -> list[dict[str, Any]]:
    return [
        modulo(nome="Balcão da pia", x=900, w=1200, doors=2),
        modulo(type="gaveteiro", nome="Gaveteiro", x=2100, w=600, doors=0, drawers=3, shelves=0),
        modulo(type="tampo", nome="Tampo", x=900, y=820, w=1800, h=36, d=600, doors=0, shelves=0),
        modulo(type="aereo", nome="Aéreo", x=0, y=1500, w=800, h=700, d=350, doors=2),
    ]


def saida_rascunho(**kw: Any) -> dict[str, Any]:
    """Saída gravada do modelo: cozinha 3000 × 2400 × 2600 com janela e porta, pontos de água, esgoto e elétrica."""
    base: dict[str, Any] = {
        "foraDoDominio": False,
        "ambiente": AMBIENTE_IA,
        "modulos": cozinha_sob_janela(),
        "aberturas": [abertura(), abertura(tipo="porta", parede="esquerda", x=200, largura=800, altura=2100, peitoril=None)],
        "pontos": [ponto(), ponto(tipo="esgoto", altura=500), ponto(tipo="eletrica", x=2500, altura=1100)],
        "confianca": "alta",
        "observacoes": "Escala pela largura da parede do fundo (3000 mm).",
        "avisos": ["Confira a altura do peitoril da janela."],
    }
    return {**base, **kw}


def fora_do_dominio() -> dict[str, Any]:
    return saida_rascunho(
        foraDoDominio=True,
        ambiente={"w": 3000, "d": 3000, "h": 2600, "wallR": False, "floor": "madeira"},
        modulos=[],
        aberturas=[],
        pontos=[],
        confianca="baixa",
        observacoes="As fotos não mostram um cômodo.",
        avisos=[],
    )
