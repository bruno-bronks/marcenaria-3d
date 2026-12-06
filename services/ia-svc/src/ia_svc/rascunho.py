"""`POST /v1/ia/rascunho-fotos` (contrato 1.26.0; SPEC-006 R2–R4, R6, R9, R11, R16, R27; Z44; ADR-0028): rascunho de
ambiente e módulos a partir de fotos, por SSE.

Mesmo esqueleto de `/v1/ia/gerar` (`rota_ia.RotaIaSSE`), com estas diferenças:
- papéis: dono e projetista (produção e leitura → 403, sem débito);
- corpo até 4,5 MB (`LIMITE_CORPO_RASCUNHO`; o BFF limita antes): `Content-Length` declarado acima disso → 413 sem ler o
  corpo; sem ele, a leitura para no limite. Corpo `{ imagens (1..6), referencia?, descricao? }`: cada imagem com
  `tipo` jpeg/png/webp, `dados` em base64 estrito até 700 000 caracteres, conferido pelos *magic bytes* depois de
  decodificar e coerente com o `tipo`, e `legenda` até 120; campo a mais → 422. Os erros 422 dizem só o campo e uma
  mensagem fixa, nunca o valor recebido;
- débito de 1 consulta (tipo `rascunho`; 429 ou 402 sem chamar o modelo) → `progresso{analisando, 1}` antes de qualquer chamada
  ao modelo, `progresso{gerando, n}` a cada chamada, `progresso{validando, n}` e o evento final `rascunho`
  (RascunhoFotos, sempre com `ambiente.medidasEstimadas = true`) ou `erro`, com estorno em qualquer fim sem rascunho.

Privacidade (R27.2): o log por execução leva só `ia.imagens` (quantas), `ia.imagens.bytes` (soma decodificada) e
`ia.referencia` (se houve), além dos campos comuns. Nunca o base64, as legendas, a descrição ou nomes de arquivo.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from types import MappingProxyType
from typing import Any

from .creditos import ClienteCreditos, TipoConsumo
from .esquemas import PedidoRascunhoFotos
from .grafos.rascunho_fotos import Contexto, GrafoRascunhoFotos, corpo_rascunho
from .identidade import Identidade, pode_rascunhar
from .modelo import ClienteModelo
from .rota_ia import Autenticar, Emitir, Final, RotaIaSSE

# Lidos a cada execução (os testes ajustam por monkeypatch neste módulo).
PRAZO_EXECUCAO_S = 85.0
BATIDA_S = 15.0
ROTA = "/v1/ia/rascunho-fotos"
# 4,5 MB (MiB, como o `client_max_body_size 5m` do nginx): 6 imagens de 700 000 caracteres cabem com folga.
LIMITE_CORPO_RASCUNHO = 4_718_592


class RotaRascunhoFotos(RotaIaSSE[PedidoRascunhoFotos, Contexto]):
    rota = ROTA
    tipo: TipoConsumo = "rascunho"
    grafo_nome = "rascunho_fotos"
    etapa_inicial = "analisando"
    limite_corpo = LIMITE_CORPO_RASCUNHO
    log_sem_resultado = MappingProxyType(
        {"ia.modulos": 0, "ia.aberturas": 0, "ia.pontos": 0, "ia.descartados": 0, "ia.confianca": None}
    )

    def __init__(
        self, autenticar: Autenticar, creditos: ClienteCreditos, modelo: ClienteModelo, grafo: GrafoRascunhoFotos
    ) -> None:
        super().__init__(autenticar, creditos, modelo, PedidoRascunhoFotos, grafo.prompt.rotulo)
        self.grafo = grafo

    def prazo_s(self) -> float:
        return PRAZO_EXECUCAO_S

    def batida_s(self) -> float:
        return BATIDA_S

    def permitido(self, identidade: Identidade) -> bool:
        return pode_rascunhar(identidade)

    def log_contexto(self, ctx: Contexto) -> Mapping[str, Any]:
        return {"ia.imagens": ctx.imagens, "ia.imagens.bytes": ctx.bytes_imagens, "ia.referencia": ctx.com_referencia}

    def contexto(
        self, execucao_id: uuid.UUID, authorization: str, pedido: PedidoRascunhoFotos, emitir: Emitir, preparo: object
    ) -> Contexto:
        del preparo
        return Contexto(execucao_id, authorization, pedido, emitir)

    async def executar(self, ctx: Contexto, pedido: PedidoRascunhoFotos) -> Final:
        del pedido
        rascunho = await self.grafo.executar(ctx)
        return Final(
            "rascunho",
            corpo_rascunho(rascunho),
            {
                "ia.modulos": len(rascunho.modulos),
                "ia.aberturas": len(rascunho.aberturas),
                "ia.pontos": len(rascunho.pontos),
                "ia.descartados": ctx.descartados + ctx.cortados,
                "ia.confianca": rascunho.confianca,
            },
        )
