"""`POST /v1/ia/revisar` (contrato 1.22.0; SPEC-006 R18, R19; Z39): revisão do projeto pela IA, por SSE.

Mesmo esqueleto de `/v1/ia/gerar` (`rota_ia.RotaIaSSE`): identidade → papel → corpo → chave/circuito →
achados de regra no producao-svc (sem custo; ANTES do débito, para que um projeto que o core recusa não gaste consulta):
  422 MODULO_INVALIDO (com `violacoes`) / PROJETO_NAO_PROCESSAVEL / REQUISICAO_INVALIDA, 401, 403, 413 repassados;
  core fora → 503 SERVICO_INDISPONIVEL; em todos, sem débito e sem chamar o modelo
→ débito de 1 consulta tipo `revisao` (429 ou 402 sem chamar o modelo) → fluxo SSE: `progresso{analisando, 1}` antes de
qualquer chamada ao modelo, `progresso{revisando, n}` e um evento final `revisao` (RevisaoProjeto) ou `erro`
(`IA_SAIDA_INVALIDA`, `IA_RECUSADA`, `IA_INDISPONIVEL`), com estorno em qualquer fim sem revisão.
"""

from __future__ import annotations

import logging
import uuid
from types import MappingProxyType
from typing import Any

from fastapi import Request, Response

from .creditos import ClienteCreditos, TipoConsumo
from .esquemas import PedidoRevisar, RespostaRevisaoRegra, RevisaoProjeto
from .grafos.revisar_projeto import Contexto, GrafoRevisarProjeto
from .identidade import Identidade
from .modelo import ClienteModelo
from .problemas import nao_autenticado, problema
from .revisao_core import RevisaoIndisponivel, RevisaoRecusada
from .rota_ia import Autenticar, Emitir, Final, RotaIaSSE

log = logging.getLogger("ia_svc.revisar")

TITULOS_422 = {
    "MODULO_INVALIDO": ("Há módulos fora dos limites", "Corrija os módulos apontados antes de pedir a revisão."),
    "PROJETO_NAO_PROCESSAVEL": (
        "O projeto não pôde ser processado",
        "O cálculo de peças e corte não conseguiu avaliar os módulos (confira os ajustes de peça).",
    ),
    "REQUISICAO_INVALIDA": ("Requisição inválida", "O projeto enviado não passou na validação do serviço de engenharia."),
}

# Lidos a cada execução (os testes ajustam por monkeypatch neste módulo).
PRAZO_EXECUCAO_S = 85.0
BATIDA_S = 15.0
ROTA = "/v1/ia/revisar"


def corpo_revisao(revisao: RevisaoProjeto) -> dict[str, Any]:
    """`modulo: null` é obrigatório no contrato; `moduloId`, `sugestao` e `troca` ausentes saem do JSON (não viram null)."""
    dados = revisao.model_dump(mode="json")
    for achado in dados["achados"]:
        for campo in ("moduloId", "sugestao", "troca"):
            if achado.get(campo) is None:
                achado.pop(campo, None)
    return dados


class RotaRevisar(RotaIaSSE[PedidoRevisar, Contexto]):
    rota = ROTA
    tipo: TipoConsumo = "revisao"
    grafo_nome = "revisar_projeto"
    etapa_inicial = "analisando"
    log_sem_resultado = MappingProxyType({"ia.achados.regra": None, "ia.achados.ia": 0, "ia.achados.descartados": 0})

    def __init__(
        self, autenticar: Autenticar, creditos: ClienteCreditos, modelo: ClienteModelo, grafo: GrafoRevisarProjeto
    ) -> None:
        super().__init__(autenticar, creditos, modelo, PedidoRevisar, grafo.prompt.rotulo)
        self.grafo = grafo

    def prazo_s(self) -> float:
        return PRAZO_EXECUCAO_S

    def batida_s(self) -> float:
        return BATIDA_S

    async def antes_do_debito(
        self, request: Request, authorization: str, identidade: Identidade, pedido: PedidoRevisar
    ) -> Response | object:
        del identidade
        try:
            return await self.grafo.revisor.revisar(authorization, pedido.ambiente, pedido.modulos, pedido.settings)
        except RevisaoRecusada as e:
            if e.status == 401:
                return nao_autenticado(request)
            if e.status == 403:
                return problema(request, 403, "SEM_PERMISSAO", "Seu papel não permite usar a IA")
            if e.status == 413:
                return problema(request, 413, "CORPO_GRANDE_DEMAIS", "O corpo da requisição é maior que o limite aceito")
            titulo, detalhe = TITULOS_422.get(e.codigo, TITULOS_422["REQUISICAO_INVALIDA"])
            extras = {"violacoes": e.violacoes} if e.codigo == "MODULO_INVALIDO" else None
            return problema(request, 422, e.codigo, titulo, detalhe, extras=extras)
        except RevisaoIndisponivel:
            return problema(
                request, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível", "A revisão técnica está indisponível agora."
            )
        except Exception as e:  # noqa: BLE001 — nada de 500: sem achados de regra, nenhuma revisão (e nenhum débito)
            log.error("falha inesperada na revisão do core", extra={"erro": type(e).__name__})
            return problema(
                request, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível", "A revisão técnica está indisponível agora."
            )

    def contexto(
        self, execucao_id: uuid.UUID, authorization: str, pedido: PedidoRevisar, emitir: Emitir, preparo: object
    ) -> Contexto:
        regra = preparo if isinstance(preparo, RespostaRevisaoRegra) else None
        return Contexto(execucao_id, authorization, pedido.ambiente, pedido.modulos, pedido.settings, emitir, regra)

    async def executar(self, ctx: Contexto, pedido: PedidoRevisar) -> Final:
        del pedido
        revisao = await self.grafo.executar(ctx)
        regra = sum(a.origem == "regra" for a in revisao.achados)
        return Final(
            "revisao",
            corpo_revisao(revisao),
            {
                "ia.achados.regra": regra,
                "ia.achados.ia": len(revisao.achados) - regra,
                "ia.achados.descartados": ctx.descartados,
            },
        )
