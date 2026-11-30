"""Esquemas Pydantic do contrato 1.21.0 (`/v1/ia/gerar`, `ModuloProposto`, `PropostaLayout`, `Ambiente`).

Três famílias, com papéis diferentes:
- `PedidoGerar` (entrada do usuário, validada antes de debitar o crédito);
- `SaidaGerarLayout` (o que o MODELO devolve, pela saída estruturada: só os campos que a IA decide — sem execucaoId,
  validacao nem modelo, que são do servidor). Tudo estrito: tipo fora da lista, campo a mais ou medida fora da faixa
  vira `SaidaInvalida` e volta ao modelo no ciclo de reparo (T-SPEC-006-02: "geladeira" nunca chega ao cliente);
- `PropostaLayout` (evento final do SSE), montada pelo grafo com o resultado do core.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, Self, get_args

from pydantic import BaseModel, ConfigDict, Field, model_validator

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
