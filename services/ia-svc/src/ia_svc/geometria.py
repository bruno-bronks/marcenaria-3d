"""Política geométrica da proposta (SPEC-006 R10, saída): dentro do ambiente e sem sobreposição.

O core (`/interno/engenharia/validar`) confere cada módulo isolado (limites, gavetas, portas, plano de corte), mas
não a posição no ambiente. Estas duas regras completam a validação ANTES de a proposta chegar ao editor e entram no
mesmo ciclo de correção que as violações do core. Mesma convenção do editor (apps/web/src/viewer/arrastar.ts):
o módulo é posicionado pelo canto (x, z), gira em torno do centro (x + w/2, z + d/2) e, girado 90°/270°, a pegada
no piso troca largura por profundidade. Na altura, ocupa [y, y + h].

Candidata a ir para o core (`validarLayout`) quando o editor também precisar dela; até lá, os testes fixam o comportamento.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from .esquemas import Y_PADRAO, Ambiente, ModuloIa, ModuloProposto, Violacao

# Encostar não é sobrepor: só conta interpenetração acima de 1 mm em todos os eixos.
TOLERANCIA_MM = 1.0


@dataclass(frozen=True)
class Caixa:
    x0: float
    x1: float
    y0: float
    y1: float
    z0: float
    z1: float


def caixa(m: ModuloIa | ModuloProposto) -> Caixa:
    girado = (m.rot // 90) % 2 == 1
    ex, ez = (m.d, m.w) if girado else (m.w, m.d)
    cx, cz = m.x + m.w / 2, m.z + m.d / 2
    y = m.y if m.y is not None else Y_PADRAO[m.type]
    return Caixa(cx - ex / 2, cx + ex / 2, y, y + m.h, cz - ez / 2, cz + ez / 2)


def _sobrepoe(a: Caixa, b: Caixa) -> bool:
    return (
        min(a.x1, b.x1) - max(a.x0, b.x0) > TOLERANCIA_MM
        and min(a.y1, b.y1) - max(a.y0, b.y0) > TOLERANCIA_MM
        and min(a.z1, b.z1) - max(a.z0, b.z0) > TOLERANCIA_MM
    )


def verificar_layout(
    ambiente: Ambiente, modulos: Sequence[ModuloIa], existentes: Sequence[ModuloProposto] = ()
) -> list[Violacao]:
    """Violações bloqueantes de posição. `modulo` = índice em `modulos` (o mesmo que o modelo vê)."""
    violacoes: list[Violacao] = []
    caixas = [caixa(m) for m in modulos]
    for i, c in enumerate(caixas):
        fora = []
        if c.x0 < 0 or c.x1 > ambiente.w:
            fora.append(f"largura do ambiente (x de {c.x0:g} a {c.x1:g}; o ambiente vai de 0 a {ambiente.w})")
        if c.z0 < 0 or c.z1 > ambiente.d:
            fora.append(f"profundidade do ambiente (z de {c.z0:g} a {c.z1:g}; o ambiente vai de 0 a {ambiente.d})")
        if c.y1 > ambiente.h:
            fora.append(f"altura do ambiente (topo em {c.y1:g}; o pé-direito é {ambiente.h})")
        if fora:
            violacoes.append(
                Violacao(
                    modulo=i,
                    codigo="IA_FORA_DO_AMBIENTE",
                    mensagem="O módulo sai da " + " e da ".join(fora) + ".",
                )
            )
    for i in range(len(caixas)):
        for j in range(i + 1, len(caixas)):
            if _sobrepoe(caixas[i], caixas[j]):
                violacoes.append(
                    Violacao(
                        modulo=j,
                        codigo="IA_SOBREPOSICAO",
                        mensagem=f"O módulo modulos[{j}] ocupa o mesmo espaço que modulos[{i}].",
                    )
                )
    atuais = [caixa(m) for m in existentes]
    for i, c in enumerate(caixas):
        for k, e in enumerate(atuais):
            if _sobrepoe(c, e):
                violacoes.append(
                    Violacao(
                        modulo=i,
                        codigo="IA_SOBREPOE_EXISTENTE",
                        mensagem=f"O módulo ocupa o mesmo espaço que o módulo atual de índice {k} do projeto.",
                    )
                )
    return violacoes
