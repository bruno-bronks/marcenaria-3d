"""Esquemas Pydantic do contrato (`/v1/ia/gerar`, `/v1/ia/revisar`, `/v1/ia/perguntar`, `/v1/ia/sugerir-item`,
`/v1/ia/rascunho-fotos`; `ModuloProposto`, `PropostaLayout`, `Ambiente`, `RascunhoFotos`).

Três famílias, com papéis diferentes:
- `PedidoGerar` (entrada do usuário, validada antes de debitar o crédito);
- `SaidaGerarLayout` (o que o MODELO devolve, pela saída estruturada: só os campos que a IA decide — sem execucaoId,
  validacao nem modelo, que são do servidor). Tudo estrito: tipo fora da lista, campo a mais ou medida fora da faixa
  vira `SaidaInvalida` e volta ao modelo no ciclo de reparo (T-SPEC-006-02: "geladeira" nunca chega ao cliente);
- `PropostaLayout` (evento final do SSE), montada pelo grafo com o resultado do core.
"""

from __future__ import annotations

import base64
import binascii
import re
import uuid
from typing import Annotated, Any, Literal, Self, get_args

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic_core import PydanticCustomError

TipoModulo = Literal["balcao", "aereo", "gaveteiro", "torre", "estante", "nicho", "painel", "tampo"]
TIPOS_MODULO: tuple[str, ...] = get_args(TipoModulo)
Rotacao = Literal[0, 90, 180, 270]

# Altura padrão do chão por tipo (TIPOS_MODULO.y em packages/core/src/modulo/tipos-modulo.ts), para módulos atuais sem `y`.
Y_PADRAO: dict[str, int] = {
    "balcao": 100,
    "aereo": 1500,
    "gaveteiro": 100,
    "torre": 0,
    "estante": 0,
    "nicho": 1400,
    "painel": 900,
    "tampo": 820,
}

MODULOS_MAX = 40
Mm = Annotated[int, Field(ge=0, le=20000)]


class Ambiente(BaseModel):
    """Schema `Ambiente` (mm). Campos desconhecidos são ignorados, como no contrato (sem additionalProperties: false)."""

    model_config = ConfigDict(extra="ignore", strict=True)
    w: int = Field(ge=800, le=20000)
    d: int = Field(ge=800, le=20000)
    h: int = Field(ge=2000, le=6000)
    wallR: bool = False  # noqa: N815 — nome do contrato
    # 40 = limite do producao-svc em /interno/engenharia/validar; acima disso a validação recusaria o corpo.
    floor: str = Field(default="madeira", min_length=1, max_length=40)


class ModuloProposto(BaseModel):
    """Schema `ModuloProposto` (módulos atuais do projeto, enviados como contexto). Só leitura."""

    model_config = ConfigDict(extra="forbid", strict=True)
    type: TipoModulo
    nome: str = Field(max_length=80)
    x: Mm
    y: Mm | None = None
    z: Mm
    rot: Rotacao
    w: int = Field(ge=150, le=3000)
    h: int = Field(ge=18, le=2750)
    d: int = Field(ge=18, le=1200)
    doors: int | None = Field(default=None, ge=0, le=6)
    drawers: int | None = Field(default=None, ge=0, le=8)
    drawerPos: Literal["topo", "base"] | None = None  # noqa: N815
    shelves: int | None = Field(default=None, ge=0, le=12)
    div: int | None = Field(default=None, ge=0, le=6)


class PedidoGerar(BaseModel):
    """Corpo de `POST /v1/ia/gerar` (additionalProperties: false)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    descricao: str = Field(min_length=10, max_length=8000)
    ambiente: Ambiente
    modulosAtuais: list[ModuloProposto] = Field(default_factory=list, max_length=MODULOS_MAX)  # noqa: N815


# ---------- saída do modelo (saída estruturada) ----------
class ModuloIa(BaseModel):
    """Um módulo como o modelo propõe: TODOS os campos de `ModuloProposto`, obrigatórios (schema estrito)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    type: TipoModulo = Field(description="Tipo do módulo; só os valores da lista.")
    nome: str = Field(min_length=1, max_length=80, description="Nome curto em português (ex.: Balcão da pia).")
    x: int = Field(ge=0, le=20000, description="mm ao longo da parede do fundo, a partir do canto esquerdo.")
    y: int = Field(ge=0, le=20000, description="mm do chão até a base do módulo.")
    z: int = Field(ge=0, le=20000, description="mm a partir da parede do fundo (profundidade).")
    rot: Rotacao = Field(description="Rotação em graus em torno do centro do módulo.")
    w: int = Field(ge=150, le=3000, description="Largura em mm.")
    h: int = Field(ge=18, le=2750, description="Altura em mm.")
    d: int = Field(ge=18, le=1200, description="Profundidade em mm.")
    doors: int = Field(ge=0, le=6)
    drawers: int = Field(ge=0, le=8)
    drawerPos: Literal["topo", "base"]  # noqa: N815
    shelves: int = Field(ge=0, le=12)
    div: int = Field(ge=0, le=6)


class SaidaGerarLayout(BaseModel):
    """O que o modelo devolve. `foraDoDominio = true` (e nenhum módulo) quando o pedido não é sobre móveis planejados."""

    model_config = ConfigDict(extra="forbid", strict=True)
    foraDoDominio: bool = Field(description="true só se o pedido não for sobre móveis planejados.")  # noqa: N815
    modulos: list[ModuloIa] = Field(max_length=MODULOS_MAX)
    observacoes: str = Field(max_length=2000, description="Explicação curta da proposta para o marceneiro (pt-BR).")
    avisos: list[Annotated[str, Field(max_length=300)]] = Field(max_length=20)

    @model_validator(mode="after")
    def _modulos_conforme_dominio(self) -> Self:
        if self.foraDoDominio and self.modulos:
            raise ValueError("com foraDoDominio = true, a lista de módulos deve ficar vazia")
        if not self.foraDoDominio and not self.modulos:
            raise ValueError("a proposta precisa de pelo menos 1 módulo (ou foraDoDominio = true)")
        return self


# ---------- resposta do core (/interno/engenharia/validar) ----------
class Violacao(BaseModel):
    model_config = ConfigDict(extra="ignore")
    modulo: int | None
    moduloId: str | None = None  # noqa: N815
    codigo: str
    mensagem: str
    campo: str | None = None


class Resumo(BaseModel):
    model_config = ConfigDict(extra="ignore")
    modulos: int
    pecas: int
    chapas: int
    temSobra: bool  # noqa: N815
    totalCentavos: int  # noqa: N815


class RespostaValidacao(BaseModel):
    model_config = ConfigDict(extra="ignore")
    valido: bool
    violacoes: list[Violacao]
    avisosEstruturais: list[dict[str, Any]]  # noqa: N815
    resumo: Resumo


# ---------- evento final ----------
class ViolacaoProposta(BaseModel):
    modulo: int | None
    codigo: str
    mensagem: str


class ResumoProposta(BaseModel):
    modulos: int
    pecas: int
    chapas: int
    totalCentavos: int  # noqa: N815


class ValidacaoProposta(BaseModel):
    valido: bool
    violacoes: list[ViolacaoProposta]
    resumo: ResumoProposta


class PropostaLayout(BaseModel):
    execucaoId: str  # noqa: N815
    ambiente: Ambiente
    modulos: list[ModuloIa] = Field(min_length=1, max_length=MODULOS_MAX)
    observacoes: str = Field(max_length=2000)
    avisos: list[Annotated[str, Field(max_length=300)]] = Field(max_length=20)
    validacao: ValidacaoProposta
    modelo: str


# =====================================================================================================================
# Revisão do projeto (contrato 1.24.0: `/v1/ia/revisar`, `AchadoRevisao`, `TrocaSugerida`, `RevisaoProjeto`; SPEC-006
# R18–R19, R22–R24, Z39)
# =====================================================================================================================
Ref = Annotated[str, Field(pattern=r"^[A-Z0-9][A-Z0-9._-]{1,63}$")]
Severidade = Literal["alta", "media", "baixa"]
Categoria = Literal["geometria", "ergonomia", "estrutura", "ferragens", "aproveitamento", "custo", "outros"]
# A IA não fala de geometria (sobreposição e limites do ambiente são da regra, R18).
CategoriaIa = Literal["ergonomia", "ferragens", "estrutura", "aproveitamento", "custo", "outros"]
ACHADOS_MAX = 80
ACHADOS_IA_MAX = 30


class OverridePeca(BaseModel):
    """`ov[chave]` do schema `Modulo`: repassado ao producao-svc como veio (o core valida furos e rasgos)."""

    model_config = ConfigDict(extra="ignore")
    mat: Ref | None = None
    edges: list[Literal[0, 1]] | None = Field(default=None, min_length=4, max_length=4)
    ops: list[dict[str, Any]] | None = Field(default=None, max_length=200)


class ModuloProjeto(BaseModel):
    """Schema `Modulo` (o módulo do editor). Campos fora do contrato são descartados antes de seguir para o core."""

    model_config = ConfigDict(extra="ignore", strict=True)
    id: str = Field(pattern=r"^[A-Za-z0-9_.-]{1,64}$")
    type: TipoModulo
    nome: str = Field(max_length=80)
    # Única folga em relação ao `Modulo` do contrato (a mesma da rota interna, R19): x e z podem ser negativos (o
    # canto de um módulo girado 90°/270° fica fora do piso quando a pegada encosta na parede) e a posição pode ser
    # fracionária (arrasto no editor). A posição é o que a revisão avalia (REV_FORA_DO_AMBIENTE).
    x: int | float = Field(ge=-20000, le=20000, allow_inf_nan=False)
    y: int | float = Field(ge=0, le=20000, allow_inf_nan=False)
    z: int | float = Field(ge=-20000, le=20000, allow_inf_nan=False)
    rot: Rotacao
    w: int = Field(ge=150, le=3000)
    h: int = Field(ge=18, le=2750)
    d: int = Field(ge=18, le=1200)
    t: Literal[15, 18, 25]
    doors: int | None = Field(default=None, ge=0, le=6)
    drawers: int | None = Field(default=None, ge=0, le=8)
    drawerPos: Literal["topo", "base"] | None = None  # noqa: N815
    uso: Literal["livros", "louca", "roupas", "decoracao"] | None = None
    s32: bool | None = None
    minifix: bool | None = None
    shelves: int | None = Field(default=None, ge=0, le=12)
    div: int | None = Field(default=None, ge=0, le=6)
    feet: bool | None = None
    panel: bool | None = None
    top: bool | None = None
    mat: Ref | None = None
    matF: Ref | None = None  # noqa: N815
    matB: Ref | None = None  # noqa: N815
    hinge: Ref | None = None
    slide: Ref | None = None
    handle: Ref | None = None
    ov: dict[Annotated[str, Field(max_length=80)], OverridePeca] | None = Field(default=None, max_length=200)


class PedidoRevisar(BaseModel):
    """Corpo de `POST /v1/ia/revisar` (additionalProperties: false)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    ambiente: Ambiente
    modulos: list[ModuloProjeto] = Field(min_length=1, max_length=MODULOS_MAX)
    settings: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _ids_unicos(self) -> Self:
        if len({m.id for m in self.modulos}) != len(self.modulos):
            raise ValueError("os ids dos módulos precisam ser únicos")
        return self


# Referência de item do catálogo efetivo, como o core a devolve na troca e no mapa (F5.4). Mais folgada que `Ref`: a
# importação de planilha aceita espaço e barra na referência, e um substituto da empresa não pode derrubar a revisão.
RefItem = Annotated[str, Field(min_length=1, max_length=64)]
CampoTroca = Literal["mat", "matF", "matB", "hinge", "slide", "handle"]
SUBSTITUTOS_MAX = 5


class SubstitutoTroca(BaseModel):
    model_config = ConfigDict(extra="ignore")
    ref: RefItem
    nome: str = Field(max_length=200)
    motivo: Literal["cadastrado", "mesmo-tipo"]


class TrocaSugerida(BaseModel):
    """Schema `TrocaSugerida` (contrato 1.24.0; SPEC-006 R22, R23). Só nos achados de regra: a IA nunca cria nem altera."""

    model_config = ConfigDict(extra="ignore")
    campo: CampoTroca
    atual: RefItem
    substitutos: list[SubstitutoTroca] = Field(min_length=1, max_length=SUBSTITUTOS_MAX)


class AchadoRevisao(BaseModel):
    """Schema `AchadoRevisao`. `modulo` = índice em `modulos`; null = projeto inteiro.

    Lido da rota interna com `extra="ignore"` (campo novo do core não derruba a revisão); serializado só com os campos
    do contrato (additionalProperties: false). `troca` só existe em achado de regra (Z39)."""

    model_config = ConfigDict(extra="ignore")
    id: str = Field(min_length=1, max_length=120)
    origem: Literal["regra", "ia"]
    severidade: Severidade
    categoria: Categoria
    modulo: int | None = Field(ge=0)
    moduloId: str | None = None  # noqa: N815
    codigo: str = Field(min_length=1, max_length=60)
    mensagem: str = Field(max_length=500)
    sugestao: str | None = Field(default=None, max_length=500)
    troca: TrocaSugerida | None = None


class AproveitamentoGrupo(BaseModel):
    model_config = ConfigDict(extra="ignore")
    material: str = Field(max_length=64)
    espessura: float = Field(ge=0)
    chapas: int = Field(ge=0)
    ocupacao: float = Field(ge=0, le=1)


class ResumoRevisao(BaseModel):
    """`resumo` da rota interna `/interno/engenharia/revisar` (corte com o catálogo da empresa)."""

    model_config = ConfigDict(extra="ignore")
    modulos: int = Field(ge=0)
    pecas: int = Field(ge=0)
    chapas: int = Field(ge=0)
    temSobra: bool  # noqa: N815
    totalCentavos: int  # noqa: N815
    aproveitamento: list[AproveitamentoGrupo] = Field(default_factory=list, max_length=100)


# Mapa de compatibilidade das referências usadas no projeto (SPEC-006 R24; limites do producao-svc, LIMITES_MAPA_REVISAO).
MAPA_REFS_MAX = 100
MAPA_SUBSTITUTOS_MAX = 20
MAPA_INCOMPATIVEIS_MAX = 50
NOTA_MAX = 300


class SubstitutoMapa(BaseModel):
    model_config = ConfigDict(extra="ignore")
    ref: RefItem
    nome: str = Field(max_length=200)
    motivo: Literal["cadastrado"] = "cadastrado"
    nota: str | None = Field(default=None, max_length=NOTA_MAX)


class IncompativelMapa(BaseModel):
    model_config = ConfigDict(extra="ignore")
    ref: RefItem
    nome: str = Field(max_length=200)
    nota: str | None = Field(default=None, max_length=NOTA_MAX)


class RequisitoMapa(BaseModel):
    """`RequisitoFerragem` do contrato (mm) + a nota da aresta. Os valores vêm do core já validados (Z41a)."""

    model_config = ConfigDict(extra="ignore")
    tipo: Literal["espessura_porta", "comprimentos_corredica"]
    min: int | None = Field(default=None, ge=3, le=60)
    max: int | None = Field(default=None, ge=3, le=60)
    valores: list[Annotated[int, Field(ge=100, le=1200)]] | None = Field(default=None, min_length=1, max_length=20)
    nota: str | None = Field(default=None, max_length=NOTA_MAX)

    @model_validator(mode="after")
    def _coerente(self) -> Self:
        if self.tipo == "espessura_porta" and (self.min is None or self.max is None or self.min > self.max):
            raise ValueError("espessura_porta precisa de min ≤ max")
        if self.tipo == "comprimentos_corredica" and not self.valores:
            raise ValueError("comprimentos_corredica precisa de valores")
        return self


class MapaDaRef(BaseModel):
    """Uma referência usada no projeto e as arestas válidas dela (vizinhança de 1 salto). `nota` é texto da empresa."""

    model_config = ConfigDict(extra="ignore")
    ref: RefItem
    nome: str = Field(max_length=200)
    substitutos: list[SubstitutoMapa] = Field(default_factory=list, max_length=MAPA_SUBSTITUTOS_MAX)
    incompativelCom: list[IncompativelMapa] = Field(default_factory=list, max_length=MAPA_INCOMPATIVEIS_MAX)  # noqa: N815
    exige: list[RequisitoMapa] = Field(default_factory=list, max_length=2)


class RespostaRevisaoRegra(BaseModel):
    """Resposta 200 de `POST {UPSTREAM_PRODUCAO}/interno/engenharia/revisar`: achados de regra (R18, R22) + resumo do
    corte + o mapa de compatibilidade das referências usadas (R24; ausente num producao-svc anterior à F5.4 = vazio)."""

    model_config = ConfigDict(extra="ignore")
    achados: list[AchadoRevisao]
    resumo: ResumoRevisao
    compatibilidade: list[MapaDaRef] = Field(default_factory=list, max_length=MAPA_REFS_MAX)


# ---------- saída do modelo (saída estruturada) ----------
class AchadoIa(BaseModel):
    """Um achado como o modelo devolve (schema estrito; `id`, `origem` e `moduloId` são do servidor)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    severidade: Severidade = Field(
        description="alta = risco de falha, quebra ou retrabalho; media = conforto/uso; baixa = melhoria."
    )
    categoria: CategoriaIa
    modulo: int | None = Field(description="Índice do módulo em <projeto> (começa em 0); null = projeto inteiro.")
    codigo: str = Field(
        min_length=3, max_length=60, description="Código curto em maiúsculas, começando por IA_ (ex.: IA_CORREDICA_LONGA)."
    )
    mensagem: str = Field(min_length=1, max_length=500, description="O problema, em uma ou duas frases (pt-BR).")
    sugestao: str = Field(max_length=500, description="Como resolver, em uma frase (pt-BR); vazio se não houver.")


class SaidaRevisarProjeto(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    achados: list[AchadoIa] = Field(max_length=ACHADOS_IA_MAX)
    resumo: str = Field(min_length=1, max_length=1500, description="Avaliação geral curta do projeto para o marceneiro (pt-BR).")


# ---------- evento final ----------
class RevisaoProjeto(BaseModel):
    """Schema `RevisaoProjeto`. Os achados de regra nunca são cortados (Z39); a IA ocupa as vagas até 80."""

    execucaoId: str  # noqa: N815
    achados: list[AchadoRevisao]
    resumo: str = Field(max_length=1500)
    modelo: str


# =====================================================================================================================
# Perguntar com fontes (contrato 1.23.0: `/v1/ia/perguntar`, `RespostaIa`, `FonteCitada`; SPEC-006 R7, R9, R20; Z40)
# =====================================================================================================================
TipoFonte = Literal["ficha-tecnica", "boas-praticas", "catalogo"]
PERGUNTA_MIN = 3
PERGUNTA_MAX = 1000
# Rota interna: até 12 trechos (fichas da empresa + boas práticas globais) e 5 itens do catálogo efetivo (ADR-0024 §2).
FONTES_MAX = 17
CITACOES_MAX = 12  # `RespostaIa.citacoes.maxItems`
TEXTO_RESPOSTA_MAX = 4000
TITULO_FONTE_MAX = 200
TRECHO_MAX = 600


class PedidoPerguntar(BaseModel):
    """Corpo de `POST /v1/ia/perguntar` (additionalProperties: false). Só espaços não contam como pergunta."""

    model_config = ConfigDict(extra="forbid", strict=True)
    pergunta: str = Field(min_length=PERGUNTA_MIN, max_length=PERGUNTA_MAX)

    @model_validator(mode="after")
    def _nao_vazia(self) -> Self:
        if len(self.pergunta.strip()) < PERGUNTA_MIN:
            raise ValueError("a pergunta precisa de pelo menos 3 caracteres além dos espaços")
        return self


class Fonte(BaseModel):
    """Uma fonte da rota interna `POST {UPSTREAM_PROJETO}/interno/conhecimento/buscar` (ADR-0024 §5).

    Lida com `extra="ignore"` (campo novo do projeto-svc não derruba a pergunta). Os limites aqui são só de sanidade:
    título e texto são cortados (e limpos) ao montar a resposta, nunca recusados por tamanho."""

    model_config = ConfigDict(extra="ignore")
    id: str = Field(min_length=1, max_length=200)
    tipo: TipoFonte
    titulo: str = Field(max_length=2000)
    documentoId: uuid.UUID | None = None  # noqa: N815 — nome do contrato
    pagina: int | None = Field(default=None, ge=1)
    ref: str | None = Field(default=None, max_length=200)
    texto: str = Field(max_length=20000)


class RespostaBusca(BaseModel):
    model_config = ConfigDict(extra="ignore")
    fontes: list[Fonte] = Field(max_length=FONTES_MAX)


# ---------- saída do modelo (saída estruturada) ----------
class CitacaoIa(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    # Sem faixa no schema: número fora de 1..n é descartado pelo serviço (Z40), sem gastar uma chamada de reparo.
    n: int = Field(description="Número da fonte citada, o mesmo do atributo n de <fonte> e do marcador [n] no texto.")


class SaidaPerguntar(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    suficiente: bool = Field(description="true só se as fontes entregues respondem à pergunta.")
    texto: str = Field(
        max_length=TEXTO_RESPOSTA_MAX,
        description="Resposta curta em pt-BR, só com o que está nas fontes, com marcadores [n]; vazio se suficiente=false.",
    )
    citacoes: list[CitacaoIa] = Field(max_length=30, description="As fontes usadas na resposta.")


# ---------- evento final ----------
class FonteCitada(BaseModel):
    """Schema `FonteCitada` (additionalProperties: false; campos ausentes saem do JSON)."""

    n: int = Field(ge=1)
    tipo: TipoFonte
    titulo: str = Field(max_length=TITULO_FONTE_MAX)
    documentoId: str | None = None  # noqa: N815
    pagina: int | None = Field(default=None, ge=1)
    ref: str | None = None
    trecho: str = Field(max_length=TRECHO_MAX)


class RespostaIa(BaseModel):
    """Schema `RespostaIa`. `execucaoId` null ⇔ nenhuma fonte encontrada (sem modelo e sem débito)."""

    execucaoId: str | None  # noqa: N815
    texto: str = Field(max_length=TEXTO_RESPOSTA_MAX)
    encontrou: bool
    citacoes: list[FonteCitada] = Field(max_length=CITACOES_MAX)
    modelo: str | None = None


# =====================================================================================================================
# Sugestão de item de catálogo (contrato 1.25.0: `/v1/ia/sugerir-item`, `SugestaoItem`, `ItemSugerido`; SPEC-006 R26;
# Z43; ADR-0027)
# =====================================================================================================================
TipoItem = Literal["chapa", "fundo", "dobradica", "corredica", "puxador", "acessorio"]
TIPOS_ITEM: tuple[str, ...] = get_args(TipoItem)
Confianca = Literal["alta", "media", "baixa"]
CampoIa = Literal["fab", "nome", "tipo", "cor", "tex", "espessuras", "precos", "preco", "fita"]
REF_MAX = 40  # o catálogo da empresa (core `REF_VALIDA`) aceita até 40: o `PUT` recusaria mais que isso
DESCRICAO_SUGESTAO_MAX = 300
FAB_MAX = 60  # `normalizarItem` do core corta o fabricante em 60
NOME_ITEM_MAX = 120
JUSTIFICATIVA_MAX = 400
ESPESSURAS_MAX = 8  # `ItemSugerido.espessuras.maxItems`
# Padrão `Ref` do contrato, conferido no texto ORIGINAL, só com ASCII: "ı".upper() == "I" e "ſ".upper() == "S"; sem isso,
# uma referência com letras de fora do ASCII viraria, depois das maiúsculas, outra referência válida.
_REF_PEDIDO = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{1,39}")


class PedidoSugerirItem(BaseModel):
    """Corpo de `POST /v1/ia/sugerir-item` (additionalProperties: false). `ref` sai em maiúsculas; `descricao` opcional."""

    model_config = ConfigDict(extra="forbid", strict=True)
    ref: str = Field(min_length=2, max_length=REF_MAX)
    descricao: str = Field(default="", max_length=DESCRICAO_SUGESTAO_MAX)

    @field_validator("ref")
    @classmethod
    def _ref_maiuscula(cls, valor: str) -> str:
        if not _REF_PEDIDO.fullmatch(valor):
            raise ValueError("referência fora do padrão: letras, números, ponto, sublinhado e hífen")
        return valor.upper()


# ---------- saída do modelo (saída estruturada) ----------
class PrecoEspessuraIa(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    espessura: int = Field(description="Espessura em mm a que este preço se refere.")
    centavos: int = Field(description="Preço em centavos de real, como está na fonte (R$ 89,90 → 8990).")
    fonte: int = Field(description="Número n da fonte em que este preço aparece escrito.")


class PrecoIa(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    centavos: int = Field(description="Preço em centavos de real, como está na fonte (R$ 89,90 → 8990).")
    fonte: int = Field(description="Número n da fonte em que este preço aparece escrito.")


class SaidaSugerirItem(BaseModel):
    """Sugestão de cadastro para a referência pedida. Preço só com o número da fonte em que ele está escrito; na dúvida,
    sem preço."""

    # A docstring acima vai ao modelo (descrição do schema). Notas do serviço: tipos e faixas NÃO são impostos aqui —
    # valor fora vira o padrão ou é descartado pela Z43 (`impor_z43`), sem gastar uma chamada de reparo. Campo a mais
    # (ex.: uma `ref` ou um `source` inventados) é ignorado: a referência e a origem são sempre do serviço.
    model_config = ConfigDict(extra="ignore", strict=True)
    identificado: bool = Field(description="true só se você reconhece o item pela referência, pela descrição ou pelas fontes.")
    fab: str = Field(max_length=200, description="Fabricante ou marca; vazio se não souber.")
    nome: str = Field(max_length=300, description="Nome comercial curto em pt-BR; vazio se não souber.")
    tipo: str = Field(max_length=40, description="Um destes: chapa, fundo, dobradica, corredica, puxador, acessorio.")
    cor: str = Field(max_length=20, description="Cor aproximada em #RRGGBB; vazio se não souber.")
    tex: str = Field(max_length=20, description="liso ou madeira.")
    espessuras: list[int] = Field(max_length=20, description="Espessuras em mm (só chapa e fundo); vazio nos demais.")
    precos: list[PrecoEspessuraIa] = Field(max_length=20, description="Preço por espessura (chapa e fundo), com a fonte.")
    preco: PrecoIa | None = Field(description="Preço unitário (ferragens e acessórios) com a fonte; null sem fonte.")
    fita: PrecoIa | None = Field(description="Preço da fita de borda por metro (chapa) com a fonte; null sem fonte.")
    confianca: str = Field(max_length=20, description="alta, media ou baixa.")
    justificativa: str = Field(max_length=2000, description="Em uma ou duas frases (pt-BR), por que você sugere isso.")
    citacoes: list[CitacaoIa] = Field(max_length=30, description="As fontes usadas na sugestão.")


# ---------- evento final ----------
class ItemSugerido(BaseModel):
    """Schema `ItemSugerido` (additionalProperties: false; campos ausentes saem do JSON). Montado só pelo serviço."""

    model_config = ConfigDict(extra="forbid")
    ref: Ref
    fab: str = Field(max_length=FAB_MAX)
    nome: str = Field(max_length=NOME_ITEM_MAX)
    tipo: TipoItem
    cor: str = Field(pattern=r"^#[0-9A-Fa-f]{6}$")
    tex: Literal["liso", "madeira"]
    espessuras: list[Annotated[int, Field(ge=3, le=60)]] | None = Field(default=None, max_length=ESPESSURAS_MAX)
    precos: dict[str, Annotated[int, Field(ge=1)]] | None = None
    preco: int | None = Field(default=None, ge=1)
    fita: int | None = Field(default=None, ge=1)
    fontesDosPrecos: dict[str, Annotated[int, Field(ge=1)]] | None = None  # noqa: N815 — nome do contrato
    source: Literal["ia-nao-verificado"] = "ia-nao-verificado"


class SugestaoItem(BaseModel):
    """Schema `SugestaoItem`. `identificado` falso ⇔ sem item."""

    model_config = ConfigDict(extra="forbid")
    execucaoId: str  # noqa: N815
    identificado: bool
    item: ItemSugerido | None = None
    camposDaIa: list[CampoIa]  # noqa: N815
    precosDescartados: int = Field(ge=0)  # noqa: N815
    confianca: Confianca
    justificativa: str = Field(max_length=JUSTIFICATIVA_MAX)
    citacoes: list[FonteCitada] = Field(max_length=CITACOES_MAX)
    modelo: str | None = None

    @model_validator(mode="after")
    def _item_conforme_identificado(self) -> Self:
        if self.identificado != (self.item is not None):
            raise ValueError("identificado é verdadeiro se e só se há item")
        return self


# =====================================================================================================================
# Rascunho por fotos (contrato 1.26.0: `/v1/ia/rascunho-fotos`, `ImagemAmbiente`, `MedidaReferencia`,
# `AberturaEstimada`, `PontoEstimado`, `RascunhoFotos`; SPEC-006 R27; Z44; ADR-0028)
#
# Privacidade (R27.2): `dados`, `legenda` e `descricao` têm `repr=False` — nenhum `repr` (exceção, depuração) mostra o
# conteúdo. Os erros de validação usam tipos próprios (`imagem_base64`, `imagem_tipo`) e são devolvidos sem o `input`.
# =====================================================================================================================
TipoImagem = Literal["image/jpeg", "image/png", "image/webp"]
TipoReferencia = Literal["largura-parede", "pe-direito", "altura-porta", "outro"]
TipoAbertura = Literal["porta", "janela", "passagem"]
TipoPonto = Literal["agua", "esgoto", "eletrica", "gas"]
Parede = Literal["fundo", "esquerda", "direita", "frente"]
TIPOS_ABERTURA: tuple[str, ...] = get_args(TipoAbertura)
TIPOS_PONTO: tuple[str, ...] = get_args(TipoPonto)
PAREDES: tuple[str, ...] = get_args(Parede)
CONFIANCAS: tuple[str, ...] = get_args(Confianca)
IMAGENS_MAX = 6
IMAGEM_DADOS_MAX = 700_000  # caracteres de base64 (~512 KB de imagem)
LEGENDA_MAX = 120
DESCRICAO_RASCUNHO_MAX = 2000
ABERTURAS_MAX = 20
PONTOS_MAX = 30
# O que o modelo pode devolver antes do corte do serviço (o excesso é cortado com aviso, sem gastar um reparo).
ABERTURAS_IA_MAX = 60
PONTOS_IA_MAX = 60


def tipo_pelos_bytes(inicio: bytes) -> TipoImagem | None:
    """Tipo real pelos bytes iniciais (*magic bytes*): JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF....WEBP`."""
    if inicio.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if inicio.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(inicio) >= 12 and inicio[:4] == b"RIFF" and inicio[8:12] == b"WEBP":
        return "image/webp"
    return None


def bytes_do_base64(dados: str) -> int:
    """Tamanho decodificado de um base64 válido (com preenchimento), sem decodificar de novo."""
    return len(dados) // 4 * 3 - (len(dados) - len(dados.rstrip("=")))


class ImagemAmbiente(BaseModel):
    """Schema `ImagemAmbiente` (additionalProperties: false). O tipo é conferido pelos bytes, não só pelo campo."""

    model_config = ConfigDict(extra="forbid", strict=True)
    tipo: TipoImagem
    dados: str = Field(max_length=IMAGEM_DADOS_MAX, repr=False)
    legenda: str | None = Field(default=None, max_length=LEGENDA_MAX, repr=False)

    @field_validator("dados")
    @classmethod
    def _base64_valido(cls, valor: str) -> str:
        # Alfabeto estrito, com preenchimento, sem espaços nem prefixo `data:` (o editor manda só o base64).
        try:
            base64.b64decode(valor, validate=True)
        except (binascii.Error, ValueError):
            raise PydanticCustomError("imagem_base64", "imagem fora do formato base64") from None
        return valor

    @model_validator(mode="after")
    def _tipo_pelos_bytes(self) -> Self:
        inicio = base64.b64decode(self.dados[:24])  # 24 caracteres = 18 bytes; o base64 inteiro já foi conferido
        if tipo_pelos_bytes(inicio) != self.tipo:
            raise PydanticCustomError("imagem_tipo", "o conteúdo da imagem não corresponde ao tipo informado")
        return self

    @property
    def tamanho_bytes(self) -> int:
        return bytes_do_base64(self.dados)


class MedidaReferencia(BaseModel):
    """Schema `MedidaReferencia`: uma medida conhecida, para dar escala às fotos."""

    model_config = ConfigDict(extra="forbid", strict=True)
    tipo: TipoReferencia
    mm: int = Field(ge=300, le=20000)
    descricao: str | None = Field(default=None, max_length=LEGENDA_MAX, repr=False)


class PedidoRascunhoFotos(BaseModel):
    """Corpo de `POST /v1/ia/rascunho-fotos` (additionalProperties: false)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    imagens: list[ImagemAmbiente] = Field(min_length=1, max_length=IMAGENS_MAX, repr=False)
    referencia: MedidaReferencia | None = None
    descricao: str = Field(default="", max_length=DESCRICAO_RASCUNHO_MAX, repr=False)


# ---------- saída do modelo (saída estruturada) ----------
class AmbienteIa(BaseModel):
    """O ambiente estimado pelo modelo (todos os campos obrigatórios no schema estrito)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    w: int = Field(ge=800, le=20000, description="Largura da parede do fundo, em mm.")
    d: int = Field(ge=800, le=20000, description="Profundidade (largura das paredes esquerda e direita), em mm.")
    h: int = Field(ge=2000, le=6000, description="Pé-direito, em mm.")
    wallR: bool = Field(description="true se existe parede à direita.")  # noqa: N815 — nome do contrato
    floor: str = Field(min_length=1, max_length=40, description="Piso, em uma palavra (ex.: madeira, porcelanato).")


class AberturaIa(BaseModel):
    """Porta, janela ou passagem vista nas fotos.

    Tipos, paredes e medidas NÃO são impostos aqui: abertura fora da parede é descartada pelo serviço (Z44), sem gastar
    uma chamada de reparo."""

    model_config = ConfigDict(extra="ignore", strict=True)
    tipo: str = Field(max_length=40, description="porta, janela ou passagem.")
    parede: str = Field(max_length=40, description="fundo, esquerda, direita ou frente.")
    x: int = Field(description="mm do canto esquerdo da parede (olhando para ela) ao início da abertura.")
    largura: int = Field(description="Largura da abertura em mm.")
    altura: int = Field(description="Altura da abertura em mm (do chão, para porta e passagem).")
    peitoril: int | None = Field(description="Só janela: mm do chão até a base da janela; null nos demais.")


class PontoIa(BaseModel):
    """Ponto de água, esgoto, elétrica ou gás visto nas fotos (as mesmas regras de descarte da abertura)."""

    model_config = ConfigDict(extra="ignore", strict=True)
    tipo: str = Field(max_length=40, description="agua, esgoto, eletrica ou gas.")
    parede: str = Field(max_length=40, description="fundo, esquerda, direita ou frente.")
    x: int = Field(description="mm do canto esquerdo da parede (olhando para ela) ao ponto.")
    altura: int = Field(description="mm do chão ao ponto.")


class SaidaRascunhoFotos(BaseModel):
    """Rascunho do ambiente e dos móveis a partir das fotos. Todas as medidas são estimativas em mm."""

    model_config = ConfigDict(extra="forbid", strict=True)
    foraDoDominio: bool = Field(  # noqa: N815
        description="true só se as fotos não mostram um ambiente onde caibam móveis planejados."
    )
    ambiente: AmbienteIa
    modulos: list[ModuloIa] = Field(max_length=MODULOS_MAX)
    aberturas: list[AberturaIa] = Field(max_length=ABERTURAS_IA_MAX)
    pontos: list[PontoIa] = Field(max_length=PONTOS_IA_MAX)
    confianca: str = Field(max_length=20, description="alta, media ou baixa: o quanto as fotos permitem estimar as medidas.")
    observacoes: str = Field(max_length=2000, description="Explicação curta do rascunho para o marceneiro (pt-BR).")
    avisos: list[Annotated[str, Field(max_length=300)]] = Field(max_length=20)

    @model_validator(mode="after")
    def _modulos_conforme_dominio(self) -> Self:
        if self.foraDoDominio and self.modulos:
            raise ValueError("com foraDoDominio = true, a lista de módulos deve ficar vazia")
        if not self.foraDoDominio and not self.modulos:
            raise ValueError("o rascunho precisa de pelo menos 1 módulo (ou foraDoDominio = true)")
        return self


# ---------- evento final ----------
class AmbienteEstimado(Ambiente):
    """`Ambiente` do rascunho: SEMPRE com `medidasEstimadas = true` (Z44). Não há como construí-lo com `false`."""

    medidasEstimadas: Literal[True] = True  # noqa: N815 — nome do contrato


class AberturaEstimada(BaseModel):
    """Schema `AberturaEstimada` (additionalProperties: false; `peitoril` ausente fora de janela)."""

    model_config = ConfigDict(extra="forbid")
    tipo: TipoAbertura
    parede: Parede
    x: int = Field(ge=0)
    largura: int = Field(ge=100)
    altura: int = Field(ge=100)
    peitoril: int | None = Field(default=None, ge=0, exclude_if=lambda v: v is None)


class PontoEstimado(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tipo: TipoPonto
    parede: Parede
    x: int = Field(ge=0)
    altura: int = Field(ge=0)


class RascunhoFotos(BaseModel):
    """Schema `RascunhoFotos`. Montado só pelo serviço, depois da validação no core e da Z44."""

    model_config = ConfigDict(extra="forbid")
    execucaoId: str  # noqa: N815
    ambiente: AmbienteEstimado
    modulos: list[ModuloIa] = Field(min_length=1, max_length=MODULOS_MAX)
    aberturas: list[AberturaEstimada] = Field(max_length=ABERTURAS_MAX)
    pontos: list[PontoEstimado] = Field(max_length=PONTOS_MAX)
    confianca: Confianca
    observacoes: str = Field(max_length=2000)
    avisos: list[Annotated[str, Field(max_length=300)]] = Field(max_length=20)
    validacao: ValidacaoProposta
    modelo: str
