"""Ferramentas do servidor MCP (SPEC-006 R13, R25; ADR-0026; Z42). Contrato: docs/contracts/mcp/esquadro-mcp.md.

Cada chamada passa por `Ferramentas._executar`, nesta ordem:
  identidade do token (validada no transporte) → limite de 30 chamadas/min por usuário (`rate_limited`) → papel da
  ferramenta (`insufficient_scope`, com o papel exigido) → fonte (com o token do usuário; lista fechada da Z42) →
  `structuredContent` + texto curto em pt-BR.
Erros da ferramenta saem com `isError: true` e `structuredContent: { erro, mensagem }`, sem detalhe interno.

Nenhuma ferramenta grava, chama o modelo ou debita crédito. `obter_projeto` nunca lê o cliente final do projeto (`client`)
nem `settings`. `gerar_orcamento` é sempre "simulação, não emitida": nada é gravado e nenhum número é gerado.

Auditoria: um log `mcp.ferramenta` por chamada (ferramenta, tenant, sujeito, projeto quando houver, duração e resultado),
nunca os textos livres (`busca`, `termo`).
"""

from __future__ import annotations

import logging
import time
import unicodedata
from collections import deque
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Annotated, Any, Final, Literal

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from mcp.server.mcpserver import MCPServer
from mcp_types import CallToolResult, TextContent, ToolAnnotations
from pydantic import BaseModel, ConfigDict, Field

from .catalogo_base import NOMES_BASE
from .esquemas import AchadoRevisao
from .fontes_mcp import (
    ID_PROJETO,
    ClienteFontes,
    CompatibilidadeItem,
    CorteSimulado,
    ErroFonte,
    FonteNaoAutenticada,
    FonteNaoEncontrada,
    FonteRecusou,
    FonteSemPermissao,
    ModuloFonte,
    OrcamentoSimulado,
    ProjetoSimulado,
    SimulacaoFonte,
    TipoItem,
)
from .identidade import PAPEIS, Identidade, Papel

log = logging.getLogger("ia_svc.mcp")

CHAMADAS_POR_MINUTO: Final = 30
JANELA_S: Final = 60.0
SITUACAO_ORCAMENTO: Final = "simulação, não emitida"

CodigoErro = Literal[
    "nao_autenticado",
    "insufficient_scope",
    "rate_limited",
    "nao_encontrado",
    "projeto_nao_processavel",
    "entrada_invalida",
    "indisponivel",
]
NOMES_PAPEIS: dict[Papel, str] = {"dono": "dono", "projetista": "projetista", "producao": "produção", "leitura": "leitura"}
TODOS: tuple[Papel, ...] = PAPEIS
PAPEIS_CORTE: tuple[Papel, ...] = ("dono", "projetista", "producao")
PAPEIS_ORCAMENTO: tuple[Papel, ...] = ("dono", "projetista")


class TokenMcp(AccessToken):
    """Token aceito no `/mcp`: o `AccessToken` do SDK com a identidade do Esquadro (tenant, sujeito, papéis)."""

    identidade: Identidade


class ErroFerramenta(Exception):
    def __init__(self, codigo: CodigoErro, mensagem: str) -> None:
        super().__init__(codigo)
        self.codigo: CodigoErro = codigo
        self.mensagem = mensagem


# ---------- limite de chamadas (em memória: 1 réplica, ADR-0026 §1) ----------
@dataclass
class LimiteChamadas:
    """Janela deslizante de 60 s por usuário (tenant + sujeito). Sem `await` dentro: atômico no laço de eventos."""

    limite: int = CHAMADAS_POR_MINUTO
    janela_s: float = JANELA_S
    relogio: Callable[[], float] = time.monotonic
    _chamadas: dict[tuple[str, str], deque[float]] = field(default_factory=dict)

    def permitir(self, chave: tuple[str, str]) -> bool:
        agora = self.relogio()
        if len(self._chamadas) > 10_000:  # limpeza ocasional: usuários sem chamada recente saem do mapa
            self._chamadas = {k: v for k, v in self._chamadas.items() if v and agora - v[-1] < self.janela_s}
        fila = self._chamadas.setdefault(chave, deque())
        while fila and agora - fila[0] >= self.janela_s:
            fila.popleft()
        if len(fila) >= self.limite:
            return False
        fila.append(agora)
        return True


# ---------- saídas (structuredContent) ----------
class _Saida(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProjetoListado(_Saida):
    id: str = Field(description="Identificador do projeto (use em obter_projeto e nas simulações).")
    nome: str
    revisao: int = Field(description="Revisão atual do projeto.")
    modulos: int | None = Field(description="Quantidade de módulos.")
    atualizadoEm: str = Field(description="Data e hora da última alteração (ISO 8601).")  # noqa: N815


class SaidaListarProjetos(_Saida):
    itens: list[ProjetoListado]
    proximoCursor: str | None = Field(description="Passe em `cursor` para a próxima página; null = fim da lista.")  # noqa: N815


class Medidas(_Saida):
    largura: float = Field(description="mm")
    profundidade: float = Field(description="mm")
    altura: float = Field(description="mm")


class Posicao(_Saida):
    x: float = Field(description="mm")
    y: float = Field(description="mm, altura do chão")
    z: float = Field(description="mm")
    rotacao: int = Field(description="graus (0, 90, 180 ou 270)")


class ItemUsado(_Saida):
    ref: str
    nome: str


class MateriaisModulo(_Saida):
    caixa: ItemUsado | None
    frente: ItemUsado | None
    fundo: ItemUsado | None


class FerragensModulo(_Saida):
    dobradica: ItemUsado | None
    corredica: ItemUsado | None
    puxador: ItemUsado | None


class ModuloResumido(_Saida):
    id: str
    tipo: str
    nome: str
    medidas: Medidas
    espessura: int | None = Field(description="Espessura da caixa, mm.")
    posicao: Posicao
    portas: int | None
    gavetas: int | None
    prateleiras: int | None
    divisorias: int | None
    materiais: MateriaisModulo
    ferragens: FerragensModulo


class SaidaObterProjeto(_Saida):
    id: str
    nome: str
    revisao: int
    atualizadoEm: str  # noqa: N815
    ambiente: Medidas | None
    modulos: list[ModuloResumido]


class ItemCatalogoMcp(_Saida):
    ref: str
    nome: str
    fabricante: str
    tipo: TipoItem
    precosCentavos: dict[str, int] | None = Field(  # noqa: N815
        description="Chapa e fundo: espessura em mm → preço da chapa em centavos."
    )
    precoCentavos: int | None = Field(description="Ferragens e acessórios: preço unitário em centavos.")  # noqa: N815
    fitaCentavosPorMetro: int | None = Field(description="Fita de borda do material, em centavos por metro.")  # noqa: N815
    compatibilidade: CompatibilidadeItem


class SaidaBuscarCatalogo(_Saida):
    itens: list[ItemCatalogoMcp]


class SaidaCalcularCorte(_Saida):
    projeto: ProjetoSimulado
    corte: CorteSimulado


class SaidaGerarOrcamento(_Saida):
    projeto: ProjetoSimulado
    situacao: Literal["simulação, não emitida"] = Field(
        description="Sempre simulação: nada é gravado e nenhum número de orçamento é gerado."
    )
    orcamento: OrcamentoSimulado


class ContagemAchados(_Saida):
    alta: int
    media: int
    baixa: int


class SaidaRevisarProjeto(_Saida):
    projeto: ProjetoSimulado
    achados: list[AchadoRevisao]
    porSeveridade: ContagemAchados  # noqa: N815


class ErroMcp(_Saida):
    """`structuredContent` de um erro da ferramenta (`isError: true`)."""

    erro: CodigoErro
    mensagem: str


# ---------- entradas ----------
ProjetoId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_.-]{1,64}$", description="Identificador do projeto (de listar_projetos).")]
LEITURA = ToolAnnotations(readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False)


def _sem_acento(texto: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", texto.casefold()) if not unicodedata.combining(c))


def _reais(centavos: int) -> str:
    inteiro, resto = divmod(abs(centavos), 100)
    sinal = "-" if centavos < 0 else ""
    return f"{sinal}R$ {inteiro:,}".replace(",", ".") + f",{resto:02d}"


def _mm(valor: float) -> str:
    return f"{valor:g}"


def _decimal(valor: float, casas: int = 1) -> str:
    return f"{valor:.{casas}f}".replace(".", ",")


def _plural(n: int, singular: str, plural: str) -> str:
    return f"{n} {singular if n == 1 else plural}"


def _resultado(saida: _Saida, texto: str) -> CallToolResult:
    return CallToolResult(content=[TextContent(type="text", text=texto)], structured_content=saida.model_dump(mode="json"))


def _erro(e: ErroFerramenta) -> CallToolResult:
    corpo = ErroMcp(erro=e.codigo, mensagem=e.mensagem)
    return CallToolResult(
        content=[TextContent(type="text", text=f"{e.mensagem} (erro: {e.codigo})")],
        structured_content=corpo.model_dump(mode="json"),
        is_error=True,
    )


def _traduzir(e: ErroFonte, recurso: str) -> ErroFerramenta:
    if isinstance(e, FonteNaoEncontrada):
        return ErroFerramenta("nao_encontrado", f"{recurso} não encontrado.")
    if isinstance(e, FonteSemPermissao):
        return ErroFerramenta("insufficient_scope", "Seu papel não permite esta consulta.")
    if isinstance(e, FonteNaoAutenticada):
        return ErroFerramenta("nao_autenticado", "A sessão expirou ou foi revogada. Conecte o Esquadro de novo.")
    if isinstance(e, FonteRecusou):
        if e.codigo == "PROJETO_NAO_PROCESSAVEL":
            return ErroFerramenta(
                "projeto_nao_processavel",
                "O cálculo de peças e corte não conseguiu avaliar os módulos deste projeto. Abra o projeto no editor e confira.",
            )
        return ErroFerramenta("entrada_invalida", "O pedido não foi aceito. Confira os dados informados.")
    return ErroFerramenta("indisponivel", "O Esquadro está indisponível agora. Tente de novo em instantes.")


def _papeis_exigidos(papeis: tuple[Papel, ...]) -> str:
    nomes = [NOMES_PAPEIS[p] for p in papeis]
    return nomes[0] if len(nomes) == 1 else ", ".join(nomes[:-1]) + " ou " + nomes[-1]


def _contar(achados: list[AchadoRevisao]) -> ContagemAchados:
    return ContagemAchados(
        alta=sum(a.severidade == "alta" for a in achados),
        media=sum(a.severidade == "media" for a in achados),
        baixa=sum(a.severidade == "baixa" for a in achados),
    )


class Ferramentas:
    def __init__(self, fontes: ClienteFontes, limite: LimiteChamadas | None = None) -> None:
        self.fontes = fontes
        self.limite = limite or LimiteChamadas()

    # ---------- esqueleto comum ----------
    async def _executar(
        self,
        nome: str,
        papeis: tuple[Papel, ...],
        corpo: Callable[[str, Identidade], Awaitable[CallToolResult]],
        projeto_id: str | None = None,
    ) -> CallToolResult:
        inicio = time.perf_counter()
        token = get_access_token()
        identidade = token.identidade if isinstance(token, TokenMcp) else None
        resultado = "ok"
        try:
            if token is None or identidade is None:
                raise ErroFerramenta("nao_autenticado", "Conecte o Esquadro para usar esta ferramenta.")
            if not self.limite.permitir((identidade.tenant, identidade.sujeito)):
                raise ErroFerramenta(
                    "rate_limited",
                    f"Limite de {CHAMADAS_POR_MINUTO} chamadas por minuto atingido. Espere um pouco e tente de novo.",
                )
            if not any(p in identidade.papeis for p in papeis):
                raise ErroFerramenta(
                    "insufficient_scope", f"Seu papel não permite usar {nome}. Papel exigido: {_papeis_exigidos(papeis)}."
                )
            return await corpo(f"Bearer {token.token}", identidade)
        except ErroFerramenta as e:
            resultado = e.codigo
            return _erro(e)
        except Exception as e:  # noqa: BLE001 — nada de detalhe interno para o agente; o tipo vai para o log
            log.error("falha inesperada na ferramenta MCP", extra={"mcp.ferramenta": nome, "erro": type(e).__name__})
            resultado = "erro_interno"
            return _erro(ErroFerramenta("indisponivel", "O Esquadro está indisponível agora. Tente de novo em instantes."))
        finally:
            extra: dict[str, Any] = {
                "mcp.ferramenta": nome,
                "tenant": identidade.tenant if identidade else None,
                "sujeito": identidade.sujeito if identidade else None,
                "resultado": resultado,
                "ms": round((time.perf_counter() - inicio) * 1000, 1),
            }
            if projeto_id is not None:
                extra["projetoId"] = projeto_id
            log.info("mcp.ferramenta", extra=extra)

    async def _simular(self, authorization: str, projeto_id: str) -> SimulacaoFonte:
        if not ID_PROJETO.fullmatch(projeto_id):
            raise ErroFerramenta("nao_encontrado", "Projeto não encontrado.")
        try:
            return await self.fontes.simular(authorization, projeto_id)
        except ErroFonte as e:
            raise _traduzir(e, "Projeto") from None

    # ---------- ferramentas ----------
    async def listar_projetos(
        self,
        busca: Annotated[
            str | None, Field(max_length=100, description="Parte do nome do projeto (sem diferença de maiúsculas e acentos).")
        ] = None,
        limite: Annotated[int, Field(ge=1, le=50, description="Projetos por página.")] = 20,
        cursor: Annotated[str | None, Field(pattern=r"^[0-9]{1,3}$", description="O `proximoCursor` da página anterior.")] = None,
    ) -> Annotated[CallToolResult, SaidaListarProjetos]:
        """Lista os projetos ativos da sua empresa, do mais recente para o mais antigo (até 100)."""

        async def corpo(authorization: str, _: Identidade) -> CallToolResult:
            try:
                lista = await self.fontes.listar_projetos(authorization)
            except ErroFonte as e:
                raise _traduzir(e, "Projeto") from None
            itens = lista.itens
            if busca and busca.strip():
                alvo = _sem_acento(busca.strip())
                itens = [p for p in itens if alvo in _sem_acento(p.nome)]
            inicio = int(cursor or 0)
            pagina = itens[inicio : inicio + limite]
            proximo = str(inicio + limite) if inicio + limite < len(itens) else None
            saida = SaidaListarProjetos(
                itens=[
                    ProjetoListado(id=p.id, nome=p.nome, revisao=p.rev, modulos=p.qtdModulos, atualizadoEm=p.atualizadoEm)
                    for p in pagina
                ],
                proximoCursor=proximo,
            )
            if not pagina:
                texto = "Nenhum projeto encontrado."
            else:
                nomes = "; ".join(f"{p.nome} (rev. {p.rev})" for p in pagina[:10])
                texto = f"{_plural(len(pagina), 'projeto', 'projetos')}: {nomes}" + ("; …" if len(pagina) > 10 else ".")
                if proximo:
                    texto += " Há mais projetos: passe o cursor para ver a próxima página."
            return _resultado(saida, texto)

        return await self._executar("listar_projetos", TODOS, corpo)

    async def obter_projeto(self, projetoId: ProjetoId) -> Annotated[CallToolResult, SaidaObterProjeto]:  # noqa: N803
        """Mostra um projeto da sua empresa: nome, ambiente, módulos (medidas, posição, materiais e ferragens) e revisão.

        Não inclui dados do cliente final nem valores comerciais.
        """

        async def corpo(authorization: str, _: Identidade) -> CallToolResult:
            if not ID_PROJETO.fullmatch(projetoId):
                raise ErroFerramenta("nao_encontrado", "Projeto não encontrado.")
            try:
                registro = await self.fontes.obter_projeto(authorization, projetoId)
                nomes = await self.fontes.nomes_da_empresa(authorization)
            except ErroFonte as e:
                raise _traduzir(e, "Projeto") from None
            doc = registro.projeto

            def item(ref: str | None) -> ItemUsado | None:
                if not ref:
                    return None
                return ItemUsado(ref=ref, nome=nomes.get(ref) or NOMES_BASE.get(ref) or ref)

            def resumo(m: ModuloFonte) -> ModuloResumido:
                return ModuloResumido(
                    id=m.id,
                    tipo=m.type,
                    nome=m.nome or m.type,
                    medidas=Medidas(largura=m.w, profundidade=m.d, altura=m.h),
                    espessura=m.t,
                    posicao=Posicao(x=m.x, y=m.y or 0, z=m.z, rotacao=m.rot),
                    portas=m.doors,
                    gavetas=m.drawers,
                    prateleiras=m.shelves,
                    divisorias=m.div,
                    materiais=MateriaisModulo(caixa=item(m.mat), frente=item(m.matF), fundo=item(m.matB)),
                    ferragens=FerragensModulo(dobradica=item(m.hinge), corredica=item(m.slide), puxador=item(m.handle)),
                )

            ambiente = Medidas(largura=doc.room.w, profundidade=doc.room.d, altura=doc.room.h) if doc.room else None
            saida = SaidaObterProjeto(
                id=registro.id,
                nome=doc.name,
                revisao=registro.rev,
                atualizadoEm=registro.atualizadoEm,
                ambiente=ambiente,
                modulos=[resumo(m) for m in doc.modules],
            )
            texto = f"Projeto {doc.name}, revisão {registro.rev}"
            if ambiente:
                texto += f": ambiente de {_mm(ambiente.largura)} × {_mm(ambiente.profundidade)} × {_mm(ambiente.altura)} mm"
            texto += f", {_plural(len(doc.modules), 'módulo', 'módulos')}."
            return _resultado(saida, texto)

        return await self._executar("obter_projeto", TODOS, corpo, projeto_id=projetoId)

    async def buscar_catalogo(
        self,
        termo: Annotated[str, Field(min_length=2, max_length=100, description="Nome, referência, fabricante ou uso do item.")],
        tipo: Annotated[TipoItem | None, Field(description="Filtra por tipo de item.")] = None,
        limite: Annotated[int, Field(ge=1, le=20, description="Máximo de itens.")] = 10,
    ) -> Annotated[CallToolResult, SaidaBuscarCatalogo]:
        """Busca no catálogo efetivo da sua empresa: preços em centavos e o mapa de compatibilidade de cada item."""

        async def corpo(authorization: str, _: Identidade) -> CallToolResult:
            try:
                busca = await self.fontes.buscar_catalogo(authorization, termo, tipo, limite)
            except ErroFonte as e:
                raise _traduzir(e, "Item") from None
            saida = SaidaBuscarCatalogo(
                itens=[
                    ItemCatalogoMcp(
                        ref=i.ref,
                        nome=i.nome,
                        fabricante=i.fab,
                        tipo=i.tipo,
                        precosCentavos=i.precos,
                        precoCentavos=i.preco,
                        fitaCentavosPorMetro=i.fita,
                        compatibilidade=i.compatibilidade,
                    )
                    for i in busca.itens
                ]
            )
            if not busca.itens:
                texto = "Nenhum item do catálogo encontrado."
            else:
                texto = (
                    f"{_plural(len(busca.itens), 'item', 'itens')}: "
                    + "; ".join(f"{i.nome} ({i.ref})" for i in busca.itens)
                    + "."
                )
            return _resultado(saida, texto)

        return await self._executar("buscar_catalogo", TODOS, corpo)

    async def calcular_corte(self, projetoId: ProjetoId) -> Annotated[CallToolResult, SaidaCalcularCorte]:  # noqa: N803
        """Simula o plano de corte de um projeto salvo: chapas por material e espessura, aproveitamento, peças, fita e sobras.

        Nada é gravado.
        """

        async def corpo(authorization: str, _: Identidade) -> CallToolResult:
            sim = await self._simular(authorization, projetoId)
            c = sim.corte
            texto = (
                f"Projeto {sim.projeto.nome}: {_plural(c.totalChapas, 'chapa inteira', 'chapas inteiras')}, "
                f"{_plural(c.pecas, 'peça', 'peças')} e {_decimal(c.metrosFita)} m de fita de borda (simulação, nada gravado)."
            )
            if c.temSobra:
                texto += " Atenção: há peça maior que a chapa, fora do plano."
            return _resultado(SaidaCalcularCorte(projeto=sim.projeto, corte=c), texto)

        return await self._executar("calcular_corte", PAPEIS_CORTE, corpo, projeto_id=projetoId)

    async def gerar_orcamento(self, projetoId: ProjetoId) -> Annotated[CallToolResult, SaidaGerarOrcamento]:  # noqa: N803
        """Simula o orçamento de um projeto salvo com a configuração comercial da empresa.

        É uma simulação, não emitida: nada é gravado e nenhum número de orçamento é gerado.
        """

        async def corpo(authorization: str, _: Identidade) -> CallToolResult:
            sim = await self._simular(authorization, projetoId)
            if sim.orcamento is None:
                # O producao-svc só devolve valores a quem os vê no resto do sistema (dono e projetista).
                raise ErroFerramenta(
                    "insufficient_scope",
                    f"Seu papel não permite ver valores. Papel exigido: {_papeis_exigidos(PAPEIS_ORCAMENTO)}.",
                )
            saida = SaidaGerarOrcamento(projeto=sim.projeto, situacao=SITUACAO_ORCAMENTO, orcamento=sim.orcamento)
            texto = (
                f"Simulação, não emitida: o projeto {sim.projeto.nome} sai por {_reais(sim.orcamento.totalCentavos)} "
                "(preço de venda). Nada foi gravado e nenhum número de orçamento foi gerado."
            )
            return _resultado(saida, texto)

        return await self._executar("gerar_orcamento", PAPEIS_ORCAMENTO, corpo, projeto_id=projetoId)

    async def revisar_projeto(self, projetoId: ProjetoId) -> Annotated[CallToolResult, SaidaRevisarProjeto]:  # noqa: N803
        """Revisão determinística de um projeto salvo (regras de engenharia e de compatibilidade do core, sem IA)."""

        async def corpo(authorization: str, _: Identidade) -> CallToolResult:
            sim = await self._simular(authorization, projetoId)
            contagem = _contar(sim.revisao)
            saida = SaidaRevisarProjeto(projeto=sim.projeto, achados=sim.revisao, porSeveridade=contagem)
            if not sim.revisao:
                texto = f"Projeto {sim.projeto.nome}: nenhum problema encontrado pelas regras."
            else:
                texto = (
                    f"Projeto {sim.projeto.nome}: {_plural(len(sim.revisao), 'achado', 'achados')} "
                    f"({contagem.alta} de severidade alta, {contagem.media} média, {contagem.baixa} baixa)."
                )
            return _resultado(saida, texto)

        return await self._executar("revisar_projeto", TODOS, corpo, projeto_id=projetoId)

    def registrar(self, servidor: MCPServer[Any]) -> None:
        for fn, titulo in (
            (self.listar_projetos, "Listar projetos"),
            (self.obter_projeto, "Obter projeto"),
            (self.buscar_catalogo, "Buscar no catálogo"),
            (self.calcular_corte, "Calcular o plano de corte"),
            (self.gerar_orcamento, "Simular orçamento"),
            (self.revisar_projeto, "Revisar projeto"),
        ):
            servidor.add_tool(fn, name=fn.__name__, title=titulo, annotations=LEITURA)


# Papéis por ferramenta (R25), para o contrato e os testes.
PAPEIS_POR_FERRAMENTA: dict[str, tuple[Papel, ...]] = {
    "listar_projetos": TODOS,
    "obter_projeto": TODOS,
    "buscar_catalogo": TODOS,
    "calcular_corte": PAPEIS_CORTE,
    "gerar_orcamento": PAPEIS_ORCAMENTO,
    "revisar_projeto": TODOS,
}
__all__ = ["PAPEIS_POR_FERRAMENTA", "ErroFerramenta", "Ferramentas", "LimiteChamadas", "TokenMcp"]
