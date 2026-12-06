"""`POST /v1/ia/sugerir-item` (contrato 1.25.0; SPEC-006 R9, R16, R26; Z43; ADR-0027): sugestão de item de catálogo, por SSE.

Mesmo esqueleto de `/v1/ia/perguntar` (`rota_ia.RotaIaSSE`), com estas diferenças:
- papéis: dono e projetista, os que gravam no catálogo (produção e leitura → 403, sem débito);
- corpo `{ ref, descricao? }`: `ref` de 2 a 40 caracteres ASCII no padrão `Ref`, normalizada para maiúsculas;
  `descricao` até 300; campo a mais → 422;
- ANTES do débito (sem custo), nesta ordem:
  1. referência já conhecida → `409 CATALOGO_REF_EXISTENTE`, sem débito e sem modelo: primeiro o catálogo base
     (`catalogo_base.NOMES_BASE`, sem rede), depois o da empresa por `GET /v1/catalogo/itens` no projeto-svc com o token
     do usuário (o `ClienteFontes` do MCP, a mesma lista fechada de leituras da Z42). 401/403 da leitura repassados;
     outra falha → 503 SERVICO_INDISPONIVEL;
  2. busca das fontes com `ref + " " + descricao` (o mesmo `Buscador` da pergunta; 401/403 repassados, fora → 503).
     Texto com menos de 3 caracteres (ex.: só `ref` = "AB") não busca nada. **Sem fonte a sugestão segue**: o modelo
     ainda identifica o item, mas nenhum preço sobrevive à Z43.
Depois: débito de 1 consulta (tipo `sugestao`; 429 ou 402 sem chamar o modelo) → `progresso{buscando, 1}` antes de qualquer
chamada ao modelo, `progresso{sugerindo, 1}` e o evento final `sugestao` (SugestaoItem) ou `erro` (`IA_SAIDA_INVALIDA`,
`IA_RECUSADA`, `IA_INDISPONIVEL`), com estorno em qualquer fim sem sugestão. `identificado: false` é resultado: o
modelo foi chamado, a consulta fica.

Nada é gravado: as únicas saídas são `GET /v1/catalogo/itens`, a busca de fontes e o débito/estorno de créditos. O
usuário confere e grava pelo editor com `PUT /v1/catalogo/itens/{ref}` (SPEC-004 R11).
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Mapping
from types import MappingProxyType
from typing import Any, Literal, Protocol

from fastapi import Request, Response

from .catalogo_base import NOMES_BASE
from .conhecimento import BuscaIndisponivel, BuscaRecusada
from .creditos import ClienteCreditos, TipoConsumo
from .esquemas import Fonte, PedidoSugerirItem
from .fontes_mcp import FonteNaoAutenticada, FonteSemPermissao
from .grafos.sugerir_item import TEXTO_BUSCA_MIN, Contexto, GrafoSugerirItem, corpo_sugestao, texto_da_busca
from .identidade import Identidade, pode_sugerir_item
from .logs import agora_ms
from .modelo import ClienteModelo
from .problemas import nao_autenticado, problema
from .rota_ia import Autenticar, Emitir, Final, RotaIaSSE

log = logging.getLogger("ia_svc.sugerir")

# Lidos a cada execução (os testes ajustam por monkeypatch neste módulo).
PRAZO_EXECUCAO_S = 85.0
BATIDA_S = 15.0
ROTA = "/v1/ia/sugerir-item"
DETALHE_BUSCA_FORA = "A base de conhecimento está indisponível agora."
DETALHE_CATALOGO_FORA = "O catálogo da empresa está indisponível agora."
SEM_PAPEL = "Seu papel não permite sugerir itens de catálogo"
Origem = Literal["base", "empresa"]
NOME_ORIGEM: dict[Origem, str] = {"base": "catálogo base", "empresa": "catálogo da empresa"}


class CatalogoDaEmpresa(Protocol):
    """O que a rota lê do catálogo da empresa: `ref → nome` de `GET /v1/catalogo/itens` (o `ClienteFontes` atende)."""

    async def nomes_da_empresa(self, authorization: str) -> dict[str, str]: ...


def origem_da_ref(ref: str, refs_da_empresa: Mapping[str, object] | None) -> Origem | None:
    """Onde a referência (já em maiúsculas) já existe: no catálogo base ou no da empresa (comparado em maiúsculas)."""
    if ref in NOMES_BASE:
        return "base"
    if refs_da_empresa is not None and ref in {r.upper() for r in refs_da_empresa}:
        return "empresa"
    return None


class RotaSugerirItem(RotaIaSSE[PedidoSugerirItem, Contexto]):
    rota = ROTA
    tipo: TipoConsumo = "sugestao"
    grafo_nome = "sugerir_item"
    etapa_inicial = "buscando"
    log_sem_resultado = MappingProxyType(
        {"ia.identificado": None, "ia.campos": 0, "ia.precos.descartados": 0, "ia.citacoes": 0, "ia.citacoes.descartadas": 0}
    )

    def __init__(
        self,
        autenticar: Autenticar,
        creditos: ClienteCreditos,
        modelo: ClienteModelo,
        grafo: GrafoSugerirItem,
        catalogo: CatalogoDaEmpresa,
    ) -> None:
        super().__init__(autenticar, creditos, modelo, PedidoSugerirItem, grafo.prompt.rotulo)
        self.grafo = grafo
        self.catalogo = catalogo

    def prazo_s(self) -> float:
        return PRAZO_EXECUCAO_S

    def batida_s(self) -> float:
        return BATIDA_S

    def permitido(self, identidade: Identidade) -> bool:
        return pode_sugerir_item(identidade)

    def log_contexto(self, ctx: Contexto) -> Mapping[str, Any]:
        return {"ia.fontes": len(ctx.fontes or [])}

    async def antes_do_debito(
        self, request: Request, authorization: str, identidade: Identidade, pedido: PedidoSugerirItem
    ) -> Response | object:
        inicio = agora_ms()
        origem = origem_da_ref(pedido.ref, None)
        if origem is None:
            try:
                origem = origem_da_ref(pedido.ref, await self.catalogo.nomes_da_empresa(authorization))
            except FonteNaoAutenticada:
                return nao_autenticado(request)
            except FonteSemPermissao:
                return problema(request, 403, "SEM_PERMISSAO", SEM_PAPEL)
            except Exception as e:  # noqa: BLE001 — sem saber se a referência existe, nada de crédito gasto (503, não 500)
                log.warning("catálogo da empresa indisponível", extra={"erro": type(e).__name__})
                return problema(request, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível", DETALHE_CATALOGO_FORA)
        if origem is not None:
            self._registrar_sem_execucao(identidade, "ref_existente", agora_ms() - inicio)
            return problema(
                request,
                409,
                "CATALOGO_REF_EXISTENTE",
                "A referência já está no catálogo",
                f"A referência {pedido.ref} já está no {NOME_ORIGEM[origem]}. Nenhuma consulta foi usada.",
            )

        texto = texto_da_busca(pedido.ref, pedido.descricao)
        if len(texto) < TEXTO_BUSCA_MIN:
            return []
        try:
            return await self.grafo.buscador.buscar(authorization, texto)
        except BuscaRecusada as e:
            if e.status == 401:
                return nao_autenticado(request)
            return problema(request, 403, "SEM_PERMISSAO", SEM_PAPEL)
        except BuscaIndisponivel:
            return problema(request, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível", DETALHE_BUSCA_FORA)
        except Exception as e:  # noqa: BLE001 — nada de 500 antes do débito
            log.error("falha inesperada na busca de fontes", extra={"erro": type(e).__name__})
            return problema(request, 503, "SERVICO_INDISPONIVEL", "Serviço indisponível", DETALHE_BUSCA_FORA)

    def contexto(
        self, execucao_id: uuid.UUID, authorization: str, pedido: PedidoSugerirItem, emitir: Emitir, preparo: object
    ) -> Contexto:
        # Lista (mesmo vazia) = resultado da busca antes do débito: o grafo não busca de novo.
        fontes = [f for f in preparo if isinstance(f, Fonte)] if isinstance(preparo, list) else None
        return Contexto(execucao_id, authorization, pedido.ref, pedido.descricao, emitir, fontes)

    async def executar(self, ctx: Contexto, pedido: PedidoSugerirItem) -> Final:
        del pedido
        sugestao = await self.grafo.executar(ctx)
        return Final(
            "sugestao",
            corpo_sugestao(sugestao),
            {
                "ia.identificado": sugestao.identificado,
                "ia.campos": len(sugestao.camposDaIa),
                "ia.precos.descartados": sugestao.precosDescartados,
                "ia.citacoes": len(sugestao.citacoes),
                "ia.citacoes.descartadas": ctx.citacoes_descartadas,
            },
        )

    def _registrar_sem_execucao(self, identidade: Identidade, resultado: str, latencia_ms: float) -> None:
        """Mesmo log por execução, sem execução: nada debitado, nenhum token, nenhum custo. Nunca a referência."""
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
                "ia.resultado": resultado,
                "ia.estornado": False,
                **self.log_sem_resultado,
                "ia.latencia_ms": round(latencia_ms),
            },
        )
