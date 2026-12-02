"""Fontes de dados das ferramentas MCP (SPEC-006 R13, R25; ADR-0026 §5; Z42): lista FECHADA de chamadas de saída.

Toda chamada vai com o token do PRÓPRIO usuário (o projeto-svc e o producao-svc filtram pela empresa do token, sob RLS) e
só pode ser uma destas, conferida antes de cada envio (`ROTAS_PERMITIDAS`):

| Método | Caminho                        | Serviço       | Uso                                                        |
|--------|--------------------------------|---------------|------------------------------------------------------------|
| GET    | /v1/projetos                   | projeto-svc   | `listar_projetos` (`?limite=100`: ativos, mais recentes)   |
| GET    | /v1/projetos/{id}              | projeto-svc   | `obter_projeto`                                            |
| GET    | /v1/catalogo/itens             | projeto-svc   | nomes dos itens da empresa no `obter_projeto`              |
| POST   | /interno/catalogo/buscar       | projeto-svc   | `buscar_catalogo`                                          |
| POST   | /interno/engenharia/simular    | producao-svc  | `calcular_corte`, `gerar_orcamento`, `revisar_projeto`     |

Nenhuma grava: os `POST` são consultas internas (R17) que não alteram estado. Respostas são validadas contra o contrato e
reduzidas aos campos usados (o documento do projeto tem `client`, dados pessoais, que nunca são lidos aqui).

Erros viram exceções sem detalhe interno: 401 → `FonteNaoAutenticada`, 403 → `FonteSemPermissao`, 404 →
`FonteNaoEncontrada`, 422 → `FonteRecusou` (com o código do problema), o resto (rede, timeout, 5xx, resposta fora do
contrato) → `FonteIndisponivel`.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Annotated, Any, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .esquemas import AchadoRevisao

log = logging.getLogger("ia_svc.fontes_mcp")

TIMEOUT_S = 15.0
# Mesmo padrão do projeto-svc, menos os ids só de pontos ("." e ".." virariam outro caminho na URL).
ID_PROJETO = re.compile(r"(?!\.+$)[A-Za-z0-9_.-]{1,64}")
TipoItem = Literal["chapa", "fundo", "dobradica", "corredica", "puxador", "acessorio"]

Servico = Literal["projeto", "producao"]
Rota = tuple[str, str]
# Z42: (método, modelo do caminho). Qualquer outra combinação é recusada ANTES de sair (defesa em profundidade; o teste de
# propriedade confere o mesmo conjunto do lado do cliente HTTP falso).
ROTAS_PERMITIDAS: frozenset[Rota] = frozenset(
    {
        ("GET", "/v1/projetos"),
        ("GET", "/v1/projetos/{id}"),
        ("GET", "/v1/catalogo/itens"),
        ("POST", "/interno/catalogo/buscar"),
        ("POST", "/interno/engenharia/simular"),
    }
)
_SERVICO: dict[Rota, Servico] = {
    ("GET", "/v1/projetos"): "projeto",
    ("GET", "/v1/projetos/{id}"): "projeto",
    ("GET", "/v1/catalogo/itens"): "projeto",
    ("POST", "/interno/catalogo/buscar"): "projeto",
    ("POST", "/interno/engenharia/simular"): "producao",
}
LIMITE_LISTA = 100  # máximo do `GET /v1/projetos` do projeto-svc


class ErroFonte(Exception):
    """Base: falha de uma fonte. A mensagem é curta e vai só para o log."""


class FonteNaoAutenticada(ErroFonte):
    """401: a fonte recusou o token (revogado entre a nossa validação e a dela)."""


class FonteSemPermissao(ErroFonte):
    """403: o papel do usuário não permite a consulta na fonte."""


class FonteNaoEncontrada(ErroFonte):
    """404: o recurso não existe NA EMPRESA DO TOKEN (projeto de outra empresa cai aqui, pela RLS)."""


class FonteRecusou(ErroFonte):
    """422: a fonte recusou o pedido; `codigo` é o do problem+json (ex.: PROJETO_NAO_PROCESSAVEL)."""

    def __init__(self, codigo: str) -> None:
        super().__init__(codigo)
        self.codigo = codigo


class FonteIndisponivel(ErroFonte):
    """Rede, timeout, 5xx, outro status ou resposta fora do contrato."""


class RotaProibida(ErroFonte):
    """Chamada fora da lista fechada (Z42). Nunca deveria acontecer: é erro de programação."""


# ---------- respostas das fontes (só os campos usados; o resto é ignorado) ----------
class _Leitura(BaseModel):
    model_config = ConfigDict(extra="ignore")


class ProjetoResumoFonte(_Leitura):
    id: str = Field(max_length=64)
    nome: str = Field(max_length=200)
    rev: int = Field(ge=0)
    qtdModulos: int | None = Field(default=None, ge=0)  # noqa: N815 — nome do contrato
    atualizadoEm: str = Field(max_length=40)  # noqa: N815


class ListaProjetosFonte(_Leitura):
    itens: list[ProjetoResumoFonte] = Field(max_length=LIMITE_LISTA)


class AmbienteFonte(_Leitura):
    w: float
    d: float
    h: float


class ModuloFonte(_Leitura):
    """`Modulo` do documento do editor, só com o que o resumo mostra."""

    id: str = Field(max_length=64)
    type: str = Field(max_length=40)
    nome: str | None = Field(default=None, max_length=200)
    x: float = 0
    y: float | None = None
    z: float = 0
    rot: int = 0
    w: float
    h: float
    d: float
    t: int | None = None
    doors: int | None = None
    drawers: int | None = None
    shelves: int | None = None
    div: int | None = None
    mat: str | None = Field(default=None, max_length=64)
    matF: str | None = Field(default=None, max_length=64)  # noqa: N815
    matB: str | None = Field(default=None, max_length=64)  # noqa: N815
    hinge: str | None = Field(default=None, max_length=64)
    slide: str | None = Field(default=None, max_length=64)
    handle: str | None = Field(default=None, max_length=64)


class DocumentoFonte(_Leitura):
    """`DocumentoProjeto` SEM `client` (dados pessoais) nem `settings` (valores comerciais): nunca são lidos."""

    name: str = Field(max_length=200)
    room: AmbienteFonte | None = None
    modules: list[ModuloFonte] = Field(max_length=200)


class ProjetoFonte(_Leitura):
    id: str = Field(max_length=64)
    rev: int = Field(ge=0)
    atualizadoEm: str = Field(max_length=40)  # noqa: N815
    projeto: DocumentoFonte


class ItemNome(_Leitura):
    ref: str = Field(min_length=1, max_length=64)
    nome: str = Field(max_length=200)


class ItensCatalogoFonte(_Leitura):
    itens: list[ItemNome] = Field(max_length=5000)


class EspessuraPorta(_Leitura):
    tipo: Literal["espessura_porta"]
    min: float
    max: float


class ComprimentosCorredica(_Leitura):
    tipo: Literal["comprimentos_corredica"]
    valores: list[float] = Field(max_length=50)


Requisito = Annotated[EspessuraPorta | ComprimentosCorredica, Field(discriminator="tipo")]


class CompatibilidadeItem(_Leitura):
    substitutos: list[ItemNome] = Field(default_factory=list, max_length=50)
    incompativelCom: list[ItemNome] = Field(default_factory=list, max_length=100)  # noqa: N815
    exige: list[Requisito] = Field(default_factory=list, max_length=10)


class ItemBuscaFonte(_Leitura):
    ref: str = Field(min_length=1, max_length=64)
    nome: str = Field(max_length=200)
    fab: str = Field(max_length=120)
    tipo: TipoItem
    precos: dict[str, int] | None = None
    preco: int | None = None
    fita: int | None = None
    compatibilidade: CompatibilidadeItem


class BuscaCatalogoFonte(_Leitura):
    itens: list[ItemBuscaFonte] = Field(max_length=20)


class ProjetoSimulado(_Leitura):
    id: str = Field(max_length=64)
    nome: str = Field(max_length=200)
    revisao: int = Field(ge=0)


class ChapaSimulada(_Leitura):
    material: str = Field(max_length=64)
    nome: str = Field(max_length=200)
    espessura: float = Field(ge=0)
    quantidade: int = Field(ge=0)
    aproveitamento: float = Field(ge=0, le=1)


class RetalhoSimulado(_Leitura):
    material: str = Field(max_length=64)
    espessura: float = Field(ge=0)
    comprimento: float = Field(ge=0)
    largura: float = Field(ge=0)


class CorteSimulado(_Leitura):
    totalChapas: int = Field(ge=0)  # noqa: N815
    chapas: list[ChapaSimulada] = Field(max_length=200)
    pecas: int = Field(ge=0)
    metrosFita: float = Field(ge=0)  # noqa: N815
    retalhos: list[RetalhoSimulado] = Field(default_factory=list, max_length=50)
    temSobra: bool = False  # noqa: N815


class GrupoCusto(_Leitura):
    grupo: str = Field(max_length=60)
    centavos: int


class ConfigComercial(_Leitura):
    margem: float
    impostos: float
    descontoVista: float  # noqa: N815
    parcelas: int
    validade: int


class OrcamentoSimulado(_Leitura):
    totalCentavos: int  # noqa: N815
    grupos: list[GrupoCusto] = Field(max_length=20)
    config: ConfigComercial


class SimulacaoFonte(_Leitura):
    projeto: ProjetoSimulado
    corte: CorteSimulado
    orcamento: OrcamentoSimulado | None
    revisao: list[AchadoRevisao] = Field(max_length=500)


def _codigo(r: httpx.Response) -> str:
    try:
        corpo = r.json()
    except ValueError:
        return "REQUISICAO_INVALIDA"
    codigo = corpo.get("codigo") if isinstance(corpo, dict) else None
    return codigo if isinstance(codigo, str) and re.fullmatch(r"[A-Z_]{1,60}", codigo) else "REQUISICAO_INVALIDA"


class ClienteFontes:
    """Cliente HTTP das ferramentas MCP. Um único ponto de saída (`_enviar`), que confere a lista fechada."""

    def __init__(self, base_projeto: str, base_producao: str, http: httpx.AsyncClient) -> None:
        self.bases: dict[Servico, str] = {"projeto": base_projeto, "producao": base_producao}
        self.http = http

    async def _enviar(
        self,
        rota: Rota,
        authorization: str,
        *,
        id_projeto: str | None = None,
        params: dict[str, str] | None = None,
        corpo: dict[str, Any] | None = None,
    ) -> httpx.Response:
        if rota not in ROTAS_PERMITIDAS:
            raise RotaProibida(f"{rota[0]} {rota[1]}")
        metodo, modelo = rota
        caminho = modelo
        if "{id}" in modelo:
            if id_projeto is None or not ID_PROJETO.fullmatch(id_projeto):
                raise FonteNaoEncontrada("id fora do formato")
            caminho = modelo.replace("{id}", id_projeto)
        cabecalhos = {"authorization": authorization, "accept": "application/json"}
        inicio = time.perf_counter()
        try:
            r = await self.http.request(
                metodo, self.bases[_SERVICO[rota]] + caminho, headers=cabecalhos, params=params, json=corpo, timeout=TIMEOUT_S
            )
        except httpx.HTTPError as e:
            log.warning("mcp.fonte indisponível", extra={"mcp.rota": f"{metodo} {modelo}", "erro": type(e).__name__})
            raise FonteIndisponivel(type(e).__name__) from None
        log.info(
            "mcp.fonte",
            extra={"mcp.rota": f"{metodo} {modelo}", "status": r.status_code, "ms": round((time.perf_counter() - inicio) * 1000)},
        )
        if r.status_code == 401:
            raise FonteNaoAutenticada("401")
        if r.status_code == 403:
            raise FonteSemPermissao("403")
        if r.status_code == 404:
            raise FonteNaoEncontrada("404")
        if r.status_code == 422:
            raise FonteRecusou(_codigo(r))
        if r.status_code != 200:
            raise FonteIndisponivel(f"status {r.status_code}")
        return r

    @staticmethod
    def _ler[M: BaseModel](modelo: type[M], r: httpx.Response) -> M:
        try:
            return modelo.model_validate_json(r.content)
        except ValidationError:
            raise FonteIndisponivel("resposta fora do contrato") from None

    async def listar_projetos(self, authorization: str) -> ListaProjetosFonte:
        r = await self._enviar(("GET", "/v1/projetos"), authorization, params={"limite": str(LIMITE_LISTA)})
        return self._ler(ListaProjetosFonte, r)

    async def obter_projeto(self, authorization: str, projeto_id: str) -> ProjetoFonte:
        r = await self._enviar(("GET", "/v1/projetos/{id}"), authorization, id_projeto=projeto_id)
        return self._ler(ProjetoFonte, r)

    async def nomes_da_empresa(self, authorization: str) -> dict[str, str]:
        r = await self._enviar(("GET", "/v1/catalogo/itens"), authorization)
        return {i.ref: i.nome for i in self._ler(ItensCatalogoFonte, r).itens}

    async def buscar_catalogo(self, authorization: str, termo: str, tipo: TipoItem | None, limite: int) -> BuscaCatalogoFonte:
        corpo: dict[str, Any] = {"termo": termo, "limite": limite}
        if tipo is not None:
            corpo["tipo"] = tipo
        r = await self._enviar(("POST", "/interno/catalogo/buscar"), authorization, corpo=corpo)
        return self._ler(BuscaCatalogoFonte, r)

    async def simular(self, authorization: str, projeto_id: str) -> SimulacaoFonte:
        if not ID_PROJETO.fullmatch(projeto_id):
            raise FonteNaoEncontrada("id fora do formato")
        r = await self._enviar(("POST", "/interno/engenharia/simular"), authorization, corpo={"projetoId": projeto_id})
        return self._ler(SimulacaoFonte, r)
