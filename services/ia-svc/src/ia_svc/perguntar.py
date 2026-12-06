"""`POST /v1/ia/perguntar` (contrato 1.23.0; SPEC-006 R7, R9, R10, R16, R20; Z40; ADR-0024): pergunta com fontes, por SSE.

Mesmo esqueleto de `/v1/ia/gerar` e `/v1/ia/revisar` (`rota_ia.RotaIaSSE`), com duas diferenças:
- papéis: dono, projetista E produção (leitura → 403);
- a busca das fontes no projeto-svc vem ANTES do débito (sem custo):
  401/403 repassados; projeto-svc fora → 503 SERVICO_INDISPONIVEL; em todos, sem débito e sem chamar o modelo.
  **Nenhuma fonte** → 200 com um fluxo SSE curto: `progresso{buscando, 1}` e `resposta` com `execucaoId: null`,
  "Não encontrei isso nas fontes.", `encontrou: false` e `citacoes: []`, sem débito e sem modelo (Z40).
Com fontes: débito de 1 consulta (tipo `pergunta`; 429 ou 402 sem chamar o modelo) → `progresso{buscando, 1}` antes de
qualquer chamada ao modelo, `progresso{respondendo, 1}` e o evento final `resposta` (RespostaIa) ou `erro`
(`IA_SAIDA_INVALIDA`, `IA_RECUSADA`, `IA_INDISPONIVEL`), com estorno em qualquer fim sem resposta. Resposta "não
encontrei" DEPOIS do modelo (fontes insuficientes ou nenhuma citação válida) é resultado: a consulta fica.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import AsyncIterator, Mapping
from types import MappingProxyType
from typing import Any

from fastapi import Request, Response

from .conhecimento import BuscaIndisponivel, BuscaRecusada
from .creditos import ClienteCreditos, TipoConsumo
from .esquemas import Fonte, PedidoPerguntar
from .grafos.perguntar import Contexto, GrafoPerguntar, corpo_resposta, resposta_sem_fontes
from .identidade import Identidade, pode_perguntar
from .logs import agora_ms
from .modelo import ClienteModelo
from .problemas import nao_autenticado, problema
from .rota_ia import Autenticar, Emitir, Final, RespostaSSE, RotaIaSSE, evento_sse

log = logging.getLogger("ia_svc.perguntar")

# Lidos a cada execução (os testes ajustam por monkeypatch neste módulo).
PRAZO_EXECUCAO_S = 85.0
BATIDA_S = 15.0
ROTA = "/v1/ia/perguntar"
DETALHE_BUSCA_FORA = "A base de conhecimento está indisponível agora."


class RotaPerguntar(RotaIaSSE[PedidoPerguntar, Contexto]):
    rota = ROTA
    tipo: TipoConsumo = "pergunta"
    grafo_nome = "perguntar"
    etapa_inicial = "buscando"
    log_sem_resultado = MappingProxyType({"ia.encontrou": None, "ia.citacoes": 0, "ia.citacoes.descartadas": 0})

    def __init__(self, autenticar: Autenticar, creditos: ClienteCreditos, modelo: ClienteModelo, grafo: GrafoPerguntar) -> None:
        super().__init__(autenticar, creditos, modelo, PedidoPerguntar, grafo.prompt.rotulo)
        self.grafo = grafo

    def prazo_s(self) -> float:
        return PRAZO_EXECUCAO_S

    def batida_s(self) -> float:
        return BATIDA_S

    def permitido(self, identidade: Identidade) -> bool:
        return pode_perguntar(identidade)

    def log_contexto(self, ctx: Contexto) -> Mapping[str, Any]:
        return {"ia.fontes": len(ctx.fontes or [])}

    async def antes_do_debito(
        self, request: Request, authorization: str, identidade: Identidade, pedido: PedidoPerguntar
    ) -> Response | object:
        inicio = agora_ms()
        try:
            fontes = await self.grafo.buscador.buscar(authorization, pedido.pergunta)
        except BuscaRecusada as e:
            if e.status == 401:
                return nao_autenticado(request)
            return problema(request, 403, "SEM_PERMISSAO", "Seu papel não permite usar a IA")
        except BuscaIndisponivel:
            return problema(request, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível", DETALHE_BUSCA_FORA)
        except Exception as e:  # noqa: BLE001 — nada de 500: sem fontes conhecidas, nenhuma resposta (e nenhum débito)
            log.error("falha inesperada na busca de fontes", extra={"erro": type(e).__name__})
            return problema(request, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível", DETALHE_BUSCA_FORA)
        if not fontes:
            self._registrar_sem_fontes(identidade, agora_ms() - inicio)
            return RespostaSSE(_fluxo_sem_fontes(), headers={"cache-control": "no-cache", "x-accel-buffering": "no"})
        return fontes

    def contexto(
        self, execucao_id: uuid.UUID, authorization: str, pedido: PedidoPerguntar, emitir: Emitir, preparo: object
    ) -> Contexto:
        fontes = [f for f in preparo if isinstance(f, Fonte)] if isinstance(preparo, list) else None
        return Contexto(execucao_id, authorization, pedido.pergunta, emitir, fontes)

    async def executar(self, ctx: Contexto, pedido: PedidoPerguntar) -> Final:
        del pedido
        resposta = await self.grafo.executar(ctx)
        return Final(
            "resposta",
            corpo_resposta(resposta),
            {
                "ia.encontrou": resposta.encontrou,
                "ia.citacoes": len(resposta.citacoes),
                "ia.citacoes.descartadas": ctx.descartadas,
            },
        )

    def _registrar_sem_fontes(self, identidade: Identidade, latencia_ms: float) -> None:
        """Mesmo log por execução, sem execução: nada debitado, nenhum token, nenhum custo."""
        log.info(
            "ia.execucao",
            extra={
                "execucaoId": None,
                "tenant": identidade.tenant,
                "ia.grafo": self.grafo_nome,
                "gen_ai.request.model": None,
                "ia.prompt.versao": self.prompt_rotulo,
                "gen_ai.usage.input_tokens": 0,
                "gen_ai.usage.output_tokens": 0,
                "ia.custo.centavos": "0",
                "ia.tentativas": 0,
                "ia.resultado": "sem_fontes",
                "ia.estornado": False,
                "ia.fontes": 0,
                "ia.encontrou": False,
                "ia.citacoes": 0,
                "ia.citacoes.descartadas": 0,
                "ia.latencia_ms": round(latencia_ms),
            },
        )


async def _fluxo_sem_fontes() -> AsyncIterator[bytes]:
    yield evento_sse("progresso", {"etapa": "buscando", "tentativa": 1})
    yield evento_sse("resposta", corpo_resposta(resposta_sem_fontes()))
