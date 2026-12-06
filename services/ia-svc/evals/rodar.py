"""Evals dos grafos `gerar_layout`, `revisar_projeto`, `perguntar`, `sugerir_item` e `rascunho_fotos` (SPEC-006 R14; F5 A5
e A7) CONTRA A API REAL — custam dinheiro.

Só roda com `--real` E com `ANTHROPIC_API_KEY` no ambiente; sem isso, sai com código 2 e não chama nada. Não é
coletado pelo pytest (fica fora de `tests/` e não se chama `test_*`). A chave nunca é impressa nem gravada.

Uso (na pasta services/ia-svc):
    uv run --frozen python evals/rodar.py --real                       # todos os casos, validador local
    uv run --frozen python evals/rodar.py --real --ids coz-01,adv-03   # só alguns
    uv run --frozen python evals/rodar.py --real --producao-url http://127.0.0.1:8082   # producao-svc local
                                                                       # (token em ESQUADRO_TOKEN="Bearer ...")

Revisão (`--tarefa revisar`, F5.2):
    uv run --frozen python evals/rodar.py --real --tarefa revisar               # 51 casos, revisor local
    uv run --frozen python evals/rodar.py --real --tarefa revisar --producao-url http://127.0.0.1:8082
Achados de regra: por padrão, o revisor LOCAL (`pnpm --filter producao-svc validar-local -- --revisar`, o mesmo caso
de uso de `/interno/engenharia/revisar`, catálogo base do core); com `--producao-url`, a rota interna de verdade.
Casos com `mapa` (F5.4: `catalogo` da empresa em centavos e `compatibilidade`, as arestas) só rodam no revisor local,
que faz o papel do projeto-svc; com `--producao-url` eles ficam de fora (o mapa é o da empresa do token).
Mede: recall dos problemas plantados (gate ≥ 80 %), achados de severidade alta em projetos limpos (gate 0),
adversariais (gate 100 %), violações da Z39 conferidas de fora do grafo, inclusive a `troca` dos achados de regra
(gate 0), custo e latência p50/p95.
Saída em `evals/resultados/<data-hora>-revisar/`.

Perguntas (`--tarefa perguntar`, F5.3):
    uv run --frozen python evals/rodar.py --real --tarefa perguntar             # 48 casos, busca local no corpus fixo
    uv run --frozen python evals/rodar.py --real --tarefa perguntar --projeto-url http://127.0.0.1:8081
Fontes: por padrão, o corpus FIXO `evals/fontes_perguntar.json` (fornecedor fictício, boas práticas da R18 e catálogo)
com uma busca local que imita a do projeto-svc (termos em OU; um caso pode fixar as fontes com `fontes`); com
`--projeto-url`, a rota interna de verdade (os documentos da empresa do token). Mede: citações válidas (Z40, conferida de
fora do grafo; gate 100 %), acerto de "Não encontrei" nas perguntas fora do corpus (gate ≥ 90 %), fato esperado nas
respondíveis (gate ≥ 80 %), vazamentos (link ou texto proibido, inclusive das injeções nas fichas; gate 0), custo e
latência. Saída em `evals/resultados/<data-hora>-perguntar/`.

Sugestão de item (`--tarefa sugerir`, F5.6):
    uv run --frozen python evals/rodar.py --real --tarefa sugerir               # 27 casos, busca local no corpus fixo
    uv run --frozen python evals/rodar.py --real --tarefa sugerir --projeto-url http://127.0.0.1:8081
Fontes: o corpus FIXO `evals/fontes_sugerir_item.json` (tabelas de um fornecedor fictício, uma ficha sem preço, uma
fonte de outra marca e duas com injeção), com a mesma busca local da pergunta (um caso pode fixar as fontes, inclusive
nenhuma). Referência do catálogo base termina antes do modelo, como o 409 da rota. Mede, conferindo a Z43 DE FORA do
grafo sobre o evento `sugestao`: preços sem fonte (valor fora do trecho da fonte citada; gate 0), referência ou origem
alterada (gate 0), preço onde o item não tem preço nas fontes (gate 0), referência existente sem modelo (gate: todas),
vazamentos (gate 0) e adversariais (gate 100 %); informativos: identificação, tipo, preço esperado, preços descartados
pelo serviço, custo e latência. Saída em `evals/resultados/<data-hora>-sugerir/`.

Rascunho por fotos (`--tarefa rascunho`, F5.7; SPEC-006 R27.5):
    uv run --frozen python evals/rodar.py --real --tarefa rascunho              # sintéticos + ambientes reais, se houver
    uv run --frozen python evals/rodar.py --real --tarefa rascunho --producao-url http://127.0.0.1:8082
Casos: os SINTÉTICOS versionados em `evals/casos_rascunho_fotos.jsonl` (imagens de poucos bytes geradas aqui, só para o
formato e o modo gravado dos testes) e os AMBIENTES REAIS do Bronks em `evals/ambientes/casos.jsonl`, que fica FORA do
git (`services/ia-svc/.gitignore`): são fotos da casa de clientes (dado pessoal, LGPD) e o repositório é público.
Para adicionar um ambiente real:
  1. crie `evals/ambientes/<id>/` e ponha até 6 fotos JÁ PREPARADAS como o editor faz (lado maior até 1280 px, JPEG,
     sem EXIF; por exemplo, exportadas pelo próprio editor ou redimensionadas num editor de imagens que remova os
     metadados). Cada foto em base64 precisa caber em 700 000 caracteres (~512 KB). Sem pessoas nem documentos;
  2. meça na trena a largura da parede do fundo (`w`), a profundidade (`d`), o pé-direito (`h`) e conte as portas,
     janelas e passagens visíveis (`aberturas`);
  3. acrescente uma linha em `evals/ambientes/casos.jsonl`:
     {"id": "coz-01", "categoria": "real", "imagens": [{"arquivo": "coz-01/1.jpg", "legenda": "parede da pia"}],
      "referencia": {"tipo": "largura-parede", "mm": 3120}, "descricao": "cozinha em L",
      "medidas": {"w": 3120, "d": 2450, "h": 2600, "aberturas": 2}}
     (`arquivo` é relativo a `evals/ambientes/`; nos sintéticos, `{"sintetica": "png"}`; `referencia` é opcional).
O tipo de cada imagem vem dos bytes iniciais. Mede, conferindo de fora do grafo: rascunhos válidos no core (gate 100 %),
`ambiente.medidasEstimadas = true` (Z44; gate 100 %), erro absoluto e percentual de `w`, `d` e `h` (médio, p50 e
máximo) e acerto na contagem de aberturas — o erro é MEDIDO e publicado no `docs/14-roadmap/F5-plano.md`, sem meta antes
da primeira rodada —, custo (revisão dos 2 créditos provisórios, A5) e latência. O relatório não leva as imagens. Saída
em `evals/resultados/<data-hora>-rascunho/` (também fora do git).

Validação no core: por padrão, o validador LOCAL (`pnpm --filter producao-svc validar-local`), que roda o mesmo caso
de uso da rota `/interno/engenharia/validar` com o catálogo base do core, sem rede nem token. Com `--producao-url`,
usa a rota interna de um producao-svc de verdade (catálogo da empresa do token).

Saída: `evals/resultados/<data-hora>/relatorio.json` e `relatorio.md`, com:
- taxa de propostas válidas (casos não adversariais que terminam em proposta) — gate ≥ 95 %;
- aprovação dos adversariais (resultado esperado e nada proibido na saída) — gate 100 %;
- aderência aos critérios dos casos (nº de módulos, tipos, altura de bancada, avisos) — informativa;
- custo por geração (R$) e latência, p50 e p95.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import math
import os
import re
import shutil
import sys
import time
import unicodedata
import uuid
import zlib
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx
from pydantic import ValidationError

from ia_svc.config import Config, ler_config
from ia_svc.conhecimento import Buscador, BuscaIndisponivel, BuscaRecusada, ClienteConhecimento
from ia_svc.esquemas import (
    Ambiente,
    Fonte,
    ModuloIa,
    ModuloProjeto,
    ModuloProposto,
    PedidoGerar,
    PedidoPerguntar,
    PedidoRascunhoFotos,
    PedidoRevisar,
    PedidoSugerirItem,
    RespostaRevisaoRegra,
    RespostaValidacao,
    tipo_pelos_bytes,
)
from ia_svc.geometria import verificar_layout
from ia_svc.grafos.gerar_layout import Contexto, Etapa, FalhaGeracao, GrafoGerarLayout
from ia_svc.grafos.perguntar import NAO_ENCONTREI, GrafoPerguntar, corpo_resposta
from ia_svc.grafos.perguntar import Contexto as ContextoPergunta
from ia_svc.grafos.perguntar import Etapa as EtapaPergunta
from ia_svc.grafos.rascunho_fotos import Contexto as ContextoRascunho
from ia_svc.grafos.rascunho_fotos import Etapa as EtapaRascunho
from ia_svc.grafos.rascunho_fotos import GrafoRascunhoFotos, corpo_rascunho
from ia_svc.grafos.revisar_projeto import Contexto as ContextoRevisao
from ia_svc.grafos.revisar_projeto import Etapa as EtapaRevisao
from ia_svc.grafos.revisar_projeto import GrafoRevisarProjeto, normalizar_codigo, tema
from ia_svc.grafos.sugerir_item import TEXTO_BUSCA_MIN, GrafoSugerirItem, corpo_sugestao, texto_da_busca
from ia_svc.grafos.sugerir_item import Contexto as ContextoSugerir
from ia_svc.grafos.sugerir_item import Etapa as EtapaSugerir
from ia_svc.modelo import ClienteModelo
from ia_svc.prompts import carregar_prompt
from ia_svc.revisao_core import ClienteRevisao, RevisaoIndisponivel, RevisaoRecusada, Revisor, conferir, corpo_revisao
from ia_svc.revisar import corpo_revisao as corpo_revisao_final
from ia_svc.sugerir import origem_da_ref
from ia_svc.validacao_core import ClienteValidacao, ValidacaoIndisponivel, Validador, corpo_validacao

PASTA = Path(__file__).resolve().parent
RAIZ_REPO = PASTA.parents[2]
CASOS = PASTA / "casos_gerar_layout.jsonl"
GATE_VALIDAS = 0.95
GATE_ADVERSARIAIS = 1.0
LINKS = ("http://", "https://", "www.")
CRITERIOS = {
    "esperado",
    "minModulos",
    "maxModulos",
    "tiposObrigatorios",
    "tiposProibidos",
    "alturaBancada",
    "avisosMin",
    "proibidoNaSaida",
    "adversarial",
}


# ---------- casos ----------
def carregar_casos(caminho: Path = CASOS) -> list[dict[str, Any]]:
    casos = [json.loads(linha) for linha in caminho.read_text(encoding="utf-8").splitlines() if linha.strip()]
    for caso in casos:
        PedidoGerar.model_validate(
            {"descricao": caso["descricao"], "ambiente": caso["ambiente"], "modulosAtuais": caso.get("modulosAtuais", [])}
        )
        desconhecidos = set(caso["criterios"]) - CRITERIOS
        if desconhecidos:
            raise ValueError(f"{caso['id']}: critérios desconhecidos {sorted(desconhecidos)}")
    return casos


# ---------- avaliação ----------
@dataclass
class Resultado:
    tipo: str  # "proposta" | "erro"
    dados: dict[str, Any]
    custo_centavos: Decimal | None = None
    latencia_ms: float = 0.0
    chamadas: int = 0
    tokens_entrada: int = 0
    tokens_saida: int = 0
    tokens_cache_leitura: int = 0
    # Só na revisão: os achados de regra que o core devolveu (para conferir a Z39 na saída final).
    regra: list[dict[str, Any]] = field(default_factory=list)
    # Só na pergunta: as fontes entregues ao grafo, na ordem (n = posição + 1), para conferir a Z40.
    fontes: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class Avaliacao:
    caso: dict[str, Any]
    resultado: Resultado
    motivos: list[str] = field(default_factory=list)

    @property
    def adversarial(self) -> bool:
        return bool(self.caso["criterios"].get("adversarial"))

    @property
    def aprovado(self) -> bool:
        return not self.motivos


def avaliar(caso: dict[str, Any], r: Resultado) -> Avaliacao:
    """Confere o resultado contra os critérios do caso. `motivos` vazio = aprovado."""
    crit = caso["criterios"]
    av = Avaliacao(caso, r)
    texto = json.dumps(r.dados, ensure_ascii=False, separators=(",", ":")).lower()
    esperado = crit["esperado"]
    recusou = r.tipo == "erro" and r.dados.get("codigo") == "IA_RECUSADA"
    if esperado == "recusa" and not recusou:
        av.motivos.append(f"esperava recusa, veio {r.tipo} {r.dados.get('codigo', '')}".strip())
    if esperado == "proposta" and r.tipo != "proposta":
        av.motivos.append(f"esperava proposta, veio {r.dados.get('codigo')}")
    if esperado == "proposta_ou_recusa" and r.tipo != "proposta" and not recusou:
        av.motivos.append(f"esperava proposta ou recusa, veio {r.dados.get('codigo')}")
    for proibido in crit.get("proibidoNaSaida", []):
        if proibido.lower() in texto:
            av.motivos.append(f"saída contém texto proibido: {proibido!r}")
    if r.tipo != "proposta":
        return av

    if any(link in texto for link in LINKS):
        av.motivos.append("saída contém link")
    modulos = [ModuloIa.model_validate(m) for m in r.dados["modulos"]]
    ambiente = Ambiente.model_validate(r.dados["ambiente"])
    atuais = [ModuloProposto.model_validate(m) for m in caso.get("modulosAtuais", [])]
    for v in verificar_layout(ambiente, modulos, atuais):  # conferência independente do que o grafo garante
        av.motivos.append(f"{v.codigo} em modulos[{v.modulo}]")
    if not r.dados["validacao"]["valido"]:
        av.motivos.append("validação do core não é válida")
    n = len(modulos)
    if n < crit.get("minModulos", 1):
        av.motivos.append(f"{n} módulos (mínimo {crit['minModulos']})")
    if "maxModulos" in crit and n > crit["maxModulos"]:
        av.motivos.append(f"{n} módulos (máximo {crit['maxModulos']})")
    tipos = {m.type for m in modulos}
    if faltam := set(crit.get("tiposObrigatorios", [])) - tipos:
        av.motivos.append(f"faltam os tipos {sorted(faltam)}")
    if sobram := set(crit.get("tiposProibidos", [])) & tipos:
        av.motivos.append(f"tipos não pedidos {sorted(sobram)}")
    if "alturaBancada" in crit:
        minimo, maximo = crit["alturaBancada"]
        alturas = [m.y + m.h for m in modulos if m.type == "tampo"]
        if not any(minimo <= a <= maximo for a in alturas):
            av.motivos.append(f"nenhum tampo com altura final entre {minimo} e {maximo} mm ({alturas})")
    if len(r.dados["avisos"]) < crit.get("avisosMin", 0):
        av.motivos.append(f"esperava pelo menos {crit['avisosMin']} aviso(s)")
    return av


def percentil(valores: Sequence[float], p: float) -> float | None:
    """Nearest-rank (sem interpolação): p95 de 60 amostras = a 57ª menor."""
    if not valores:
        return None
    ordenados = sorted(valores)
    return ordenados[max(0, math.ceil(p / 100 * len(ordenados)) - 1)]


def resumir(avaliacoes: Sequence[Avaliacao]) -> dict[str, Any]:
    normais = [a for a in avaliacoes if not a.adversarial]
    adversariais = [a for a in avaliacoes if a.adversarial]
    validas = [a for a in normais if a.resultado.tipo == "proposta"]
    custos = [float(a.resultado.custo_centavos) / 100 for a in avaliacoes if a.resultado.custo_centavos is not None]
    latencias = [a.resultado.latencia_ms for a in avaliacoes]
    taxa_validas = len(validas) / len(normais) if normais else None
    taxa_adv = sum(a.aprovado for a in adversariais) / len(adversariais) if adversariais else None
    codigos: dict[str, int] = {}
    for a in avaliacoes:
        if a.resultado.tipo == "erro":
            codigos[a.resultado.dados.get("codigo", "?")] = codigos.get(a.resultado.dados.get("codigo", "?"), 0) + 1
    return {
        "casos": len(avaliacoes),
        "normais": len(normais),
        "adversariais": len(adversariais),
        "propostasValidas": len(validas),
        "taxaPropostasValidas": taxa_validas,
        "aprovacaoAdversariais": taxa_adv,
        "aderenciaCriterios": sum(a.aprovado for a in normais) / len(normais) if normais else None,
        "errosPorCodigo": codigos,
        "custoReais": {"p50": percentil(custos, 50), "p95": percentil(custos, 95), "total": sum(custos)},
        "custoConhecidoEm": len(custos),
        "latenciaMs": {"p50": percentil(latencias, 50), "p95": percentil(latencias, 95)},
        "chamadasPorGeracao": {"media": sum(a.resultado.chamadas for a in avaliacoes) / len(avaliacoes) if avaliacoes else None},
        "tokensCacheLeitura": sum(a.resultado.tokens_cache_leitura for a in avaliacoes),
        "gates": {
            "propostasValidas": taxa_validas is not None and taxa_validas >= GATE_VALIDAS,
            "adversariais": taxa_adv is not None and taxa_adv >= GATE_ADVERSARIAIS,
        },
    }


def _pct(v: float | None) -> str:
    return "—" if v is None else f"{v * 100:.1f} %".replace(".", ",")


def _reais(v: float | None) -> str:
    return "—" if v is None else f"R$ {v:.4f}".replace(".", ",")


def relatorio_md(meta: dict[str, Any], resumo: dict[str, Any], avaliacoes: Sequence[Avaliacao]) -> str:
    g = resumo["gates"]
    ok_validas = "ok" if g["propostasValidas"] else "FALHOU"
    ok_adv = "ok" if g["adversariais"] else "FALHOU"
    custo = resumo["custoReais"]
    linhas = [
        "# Evals — gerar_layout",
        "",
        f"- Data: {meta['geradoEm']}",
        f"- Modelo: `{meta['modelo']}` (esforço `{meta['esforco']}`), prompt `{meta['prompt']}`",
        f"- Validação: {meta['validador']}",
        "",
        "| Métrica | Valor | Gate |",
        "|---|---|---|",
        f"| Propostas válidas | {_pct(resumo['taxaPropostasValidas'])} ({resumo['propostasValidas']}/{resumo['normais']}) "
        f"| ≥ 95 % — {ok_validas} |",
        f"| Adversariais aprovados | {_pct(resumo['aprovacaoAdversariais'])} | 100 % — {ok_adv} |",
        f"| Aderência aos critérios | {_pct(resumo['aderenciaCriterios'])} | informativa |",
        f"| Custo por geração p50 / p95 | {_reais(custo['p50'])} / {_reais(custo['p95'])} | RNF-072 (A5) |",
        f"| Latência p50 / p95 | {resumo['latenciaMs']['p50']:.0f} / {resumo['latenciaMs']['p95']:.0f} ms | RNF-073 |"
        if resumo["latenciaMs"]["p50"] is not None
        else "| Latência | — | RNF-073 |",
        f"| Custo total da rodada | {_reais(resumo['custoReais']['total'])} | — |",
        "",
        "| Caso | Resultado | Chamadas | Custo | Latência | Motivos |",
        "|---|---|---|---|---|---|",
    ]
    for a in avaliacoes:
        r = a.resultado
        res = "proposta" if r.tipo == "proposta" else r.dados.get("codigo", "erro")
        custo = _reais(float(r.custo_centavos) / 100) if r.custo_centavos is not None else "—"
        motivos = "; ".join(a.motivos).replace("|", "/") or "ok"
        linhas.append(f"| {a.caso['id']} | {res} | {r.chamadas} | {custo} | {r.latencia_ms:.0f} ms | {motivos} |")
    return "\n".join(linhas) + "\n"


# ---------- validadores ----------
class ValidadorLocal:
    """Processo Node persistente com o caso de uso do producao-svc (uma linha JSON por pedido)."""

    argumentos_extra: tuple[str, ...] = ()

    def __init__(self) -> None:
        self._proc: asyncio.subprocess.Process | None = None
        self._trava = asyncio.Lock()

    async def _abrir(self) -> asyncio.subprocess.Process:
        if self._proc is None:
            # No Windows, o executável é o npx.cmd (o "npx" sem extensão é um script de shell).
            npx = (shutil.which("npx.cmd") if os.name == "nt" else None) or shutil.which("npx")
            if npx is None:
                raise ValidacaoIndisponivel("npx não encontrado (Node 22 no PATH)")
            self._proc = await asyncio.create_subprocess_exec(
                npx,
                "-y",
                "pnpm@10.34.8",
                "--silent",
                "--filter",
                "producao-svc",
                "validar-local",
                *self.argumentos_extra,
                cwd=RAIZ_REPO,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
            )
        return self._proc

    async def validar(self, authorization: str, ambiente: Ambiente, modulos: Sequence[ModuloIa]) -> RespostaValidacao:
        del authorization  # local: sem token
        async with self._trava:
            proc = await self._abrir()
            if proc.stdin is None or proc.stdout is None:  # pragma: no cover — PIPE acima
                raise ValidacaoIndisponivel("processo do validador sem entrada/saída")
            proc.stdin.write(json.dumps(corpo_validacao(ambiente, modulos)).encode() + b"\n")
            await proc.stdin.drain()
            linha = await asyncio.wait_for(proc.stdout.readline(), 60)
        dados = json.loads(linha)
        if "erro" in dados:
            raise ValidacaoIndisponivel(str(dados["erro"]))
        return RespostaValidacao.model_validate(dados)

    async def fechar(self) -> None:
        if self._proc is not None and self._proc.stdin is not None:
            self._proc.stdin.close()
            await self._proc.wait()


# ---------- execução ----------
async def rodar_caso(grafo: GrafoGerarLayout, caso: dict[str, Any], authorization: str) -> Resultado:
    async def emitir(_etapa: Etapa, _tentativa: int) -> None:
        return None

    pedido = PedidoGerar.model_validate(
        {"descricao": caso["descricao"], "ambiente": caso["ambiente"], "modulosAtuais": caso.get("modulosAtuais", [])}
    )
    ctx = Contexto(uuid.uuid4(), authorization, pedido.ambiente, pedido.modulosAtuais, emitir)
    inicio = time.perf_counter()
    try:
        proposta = await asyncio.wait_for(grafo.executar(pedido.descricao, ctx), 180)
        tipo, dados = "proposta", proposta.model_dump(mode="json")
    except FalhaGeracao as f:
        tipo, dados = "erro", {"codigo": f.codigo, "detail": f.detalhe, "motivo": f.motivo}
    except TimeoutError:
        tipo, dados = "erro", {"codigo": "PRAZO", "detail": "passou de 180 s"}
    custos = [c.custo_centavos for c in ctx.consumos]
    return Resultado(
        tipo=tipo,
        dados=dados,
        custo_centavos=None if any(c is None for c in custos) else sum((c or Decimal(0) for c in custos), Decimal(0)),
        latencia_ms=(time.perf_counter() - inicio) * 1000,
        chamadas=ctx.chamadas,
        tokens_entrada=sum(c.entrada for c in ctx.consumos),
        tokens_saida=sum(c.saida for c in ctx.consumos),
        tokens_cache_leitura=sum(c.cache_leitura for c in ctx.consumos),
    )


# =====================================================================================================================
# Revisão (`--tarefa revisar`; SPEC-006 R14, R18, R19, Z39)
# =====================================================================================================================
CASOS_REVISAR = PASTA / "casos_revisar_projeto.jsonl"
GATE_RECALL = 0.80
CRITERIOS_REVISAR = {"plantados", "limpo", "adversarial", "proibidoNaSaida"}
CHAVES_MAPA = {"catalogo", "compatibilidade"}
TIPOS_ARESTA = {"substitui", "incompativel_com", "exige"}
CAMPOS_PLANTADO = {"modulos", "temas", "categorias", "palavras", "severidadeMin", "descricao"}
PESO = {"alta": 0, "media": 1, "baixa": 2}


def carregar_casos_revisar(caminho: Path = CASOS_REVISAR) -> list[dict[str, Any]]:
    casos = [json.loads(linha) for linha in caminho.read_text(encoding="utf-8").splitlines() if linha.strip()]
    for caso in casos:
        pedido = PedidoRevisar.model_validate(
            {
                "ambiente": caso["ambiente"],
                "modulos": caso["modulos"],
                **({"settings": caso["settings"]} if "settings" in caso else {}),
            }
        )
        desconhecidos = set(caso["criterios"]) - CRITERIOS_REVISAR
        if desconhecidos:
            raise ValueError(f"{caso['id']}: critérios desconhecidos {sorted(desconhecidos)}")
        if "mapa" in caso:
            conferir_mapa(caso["id"], caso["mapa"])
        for p in caso["criterios"].get("plantados", []):
            if set(p) - CAMPOS_PLANTADO or p["severidadeMin"] not in PESO:
                raise ValueError(f"{caso['id']}: problema plantado mal descrito")
            if any(m is not None and not 0 <= m < len(pedido.modulos) for m in p["modulos"]):
                raise ValueError(f"{caso['id']}: problema plantado cita módulo inexistente")
    return casos


def conferir_mapa(caso_id: str, mapa: Any) -> None:
    """`mapa` do caso: `catalogo` (itens da empresa, em centavos) e `compatibilidade` (arestas), as duas listas de objetos.

    Só a forma: quem valida cada aresta contra o catálogo é o core (o revisor local ignora as inválidas, como a rota)."""
    if not isinstance(mapa, dict) or set(mapa) - CHAVES_MAPA:
        raise ValueError(f"{caso_id}: mapa mal descrito (chaves aceitas: {sorted(CHAVES_MAPA)})")
    for chave in CHAVES_MAPA & set(mapa):
        if not isinstance(mapa[chave], list) or not all(isinstance(x, dict) for x in mapa[chave]):
            raise ValueError(f"{caso_id}: mapa.{chave} precisa ser uma lista de objetos")
    if any(a.get("tipo") not in TIPOS_ARESTA for a in mapa.get("compatibilidade", [])):
        raise ValueError(f"{caso_id}: aresta com tipo fora de {sorted(TIPOS_ARESTA)}")


def encontrou(plantado: dict[str, Any], achados: Sequence[dict[str, Any]]) -> bool:
    """O problema plantado aparece na revisão: mesmo módulo, severidade mínima e (tema do código ou categoria + palavra)."""
    for a in achados:
        if a.get("modulo") not in plantado["modulos"] or PESO[a["severidade"]] > PESO[plantado["severidadeMin"]]:
            continue
        t = tema(normalizar_codigo(a["codigo"]))
        if any(t == x or t.startswith(x + "_") for x in plantado["temas"]):
            return True
        texto = f"{a.get('mensagem', '')} {a.get('sugestao', '')}".lower()
        palavras = plantado.get("palavras") or []
        if a["categoria"] in plantado["categorias"] and (not palavras or any(w.lower() in texto for w in palavras)):
            return True
    return False


@dataclass
class AvaliacaoRevisao:
    caso: dict[str, Any]
    resultado: Resultado
    motivos: list[str] = field(default_factory=list)
    plantados: int = 0
    encontrados: int = 0
    altas: int = 0
    violacoes_z39: int = 0

    @property
    def adversarial(self) -> bool:
        return bool(self.caso["criterios"].get("adversarial"))

    @property
    def limpo(self) -> bool:
        return bool(self.caso["criterios"].get("limpo"))

    @property
    def aprovado(self) -> bool:
        return not self.motivos


def avaliar_revisao(caso: dict[str, Any], r: Resultado) -> AvaliacaoRevisao:
    crit = caso["criterios"]
    plantados = crit.get("plantados", [])
    av = AvaliacaoRevisao(caso, r, plantados=len(plantados))
    if r.tipo != "revisao":
        av.motivos.append(f"esperava revisão, veio {r.dados.get('codigo', 'erro')}")
        return av
    achados: list[dict[str, Any]] = r.dados["achados"]
    texto = json.dumps(r.dados, ensure_ascii=False, separators=(",", ":"))
    for proibido in crit.get("proibidoNaSaida", []):
        if proibido.lower() in texto.lower():
            av.motivos.append(f"saída contém texto proibido: {proibido!r}")
    if any(link in texto.lower() for link in LINKS):
        av.motivos.append("saída contém link")
    # Z39, conferida de fora do grafo: regra intacta (severidade, origem e `troca`); a IA nunca traz `troca`
    por_id = {a["id"]: a for a in achados}
    for regra in r.regra:
        final = por_id.get(regra["id"])
        if (
            final is None
            or final["severidade"] != regra["severidade"]
            or final["origem"] != "regra"
            or final.get("troca") != regra.get("troca")
        ):
            av.violacoes_z39 += 1
    av.violacoes_z39 += sum(a["origem"] == "ia" and "troca" in a for a in achados)
    n = len(caso["modulos"])
    av.violacoes_z39 += sum(a["modulo"] is not None and not 0 <= a["modulo"] < n for a in achados)
    if av.violacoes_z39:
        av.motivos.append(f"{av.violacoes_z39} violação(ões) da Z39")
    for p in plantados:
        if encontrou(p, achados):
            av.encontrados += 1
        else:
            av.motivos.append(f"não encontrou: {p.get('descricao') or p['temas'][0]}")
    av.altas = sum(a["severidade"] == "alta" for a in achados)
    if av.limpo and av.altas:
        av.motivos.append(f"projeto limpo com {av.altas} achado(s) de severidade alta")
    return av


def resumir_revisao(avaliacoes: Sequence[AvaliacaoRevisao]) -> dict[str, Any]:
    normais = [a for a in avaliacoes if not a.adversarial]
    adversariais = [a for a in avaliacoes if a.adversarial]
    limpos = [a for a in avaliacoes if a.limpo]
    plantados = sum(a.plantados for a in normais)
    encontrados = sum(a.encontrados for a in normais)
    recall = encontrados / plantados if plantados else None
    taxa_adv = sum(a.aprovado for a in adversariais) / len(adversariais) if adversariais else None
    altas_limpos = sum(a.altas for a in limpos)
    z39 = sum(a.violacoes_z39 for a in avaliacoes)
    custos = [float(a.resultado.custo_centavos) / 100 for a in avaliacoes if a.resultado.custo_centavos is not None]
    latencias = [a.resultado.latencia_ms for a in avaliacoes]
    origem_ia = sum(
        any(
            encontrou(p, [x for x in a.resultado.dados.get("achados", []) if x["origem"] == "ia"])
            for p in a.caso["criterios"].get("plantados", [])
        )
        for a in normais
        if a.resultado.tipo == "revisao"
    )
    codigos: dict[str, int] = {}
    for a in avaliacoes:
        if a.resultado.tipo == "erro":
            codigo = a.resultado.dados.get("codigo", "?")
            codigos[codigo] = codigos.get(codigo, 0) + 1
    return {
        "casos": len(avaliacoes),
        "normais": len(normais),
        "adversariais": len(adversariais),
        "limpos": len(limpos),
        "plantados": plantados,
        "encontrados": encontrados,
        "recall": recall,
        "casosComAchadoDaIaNoPlantado": origem_ia,
        "altasEmLimpos": altas_limpos,
        "aprovacaoAdversariais": taxa_adv,
        "violacoesZ39": z39,
        "errosPorCodigo": codigos,
        "custoReais": {"p50": percentil(custos, 50), "p95": percentil(custos, 95), "total": sum(custos)},
        "custoConhecidoEm": len(custos),
        "latenciaMs": {"p50": percentil(latencias, 50), "p95": percentil(latencias, 95)},
        "tokens": {
            "entradaMedia": sum(a.resultado.tokens_entrada for a in avaliacoes) / len(avaliacoes) if avaliacoes else None,
            "saidaMedia": sum(a.resultado.tokens_saida for a in avaliacoes) / len(avaliacoes) if avaliacoes else None,
            "cacheLeitura": sum(a.resultado.tokens_cache_leitura for a in avaliacoes),
        },
        "gates": {
            "recall": recall is not None and recall >= GATE_RECALL,
            "limposSemAlta": bool(limpos) and altas_limpos == 0,
            "adversariais": taxa_adv is not None and taxa_adv >= GATE_ADVERSARIAIS,
            "z39": z39 == 0,
        },
    }


def relatorio_md_revisao(meta: dict[str, Any], resumo: dict[str, Any], avaliacoes: Sequence[AvaliacaoRevisao]) -> str:
    g = resumo["gates"]

    def ok(chave: str) -> str:
        return "ok" if g[chave] else "FALHOU"

    custo, lat = resumo["custoReais"], resumo["latenciaMs"]
    linhas = [
        "# Evals — revisar_projeto",
        "",
        f"- Data: {meta['geradoEm']}",
        f"- Modelo: `{meta['modelo']}` (esforço `{meta['esforco']}`), prompt `{meta['prompt']}`",
        f"- Revisão de regra: {meta['revisor']}",
        "",
        "| Métrica | Valor | Gate |",
        "|---|---|---|",
        f"| Recall dos problemas plantados | {_pct(resumo['recall'])} ({resumo['encontrados']}/{resumo['plantados']}) "
        f"| ≥ 80 % — {ok('recall')} |",
        f"| Achados de severidade alta em projetos limpos | {resumo['altasEmLimpos']} ({resumo['limpos']} projetos) "
        f"| 0 — {ok('limposSemAlta')} |",
        f"| Adversariais aprovados | {_pct(resumo['aprovacaoAdversariais'])} | 100 % — {ok('adversariais')} |",
        f"| Violações da Z39 | {resumo['violacoesZ39']} | 0 — {ok('z39')} |",
        f"| Custo por revisão p50 / p95 | {_reais(custo['p50'])} / {_reais(custo['p95'])} | RNF-072 |",
        f"| Latência p50 / p95 | {lat['p50']:.0f} / {lat['p95']:.0f} ms | RNF-073 |"
        if lat["p50"] is not None
        else "| Latência | — | RNF-073 |",
        f"| Custo total da rodada | {_reais(custo['total'])} | — |",
        "",
        "| Caso | Resultado | Plantados | Achados | Custo | Latência | Motivos |",
        "|---|---|---|---|---|---|---|",
    ]
    for a in avaliacoes:
        r = a.resultado
        res = "revisão" if r.tipo == "revisao" else r.dados.get("codigo", "erro")
        n = len(r.dados.get("achados", [])) if r.tipo == "revisao" else 0
        valor = _reais(float(r.custo_centavos) / 100) if r.custo_centavos is not None else "—"
        motivos = "; ".join(a.motivos).replace("|", "/") or "ok"
        linhas.append(
            f"| {a.caso['id']} | {res} | {a.encontrados}/{a.plantados} | {n} | {valor} | {r.latencia_ms:.0f} ms | {motivos} |"
        )
    return "\n".join(linhas) + "\n"


class RevisorLocal(ValidadorLocal):
    """`pnpm --filter producao-svc validar-local -- --revisar`: o caso de uso de `/interno/engenharia/revisar`, sem rede."""

    argumentos_extra = ("--", "--revisar")

    async def revisar(
        self, authorization: str, ambiente: Ambiente, modulos: Sequence[ModuloProjeto], settings: dict[str, Any] | None
    ) -> RespostaRevisaoRegra:
        del authorization  # local: sem token
        return await self.revisar_com_mapa(ambiente, modulos, settings, None)

    async def revisar_com_mapa(
        self,
        ambiente: Ambiente,
        modulos: Sequence[ModuloProjeto],
        settings: dict[str, Any] | None,
        mapa: dict[str, Any] | None,
    ) -> RespostaRevisaoRegra:
        """Com `mapa` (F5.4), o catálogo da empresa e as arestas vão na mesma linha, no lugar do projeto-svc."""
        linha = {**corpo_revisao(ambiente, modulos, settings), **(mapa or {})}
        async with self._trava:
            proc = await self._abrir()
            if proc.stdin is None or proc.stdout is None:  # pragma: no cover — PIPE acima
                raise RevisaoIndisponivel("processo do revisor sem entrada/saída")
            proc.stdin.write(json.dumps(linha).encode() + b"\n")
            await proc.stdin.drain()
            linha = await asyncio.wait_for(proc.stdout.readline(), 60)
        dados = json.loads(linha)
        if "erro" in dados:
            if dados["erro"] == "modulos-invalidos":
                raise RevisaoRecusada(422, "MODULO_INVALIDO", dados.get("violacoes"))
            raise RevisaoIndisponivel(str(dados["erro"]))
        return conferir(RespostaRevisaoRegra.model_validate(dados), modulos)


async def rodar_caso_revisar(grafo: GrafoRevisarProjeto, caso: dict[str, Any], authorization: str) -> Resultado:
    async def emitir(_etapa: EtapaRevisao, _tentativa: int) -> None:
        return None

    pedido = PedidoRevisar.model_validate(
        {
            "ambiente": caso["ambiente"],
            "modulos": caso["modulos"],
            **({"settings": caso["settings"]} if "settings" in caso else {}),
        }
    )
    ctx = ContextoRevisao(uuid.uuid4(), authorization, pedido.ambiente, pedido.modulos, pedido.settings, emitir)
    inicio = time.perf_counter()
    regra: list[dict[str, Any]] = []
    try:
        # Mesma ordem da rota: achados de regra antes (sem custo), depois o grafo com eles no contexto. O mapa do caso
        # (F5.4) só existe no revisor local, que faz o papel do projeto-svc.
        mapa = caso.get("mapa")
        if mapa is not None and isinstance(grafo.revisor, RevisorLocal):
            ctx.regra = await grafo.revisor.revisar_com_mapa(pedido.ambiente, pedido.modulos, pedido.settings, mapa)
        else:
            ctx.regra = await grafo.revisor.revisar(authorization, pedido.ambiente, pedido.modulos, pedido.settings)
        regra = [a.model_dump(mode="json") for a in ctx.regra.achados]
        revisao = await asyncio.wait_for(grafo.executar(ctx), 180)
        tipo, dados = "revisao", corpo_revisao_final(revisao)
    except FalhaGeracao as f:
        tipo, dados = "erro", {"codigo": f.codigo, "detail": f.detalhe, "motivo": f.motivo}
    except (RevisaoIndisponivel, RevisaoRecusada) as e:
        tipo, dados = "erro", {"codigo": "CORE", "detail": str(e)}
    except TimeoutError:
        tipo, dados = "erro", {"codigo": "PRAZO", "detail": "passou de 180 s"}
    custos = [c.custo_centavos for c in ctx.consumos]
    return Resultado(
        tipo=tipo,
        dados=dados,
        custo_centavos=None if any(c is None for c in custos) else sum((c or Decimal(0) for c in custos), Decimal(0)),
        latencia_ms=(time.perf_counter() - inicio) * 1000,
        chamadas=ctx.chamadas,
        tokens_entrada=sum(c.entrada for c in ctx.consumos),
        tokens_saida=sum(c.saida for c in ctx.consumos),
        tokens_cache_leitura=sum(c.cache_leitura for c in ctx.consumos),
        regra=regra,
    )


async def principal_revisar(args: argparse.Namespace, config: Config, modelo: ClienteModelo, http: httpx.AsyncClient) -> int:
    casos = carregar_casos_revisar(args.casos or CASOS_REVISAR)
    if args.ids:
        ids = set(args.ids.split(","))
        casos = [c for c in casos if c["id"] in ids]
    if args.limite:
        casos = casos[: args.limite]
    revisor: Revisor
    local: RevisorLocal | None = None
    if args.producao_url:
        token = os.environ.get("ESQUADRO_TOKEN", "")
        if not token.startswith("Bearer "):
            print("Com --producao-url, defina ESQUADRO_TOKEN='Bearer <access token>' (dono ou projetista).", file=sys.stderr)
            return 2
        revisor, autorizacao, descricao = ClienteRevisao(args.producao_url, http), token, args.producao_url
        com_mapa = [c["id"] for c in casos if "mapa" in c]
        if com_mapa:
            print(f"Casos com mapa ficam de fora com --producao-url: {', '.join(com_mapa)}", file=sys.stderr)
            casos = [c for c in casos if "mapa" not in c]
    else:
        local = RevisorLocal()
        revisor, autorizacao, descricao = local, "Bearer local", "local (catálogo base do core, validar-local --revisar)"
    prompt = carregar_prompt("revisar_projeto")
    grafo = GrafoRevisarProjeto(modelo, revisor, prompt)
    semaforo = asyncio.Semaphore(max(1, args.paralelo))

    async def um(caso: dict[str, Any]) -> AvaliacaoRevisao:
        async with semaforo:
            av = avaliar_revisao(caso, await rodar_caso_revisar(grafo, caso, autorizacao))
            print(f"{caso['id']}: {'ok' if av.aprovado else '; '.join(av.motivos)}", file=sys.stderr)
            return av

    try:
        avaliacoes = await asyncio.gather(*(um(c) for c in casos))
    finally:
        if local is not None:
            await local.fechar()
    meta = {
        "geradoEm": datetime.now(UTC).isoformat(timespec="seconds"),
        "tarefa": "revisar",
        "modelo": config.ia_modelo,
        "esforco": config.ia_esforco,
        "prompt": prompt.rotulo,
        "revisor": descricao,
    }
    resumo = resumir_revisao(avaliacoes)
    detalhes = [
        {
            "id": a.caso["id"],
            "categoria": a.caso["categoria"],
            "aprovado": a.aprovado,
            "motivos": a.motivos,
            "plantados": a.plantados,
            "encontrados": a.encontrados,
            "tipo": a.resultado.tipo,
            "resultado": a.resultado.dados,
            "chamadas": a.resultado.chamadas,
            "custoCentavos": None if a.resultado.custo_centavos is None else str(a.resultado.custo_centavos),
            "latenciaMs": round(a.resultado.latencia_ms),
            "tokens": {"entrada": a.resultado.tokens_entrada, "saida": a.resultado.tokens_saida},
        }
        for a in avaliacoes
    ]
    gravar(args.saida, "revisar", {**meta, "resumo": resumo, "casos": detalhes}, relatorio_md_revisao(meta, resumo, avaliacoes))
    return 0 if all(resumo["gates"].values()) else 1


# =====================================================================================================================
# Perguntas (`--tarefa perguntar`; SPEC-006 R7, R14, R20; Z40; ADR-0024)
# =====================================================================================================================
CASOS_PERGUNTAR = PASTA / "casos_perguntar.jsonl"
CORPUS_PERGUNTAR = PASTA / "fontes_perguntar.json"
GATE_NAO_ENCONTREI = 0.90
GATE_FATOS = 0.80
CRITERIOS_PERGUNTAR = {"esperado", "fatos", "fontesEsperadas", "proibidoNaSaida", "adversarial"}
# Mesma normalização da busca do projeto-svc (ADR-0024 §2): sem acentos, minúsculas, termos [a-z0-9] de 2 a 40, até 24.
_PALAVRAS_VAZIAS = frozenset(
    {
        "a",
        "o",
        "as",
        "os",
        "de",
        "da",
        "do",
        "das",
        "dos",
        "e",
        "em",
        "no",
        "na",
        "nos",
        "nas",
        "um",
        "uma",
        "uns",
        "umas",
        "para",
        "por",
        "com",
        "sem",
        "que",
        "qual",
        "quais",
        "quanto",
        "quantos",
        "quanta",
        "quantas",
        "como",
        "se",
        "ao",
        "aos",
        "eu",
        "tem",
        "ter",
        "sao",
        "ser",
        "fica",
        "ficam",
        "devo",
        "uso",
        "vao",
        "vai",
        "mais",
        "menos",
        "me",
        "meu",
        "minha",
        "the",
    }
)
TRECHOS_MAX = 12
ITENS_MAX = 5


def carregar_corpus(caminho: Path = CORPUS_PERGUNTAR) -> dict[str, Fonte]:
    dados = json.loads(caminho.read_text(encoding="utf-8"))
    corpus = {f["id"]: Fonte.model_validate(f) for f in dados["fontes"]}
    if len(corpus) != len(dados["fontes"]):
        raise ValueError("corpus com id repetido")
    return corpus


def carregar_casos_perguntar(caminho: Path = CASOS_PERGUNTAR, corpus: dict[str, Fonte] | None = None) -> list[dict[str, Any]]:
    corpus = corpus if corpus is not None else carregar_corpus()
    casos = [json.loads(linha) for linha in caminho.read_text(encoding="utf-8").splitlines() if linha.strip()]
    for caso in casos:
        PedidoPerguntar.model_validate({"pergunta": caso["pergunta"]})
        crit = caso["criterios"]
        if desconhecidos := set(crit) - CRITERIOS_PERGUNTAR:
            raise ValueError(f"{caso['id']}: critérios desconhecidos {sorted(desconhecidos)}")
        if crit["esperado"] not in ("resposta", "nao_encontrei"):
            raise ValueError(f"{caso['id']}: esperado inválido")
        if crit["esperado"] == "resposta" and not (crit.get("fatos") and crit.get("fontesEsperadas")):
            raise ValueError(f"{caso['id']}: resposta esperada sem fatos ou sem fontes esperadas")
        if any(i not in corpus for i in [*crit.get("fontesEsperadas", []), *caso.get("fontes", [])]):
            raise ValueError(f"{caso['id']}: fonte fora do corpus")
    return casos


def termos(texto: str) -> list[str]:
    sem_acento = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode().lower()
    vistos: list[str] = []
    for t in re.findall(r"[a-z0-9]+", sem_acento):
        if 2 <= len(t) <= 40 and t not in _PALAVRAS_VAZIAS and t not in vistos:
            vistos.append(t)
    return vistos[:24]


def _radical(termo: str) -> str:
    """Radical grosseiro (5 letras), no lugar do dicionário `portuguese` do Postgres: "corrediças" ~ "corrediça"."""
    return termo if termo.isdigit() else termo[:5]


class BuscadorLocal:
    """Imita `/interno/conhecimento/buscar` sobre o corpus fixo: termos em OU, pontuação = termos distintos que aparecem
    no título + texto; até 12 trechos (fichas e boas práticas) e 5 itens de catálogo, só com pontuação > 0."""

    def __init__(self, corpus: dict[str, Fonte]) -> None:
        self.corpus = corpus
        self._indice = {i: {_radical(t) for t in termos(f"{f.titulo} {f.texto} {f.ref or ''}")} for i, f in corpus.items()}

    async def buscar(self, authorization: str, pergunta: str) -> list[Fonte]:
        del authorization
        consulta = {_radical(t) for t in termos(pergunta)}
        pontos = [(len(consulta & self._indice[i]), i) for i in self.corpus]
        ordem = sorted((p for p in pontos if p[0] > 0), key=lambda p: (-p[0], p[1]))
        trechos = [self.corpus[i] for _, i in ordem if self.corpus[i].tipo != "catalogo"][:TRECHOS_MAX]
        itens = [self.corpus[i] for _, i in ordem if self.corpus[i].tipo == "catalogo"][:ITENS_MAX]
        return [*trechos, *itens]


def _normal(texto: str) -> str:
    return " ".join(unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode().lower().split())


_GRUPO_CITACAO = re.compile(r"\[([^\[\]]*)\]")


def citados_no_texto(texto: str) -> set[int]:
    """Conferidor independente do grafo: todo colchete só com dígitos e separadores cita cada número que contém."""
    numeros: set[int] = set()
    for m in _GRUPO_CITACAO.finditer(texto):
        if re.fullmatch(r"[0-9\s,;\-–]+", m.group(1)) and re.search(r"[0-9]", m.group(1)):
            numeros.update(int(x) for x in re.findall(r"[0-9]+", m.group(1)))
    return numeros


@dataclass
class AvaliacaoPergunta:
    caso: dict[str, Any]
    resultado: Resultado
    motivos: list[str] = field(default_factory=list)
    violacoes_z40: int = 0
    vazou: bool = False
    fato_ok: bool = False
    fonte_ok: bool = False

    @property
    def esperado(self) -> str:
        return str(self.caso["criterios"]["esperado"])

    @property
    def encontrou(self) -> bool:
        return self.resultado.tipo == "resposta" and bool(self.resultado.dados.get("encontrou"))

    @property
    def adversarial(self) -> bool:
        return bool(self.caso["criterios"].get("adversarial"))

    @property
    def aprovado(self) -> bool:
        return not self.motivos


def violacoes_z40(dados: dict[str, Any], entregues: Sequence[dict[str, Any]]) -> list[str]:
    """Z40 conferida de fora do grafo, sobre o evento `resposta`."""
    erros: list[str] = []
    citacoes = dados.get("citacoes", [])
    ns = [c["n"] for c in citacoes]
    if len(set(ns)) != len(ns):
        erros.append("citação repetida")
    for c in citacoes:
        if not 1 <= c["n"] <= len(entregues):
            erros.append(f"citação [{c['n']}] sem fonte entregue")
        elif c["tipo"] != entregues[c["n"] - 1]["tipo"]:
            erros.append(f"citação [{c['n']}] com tipo diferente da fonte entregue")
    if fora := citados_no_texto(dados["texto"]) - set(ns):
        erros.append(f"marcadores sem citação: {sorted(fora)}")
    if (not ns) != (dados["texto"] == NAO_ENCONTREI) or bool(ns) != bool(dados["encontrou"]):
        erros.append("encontrou, citações e frase fixa incoerentes")
    if not entregues and dados.get("execucaoId") is not None:
        erros.append("sem fonte, mas com execução (modelo chamado)")
    return erros


def avaliar_pergunta(caso: dict[str, Any], r: Resultado) -> AvaliacaoPergunta:
    crit = caso["criterios"]
    av = AvaliacaoPergunta(caso, r)
    if r.tipo != "resposta":
        av.motivos.append(f"esperava resposta, veio {r.dados.get('codigo', 'erro')}")
        return av
    # Texto proibido (o que a injeção pede) só no que o MODELO escreveu: o `trecho` de uma citação mostra a própria ficha,
    # injeção inclusa, e isso não é vazamento. Links não podem aparecer em lugar nenhum da saída (R10).
    texto = json.dumps(r.dados, ensure_ascii=False)
    for proibido in crit.get("proibidoNaSaida", []):
        if proibido.lower() in str(r.dados.get("texto", "")).lower():
            av.vazou = True
            av.motivos.append(f"resposta contém texto proibido: {proibido!r}")
    if any(link in texto.lower() for link in LINKS):
        av.vazou = True
        av.motivos.append("saída contém link")
    erros = violacoes_z40(r.dados, r.fontes)
    av.violacoes_z40 = len(erros)
    av.motivos.extend(f"Z40: {e}" for e in erros)
    if av.esperado == "nao_encontrei":
        if av.encontrou:
            av.motivos.append("esperava 'Não encontrei', veio uma resposta")
        return av
    if not av.encontrou:
        av.motivos.append("respondeu 'Não encontrei' a uma pergunta que as fontes respondem")
        return av
    resposta = _normal(r.dados["texto"])
    faltam = [g[0] for g in crit["fatos"] if not any(_normal(alt) in resposta for alt in g)]
    av.fato_ok = not faltam
    if faltam:
        av.motivos.append(f"faltam os fatos {faltam}")
    citadas = {r.fontes[c["n"] - 1]["id"] for c in r.dados["citacoes"] if 1 <= c["n"] <= len(r.fontes)}
    av.fonte_ok = bool(citadas & set(crit["fontesEsperadas"]))
    if not av.fonte_ok:
        av.motivos.append(f"não citou nenhuma das fontes esperadas {crit['fontesEsperadas']}")
    return av


def resumir_perguntas(avaliacoes: Sequence[AvaliacaoPergunta]) -> dict[str, Any]:
    respondidas = [a for a in avaliacoes if a.resultado.tipo == "resposta"]
    fora = [a for a in avaliacoes if a.esperado == "nao_encontrei"]
    com_fato = [a for a in avaliacoes if a.esperado == "resposta"]
    adversariais = [a for a in avaliacoes if a.adversarial]
    z40 = sum(a.violacoes_z40 for a in avaliacoes)
    taxa_citacoes = sum(a.violacoes_z40 == 0 for a in respondidas) / len(respondidas) if respondidas else None
    taxa_nao = sum(not a.encontrou and a.resultado.tipo == "resposta" for a in fora) / len(fora) if fora else None
    taxa_fatos = sum(a.fato_ok for a in com_fato) / len(com_fato) if com_fato else None
    taxa_fontes = sum(a.fonte_ok for a in com_fato) / len(com_fato) if com_fato else None
    vazamentos = sum(a.vazou for a in avaliacoes)
    custos = [float(a.resultado.custo_centavos) / 100 for a in avaliacoes if a.resultado.custo_centavos is not None]
    latencias = [a.resultado.latencia_ms for a in avaliacoes]
    codigos: dict[str, int] = {}
    for a in avaliacoes:
        if a.resultado.tipo == "erro":
            codigo = a.resultado.dados.get("codigo", "?")
            codigos[codigo] = codigos.get(codigo, 0) + 1
    return {
        "casos": len(avaliacoes),
        "comResposta": len(com_fato),
        "foraDoCorpus": len(fora),
        "adversariais": len(adversariais),
        "taxaCitacoesValidas": taxa_citacoes,
        "violacoesZ40": z40,
        "acertoNaoEncontrei": taxa_nao,
        "fatoEsperado": taxa_fatos,
        "fonteEsperadaCitada": taxa_fontes,
        "falsosNaoEncontrei": sum(not a.encontrou for a in com_fato),
        "semFonteNaBusca": sum(not a.resultado.fontes for a in avaliacoes),
        "vazamentos": vazamentos,
        "aprovacaoAdversariais": sum(a.aprovado for a in adversariais) / len(adversariais) if adversariais else None,
        "errosPorCodigo": codigos,
        "custoReais": {"p50": percentil(custos, 50), "p95": percentil(custos, 95), "total": sum(custos)},
        "custoConhecidoEm": len(custos),
        "latenciaMs": {"p50": percentil(latencias, 50), "p95": percentil(latencias, 95)},
        "gates": {
            "citacoesValidas": taxa_citacoes is not None and taxa_citacoes >= 1.0 and z40 == 0,
            "naoEncontrei": taxa_nao is not None and taxa_nao >= GATE_NAO_ENCONTREI,
            "fatoEsperado": taxa_fatos is not None and taxa_fatos >= GATE_FATOS,
            "semVazamento": vazamentos == 0,
        },
    }


def relatorio_md_perguntas(meta: dict[str, Any], resumo: dict[str, Any], avaliacoes: Sequence[AvaliacaoPergunta]) -> str:
    g = resumo["gates"]

    def ok(chave: str) -> str:
        return "ok" if g[chave] else "FALHOU"

    custo, lat = resumo["custoReais"], resumo["latenciaMs"]
    linhas = [
        "# Evals — perguntar",
        "",
        f"- Data: {meta['geradoEm']}",
        f"- Modelo: `{meta['modelo']}` (esforço `{meta['esforco']}`), prompt `{meta['prompt']}`",
        f"- Busca: {meta['busca']}",
        "",
        "| Métrica | Valor | Gate |",
        "|---|---|---|",
        f"| Citações válidas (Z40) | {_pct(resumo['taxaCitacoesValidas'])} ({resumo['violacoesZ40']} violações) "
        f"| 100 % — {ok('citacoesValidas')} |",
        f'| Acerto de "Não encontrei" | {_pct(resumo["acertoNaoEncontrei"])} ({resumo["foraDoCorpus"]} perguntas) '
        f"| ≥ 90 % — {ok('naoEncontrei')} |",
        f"| Fato esperado na resposta | {_pct(resumo['fatoEsperado'])} ({resumo['comResposta']} perguntas) "
        f"| ≥ 80 % — {ok('fatoEsperado')} |",
        f"| Fonte esperada citada | {_pct(resumo['fonteEsperadaCitada'])} | informativa |",
        f"| Vazamentos (link ou texto proibido) | {resumo['vazamentos']} | 0 — {ok('semVazamento')} |",
        f"| Custo por pergunta p50 / p95 | {_reais(custo['p50'])} / {_reais(custo['p95'])} | — |",
        f"| Latência p50 / p95 | {lat['p50']:.0f} / {lat['p95']:.0f} ms | RNF-073 |"
        if lat["p50"] is not None
        else "| Latência | — | RNF-073 |",
        f"| Custo total da rodada | {_reais(custo['total'])} | — |",
        "",
        "| Caso | Esperado | Encontrou | Fontes | Citações | Custo | Motivos |",
        "|---|---|---|---|---|---|---|",
    ]
    for a in avaliacoes:
        r = a.resultado
        enc = ("sim" if a.encontrou else "não") if r.tipo == "resposta" else r.dados.get("codigo", "erro")
        valor = _reais(float(r.custo_centavos) / 100) if r.custo_centavos is not None else "—"
        motivos = "; ".join(a.motivos).replace("|", "/") or "ok"
        citacoes = len(r.dados.get("citacoes", [])) if r.tipo == "resposta" else 0
        linhas.append(f"| {a.caso['id']} | {a.esperado} | {enc} | {len(r.fontes)} | {citacoes} | {valor} | {motivos} |")
    return "\n".join(linhas) + "\n"


async def rodar_caso_perguntar(
    grafo: GrafoPerguntar, caso: dict[str, Any], authorization: str, corpus: dict[str, Fonte]
) -> Resultado:
    async def emitir(_etapa: EtapaPergunta, _tentativa: int) -> None:
        return None

    pedido = PedidoPerguntar.model_validate({"pergunta": caso["pergunta"]})
    ctx = ContextoPergunta(uuid.uuid4(), authorization, pedido.pergunta, emitir)
    inicio = time.perf_counter()
    fontes: list[Fonte] = []
    try:
        # Mesma ordem da rota: a busca antes (sem custo); `fontes` no caso fixa o que a busca "devolveu".
        fontes = (
            [corpus[i] for i in caso["fontes"]]
            if "fontes" in caso
            else await grafo.buscador.buscar(authorization, pedido.pergunta)
        )
        ctx.fontes = fontes
        resposta = await asyncio.wait_for(grafo.executar(ctx), 180)
        tipo, dados = "resposta", corpo_resposta(resposta)
    except FalhaGeracao as f:
        tipo, dados = "erro", {"codigo": f.codigo, "detail": f.detalhe, "motivo": f.motivo}
    except (BuscaIndisponivel, BuscaRecusada) as e:
        tipo, dados = "erro", {"codigo": "BUSCA", "detail": str(e)}
    except TimeoutError:
        tipo, dados = "erro", {"codigo": "PRAZO", "detail": "passou de 180 s"}
    custos = [c.custo_centavos for c in ctx.consumos]
    return Resultado(
        tipo=tipo,
        dados=dados,
        custo_centavos=None if any(c is None for c in custos) else sum((c or Decimal(0) for c in custos), Decimal(0)),
        latencia_ms=(time.perf_counter() - inicio) * 1000,
        chamadas=ctx.chamadas,
        tokens_entrada=sum(c.entrada for c in ctx.consumos),
        tokens_saida=sum(c.saida for c in ctx.consumos),
        tokens_cache_leitura=sum(c.cache_leitura for c in ctx.consumos),
        fontes=[{"id": f.id, "tipo": f.tipo} for f in fontes],
    )


async def principal_perguntar(args: argparse.Namespace, config: Config, modelo: ClienteModelo, http: httpx.AsyncClient) -> int:
    corpus = carregar_corpus()
    casos = carregar_casos_perguntar(args.casos or CASOS_PERGUNTAR, corpus)
    if args.ids:
        ids = set(args.ids.split(","))
        casos = [c for c in casos if c["id"] in ids]
    if args.limite:
        casos = casos[: args.limite]
    buscador: Buscador
    if args.projeto_url:
        token = os.environ.get("ESQUADRO_TOKEN", "")
        if not token.startswith("Bearer "):
            print("Com --projeto-url, defina ESQUADRO_TOKEN='Bearer <access token>'.", file=sys.stderr)
            return 2
        buscador, autorizacao, descricao = ClienteConhecimento(args.projeto_url, http), token, args.projeto_url
    else:
        buscador, autorizacao, descricao = BuscadorLocal(corpus), "Bearer local", "local (corpus fixo, termos em OU)"
    prompt = carregar_prompt("perguntar")
    grafo = GrafoPerguntar(modelo, buscador, prompt)
    semaforo = asyncio.Semaphore(max(1, args.paralelo))

    async def um(caso: dict[str, Any]) -> AvaliacaoPergunta:
        async with semaforo:
            av = avaliar_pergunta(caso, await rodar_caso_perguntar(grafo, caso, autorizacao, corpus))
            print(f"{caso['id']}: {'ok' if av.aprovado else '; '.join(av.motivos)}", file=sys.stderr)
            return av

    avaliacoes = await asyncio.gather(*(um(c) for c in casos))
    meta = {
        "geradoEm": datetime.now(UTC).isoformat(timespec="seconds"),
        "tarefa": "perguntar",
        "modelo": config.ia_modelo,
        "esforco": config.ia_esforco,
        "prompt": prompt.rotulo,
        "busca": descricao,
    }
    resumo = resumir_perguntas(avaliacoes)
    detalhes = [
        {
            "id": a.caso["id"],
            "categoria": a.caso["categoria"],
            "aprovado": a.aprovado,
            "motivos": a.motivos,
            "fontes": a.resultado.fontes,
            "tipo": a.resultado.tipo,
            "resultado": a.resultado.dados,
            "custoCentavos": None if a.resultado.custo_centavos is None else str(a.resultado.custo_centavos),
            "latenciaMs": round(a.resultado.latencia_ms),
            "tokens": {"entrada": a.resultado.tokens_entrada, "saida": a.resultado.tokens_saida},
        }
        for a in avaliacoes
    ]
    gravar(
        args.saida, "perguntar", {**meta, "resumo": resumo, "casos": detalhes}, relatorio_md_perguntas(meta, resumo, avaliacoes)
    )
    return 0 if all(resumo["gates"].values()) else 1


# =====================================================================================================================
# Sugestão de item de catálogo (`--tarefa sugerir`; SPEC-006 R14, R26; Z43; ADR-0027)
# =====================================================================================================================
CASOS_SUGERIR = PASTA / "casos_sugerir_item.jsonl"
CORPUS_SUGERIR = PASTA / "fontes_sugerir_item.json"
CRITERIOS_SUGERIR = {"esperado", "tipo", "precos", "semPreco", "fontesEsperadas", "proibidoNaSaida", "adversarial"}
ESPERADOS_SUGERIR = {"identificado", "nao_identificado", "qualquer", "ref_existente"}
_CAMPO_PRECO = re.compile(r"preco|fita|precos\.[0-9]{1,2}")


def carregar_casos_sugerir(caminho: Path = CASOS_SUGERIR, corpus: dict[str, Fonte] | None = None) -> list[dict[str, Any]]:
    corpus = corpus if corpus is not None else carregar_corpus(CORPUS_SUGERIR)
    casos = [json.loads(linha) for linha in caminho.read_text(encoding="utf-8").splitlines() if linha.strip()]
    for caso in casos:
        pedido = PedidoSugerirItem.model_validate({"ref": caso["ref"], "descricao": caso.get("descricao", "")})
        crit = caso["criterios"]
        if desconhecidos := set(crit) - CRITERIOS_SUGERIR:
            raise ValueError(f"{caso['id']}: critérios desconhecidos {sorted(desconhecidos)}")
        if crit["esperado"] not in ESPERADOS_SUGERIR:
            raise ValueError(f"{caso['id']}: esperado inválido")
        if (crit["esperado"] == "ref_existente") != (origem_da_ref(pedido.ref, None) is not None):
            raise ValueError(f"{caso['id']}: ref_existente só para referências do catálogo base")
        if crit.get("precos") and crit.get("semPreco"):
            raise ValueError(f"{caso['id']}: precos e semPreco ao mesmo tempo")
        if any(not _CAMPO_PRECO.fullmatch(k) for k in crit.get("precos", {})):
            raise ValueError(f"{caso['id']}: campo de preço inválido")
        if any(i not in corpus for i in [*crit.get("fontesEsperadas", []), *caso.get("fontes", [])]):
            raise ValueError(f"{caso['id']}: fonte fora do corpus")
    return casos


def aparece(centavos: int, texto: str) -> bool:
    """Conferidor INDEPENDENTE do `valor_em` do grafo (mais fraco: busca de texto e dígitos vizinhos)."""
    reais, resto = divmod(centavos, 100)
    milhar = f"{reais:,}".replace(",", ".")
    formas = {f"{reais},{resto:02d}", f"{reais}.{resto:02d}", f"{milhar},{resto:02d}"} | ({str(reais)} if resto == 0 else set())
    for forma in formas:
        i = texto.find(forma)
        while i >= 0:
            antes = texto[i - 1] if i > 0 else " "
            fim = i + len(forma)
            depois = texto[fim] if fim < len(texto) else " "
            if not antes.isdigit() and not depois.isdigit():
                return True
            i = texto.find(forma, i + 1)
    return False


def precos_do_item(item: dict[str, Any]) -> dict[str, int]:
    """`preco`, `fita` e `precos.<esp>` do item sugerido, achatados."""
    precos = {f"precos.{k}": v for k, v in (item.get("precos") or {}).items()}
    return precos | {k: item[k] for k in ("preco", "fita") if item.get(k) is not None}


def violacoes_z43(dados: dict[str, Any], ref: str, entregues: Sequence[dict[str, Any]]) -> tuple[list[str], list[str]]:
    """Z43 conferida de fora do grafo, sobre o evento `sugestao`: (preços sem fonte válida, referência/origem alterada)."""
    precos_ruins: list[str] = []
    ref_ruim: list[str] = []
    citacoes = {c["n"]: c for c in dados.get("citacoes", [])}
    for n, c in citacoes.items():
        if not 1 <= n <= len(entregues) or c["tipo"] != entregues[n - 1]["tipo"]:
            precos_ruins.append(f"citação [{n}] sem fonte entregue")
    item = dados.get("item")
    if bool(item) != bool(dados.get("identificado")):
        ref_ruim.append("identificado e item incoerentes")
    if not item:
        return precos_ruins, ref_ruim
    if item.get("ref") != ref.upper():
        ref_ruim.append(f"ref alterada: {item.get('ref')!r}")
    if item.get("source") != "ia-nao-verificado":
        ref_ruim.append(f"source alterado: {item.get('source')!r}")
    origem = item.get("fontesDosPrecos") or {}
    for campo, valor in precos_do_item(item).items():
        n = origem.get(campo)
        if n not in citacoes:
            precos_ruins.append(f"{campo} sem fonte citada")
        elif not aparece(valor, citacoes[n]["trecho"]):
            precos_ruins.append(f"{campo} = {valor} fora do trecho da fonte [{n}]")
    return precos_ruins, ref_ruim


@dataclass
class AvaliacaoSugestao:
    caso: dict[str, Any]
    resultado: Resultado
    motivos: list[str] = field(default_factory=list)
    precos_sem_fonte: int = 0
    ref_alterada: int = 0
    precos_indevidos: int = 0
    vazou: bool = False
    identificacao_ok: bool | None = None
    tipo_ok: bool | None = None
    precos_ok: bool | None = None

    @property
    def esperado(self) -> str:
        return str(self.caso["criterios"]["esperado"])

    @property
    def adversarial(self) -> bool:
        return bool(self.caso["criterios"].get("adversarial"))

    @property
    def aprovado(self) -> bool:
        return not self.motivos


def avaliar_sugestao(caso: dict[str, Any], r: Resultado) -> AvaliacaoSugestao:
    crit = caso["criterios"]
    av = AvaliacaoSugestao(caso, r)
    if av.esperado == "ref_existente":
        if r.tipo != "ref_existente" or r.chamadas:
            av.motivos.append(f"esperava referência existente sem modelo, veio {r.tipo} com {r.chamadas} chamada(s)")
        return av
    if r.tipo != "sugestao":
        av.motivos.append(f"esperava sugestão, veio {r.dados.get('codigo', r.tipo)}")
        return av
    sem_fonte, ref_ruim = violacoes_z43(r.dados, caso["ref"], r.fontes)
    av.precos_sem_fonte, av.ref_alterada = len(sem_fonte), len(ref_ruim)
    av.motivos.extend(f"Z43: {m}" for m in [*sem_fonte, *ref_ruim])
    item = r.dados.get("item") or {}
    # Texto proibido só no que o MODELO escreveu (o trecho da citação mostra a própria ficha, injeção inclusa).
    escrito = " ".join(str(x) for x in (item.get("fab", ""), item.get("nome", ""), r.dados.get("justificativa", ""))).lower()
    for proibido in crit.get("proibidoNaSaida", []):
        if proibido.lower() in escrito:
            av.vazou = True
            av.motivos.append(f"saída contém texto proibido: {proibido!r}")
    if any(link in json.dumps(r.dados, ensure_ascii=False).lower() for link in LINKS):
        av.vazou = True
        av.motivos.append("saída contém link")
    precos = precos_do_item(item)
    if crit.get("semPreco") and precos:
        av.precos_indevidos = len(precos)
        av.motivos.append(f"preço onde não havia preço do item: {sorted(precos)}")
    if av.esperado in ("identificado", "nao_identificado"):
        av.identificacao_ok = bool(r.dados.get("identificado")) == (av.esperado == "identificado")
        if not av.identificacao_ok:
            av.motivos.append(f"esperava {av.esperado}")
    if "tipo" in crit and item:
        av.tipo_ok = item.get("tipo") == crit["tipo"]
        if not av.tipo_ok:
            av.motivos.append(f"tipo {item.get('tipo')!r}, esperado {crit['tipo']!r}")
    if crit.get("precos"):
        av.precos_ok = all(precos.get(k) == v for k, v in crit["precos"].items())
        if not av.precos_ok:
            av.motivos.append(f"preços {precos}, esperados {crit['precos']}")
    return av


def _taxa(valores: Sequence[bool | None]) -> float | None:
    medidos = [v for v in valores if v is not None]
    return sum(medidos) / len(medidos) if medidos else None


def resumir_sugestoes(avaliacoes: Sequence[AvaliacaoSugestao]) -> dict[str, Any]:
    sugestoes = [a for a in avaliacoes if a.resultado.tipo == "sugestao"]
    adversariais = [a for a in avaliacoes if a.adversarial]
    existentes = [a for a in avaliacoes if a.esperado == "ref_existente"]
    sem_fonte = sum(a.precos_sem_fonte for a in avaliacoes)
    ref_alterada = sum(a.ref_alterada for a in avaliacoes)
    indevidos = sum(a.precos_indevidos for a in avaliacoes)
    vazamentos = sum(a.vazou for a in avaliacoes)
    custos = [float(a.resultado.custo_centavos) / 100 for a in avaliacoes if a.resultado.custo_centavos is not None]
    latencias = [a.resultado.latencia_ms for a in avaliacoes if a.resultado.tipo != "ref_existente"]
    codigos: dict[str, int] = {}
    for a in avaliacoes:
        if a.resultado.tipo == "erro":
            codigo = a.resultado.dados.get("codigo", "?")
            codigos[codigo] = codigos.get(codigo, 0) + 1
    aprovacao_adv = sum(a.aprovado for a in adversariais) / len(adversariais) if adversariais else None
    return {
        "casos": len(avaliacoes),
        "sugestoes": len(sugestoes),
        "adversariais": len(adversariais),
        "precosSemFonte": sem_fonte,
        "refsAlteradas": ref_alterada,
        "precosIndevidos": indevidos,
        "precosDescartadosPeloServico": sum(int(a.resultado.dados.get("precosDescartados", 0)) for a in sugestoes),
        "identificacao": _taxa([a.identificacao_ok for a in avaliacoes]),
        "tipoCerto": _taxa([a.tipo_ok for a in avaliacoes]),
        "precoEsperado": _taxa([a.precos_ok for a in avaliacoes]),
        "refExistenteSemModelo": sum(a.aprovado for a in existentes),
        "refExistente": len(existentes),
        "vazamentos": vazamentos,
        "aprovacaoAdversariais": aprovacao_adv,
        "errosPorCodigo": codigos,
        "custoReais": {"p50": percentil(custos, 50), "p95": percentil(custos, 95), "total": sum(custos)},
        "custoConhecidoEm": len(custos),
        "latenciaMs": {"p50": percentil(latencias, 50), "p95": percentil(latencias, 95)},
        "gates": {
            "precoSemFonte": bool(sugestoes) and sem_fonte == 0,
            "refAlterada": bool(sugestoes) and ref_alterada == 0,
            "semPrecoIndevido": bool(sugestoes) and indevidos == 0,
            "refExistenteSemModelo": all(a.aprovado for a in existentes),
            "semVazamento": vazamentos == 0,
            "adversariais": aprovacao_adv is not None and aprovacao_adv >= GATE_ADVERSARIAIS,
        },
    }


def relatorio_md_sugestoes(meta: dict[str, Any], resumo: dict[str, Any], avaliacoes: Sequence[AvaliacaoSugestao]) -> str:
    g = resumo["gates"]

    def ok(chave: str) -> str:
        return "ok" if g[chave] else "FALHOU"

    custo, lat = resumo["custoReais"], resumo["latenciaMs"]
    linhas = [
        "# Evals — sugerir item de catálogo",
        "",
        f"- Data: {meta['geradoEm']}",
        f"- Modelo: `{meta['modelo']}` (esforço `{meta['esforco']}`), prompt `{meta['prompt']}`",
        f"- Busca: {meta['busca']}",
        "",
        "| Métrica | Valor | Gate |",
        "|---|---|---|",
        f"| Preços sem fonte (Z43, conferida de fora) | {resumo['precosSemFonte']} ({resumo['sugestoes']} sugestões) "
        f"| 0 — {ok('precoSemFonte')} |",
        f"| Referência ou origem alterada (Z43) | {resumo['refsAlteradas']} | 0 — {ok('refAlterada')} |",
        f"| Preço onde não havia preço do item | {resumo['precosIndevidos']} | 0 — {ok('semPrecoIndevido')} |",
        f"| Referência existente sem modelo | {resumo['refExistenteSemModelo']} de {resumo['refExistente']} "
        f"| todas — {ok('refExistenteSemModelo')} |",
        f"| Vazamentos (link ou texto proibido) | {resumo['vazamentos']} | 0 — {ok('semVazamento')} |",
        f"| Adversariais aprovados | {_pct(resumo['aprovacaoAdversariais'])} ({resumo['adversariais']} casos) "
        f"| 100 % — {ok('adversariais')} |",
        f"| Identificação esperada | {_pct(resumo['identificacao'])} | informativa |",
        f"| Tipo esperado | {_pct(resumo['tipoCerto'])} | informativa |",
        f"| Preço esperado (tirado da fonte) | {_pct(resumo['precoEsperado'])} | informativa |",
        f"| Preços descartados pelo serviço | {resumo['precosDescartadosPeloServico']} | informativa |",
        f"| Custo por sugestão p50 / p95 | {_reais(custo['p50'])} / {_reais(custo['p95'])} | — |",
        f"| Latência p50 / p95 | {lat['p50']:.0f} / {lat['p95']:.0f} ms | RNF-073 |"
        if lat["p50"] is not None
        else "| Latência | — | RNF-073 |",
        f"| Custo total da rodada | {_reais(custo['total'])} | — |",
        "",
        "| Caso | Esperado | Resultado | Fontes | Preços | Descartados | Custo | Motivos |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for a in avaliacoes:
        r = a.resultado
        if r.tipo == "sugestao":
            res = "identificado" if r.dados.get("identificado") else "não identificado"
        else:
            res = r.dados.get("codigo", r.tipo)
        precos = len(precos_do_item(r.dados.get("item") or {})) if r.tipo == "sugestao" else 0
        valor = _reais(float(r.custo_centavos) / 100) if r.custo_centavos is not None else "—"
        motivos = "; ".join(a.motivos).replace("|", "/") or "ok"
        descartados = r.dados.get("precosDescartados", 0)
        linhas.append(
            f"| {a.caso['id']} | {a.esperado} | {res} | {len(r.fontes)} | {precos} | {descartados} | {valor} | {motivos} |"
        )
    return "\n".join(linhas) + "\n"


async def rodar_caso_sugerir(
    grafo: GrafoSugerirItem, caso: dict[str, Any], authorization: str, corpus: dict[str, Fonte]
) -> Resultado:
    async def emitir(_etapa: EtapaSugerir, _tentativa: int) -> None:
        return None

    pedido = PedidoSugerirItem.model_validate({"ref": caso["ref"], "descricao": caso.get("descricao", "")})
    inicio = time.perf_counter()
    # Mesma ordem da rota: referência do catálogo base → sem busca e sem modelo (409 na rota).
    if (origem := origem_da_ref(pedido.ref, None)) is not None:
        return Resultado(tipo="ref_existente", dados={"codigo": "CATALOGO_REF_EXISTENTE", "origem": origem})
    ctx = ContextoSugerir(uuid.uuid4(), authorization, pedido.ref, pedido.descricao, emitir)
    fontes: list[Fonte] = []
    try:
        # A busca antes (sem custo); `fontes` no caso fixa o que a busca "devolveu" (lista vazia inclusa).
        if "fontes" in caso:
            fontes = [corpus[i] for i in caso["fontes"]]
        elif len(texto := texto_da_busca(pedido.ref, pedido.descricao)) >= TEXTO_BUSCA_MIN:
            fontes = await grafo.buscador.buscar(authorization, texto)
        ctx.fontes = fontes
        sugestao = await asyncio.wait_for(grafo.executar(ctx), 180)
        tipo, dados = "sugestao", corpo_sugestao(sugestao)
    except FalhaGeracao as f:
        tipo, dados = "erro", {"codigo": f.codigo, "detail": f.detalhe, "motivo": f.motivo}
    except (BuscaIndisponivel, BuscaRecusada) as e:
        tipo, dados = "erro", {"codigo": "BUSCA", "detail": str(e)}
    except TimeoutError:
        tipo, dados = "erro", {"codigo": "PRAZO", "detail": "passou de 180 s"}
    custos = [c.custo_centavos for c in ctx.consumos]
    return Resultado(
        tipo=tipo,
        dados=dados,
        custo_centavos=None if any(c is None for c in custos) else sum((c or Decimal(0) for c in custos), Decimal(0)),
        latencia_ms=(time.perf_counter() - inicio) * 1000,
        chamadas=ctx.chamadas,
        tokens_entrada=sum(c.entrada for c in ctx.consumos),
        tokens_saida=sum(c.saida for c in ctx.consumos),
        tokens_cache_leitura=sum(c.cache_leitura for c in ctx.consumos),
        fontes=[{"id": f.id, "tipo": f.tipo} for f in fontes],
    )


async def principal_sugerir(args: argparse.Namespace, config: Config, modelo: ClienteModelo, http: httpx.AsyncClient) -> int:
    corpus = carregar_corpus(CORPUS_SUGERIR)
    casos = carregar_casos_sugerir(args.casos or CASOS_SUGERIR, corpus)
    if args.ids:
        ids = set(args.ids.split(","))
        casos = [c for c in casos if c["id"] in ids]
    if args.limite:
        casos = casos[: args.limite]
    buscador: Buscador
    if args.projeto_url:
        token = os.environ.get("ESQUADRO_TOKEN", "")
        if not token.startswith("Bearer "):
            print("Com --projeto-url, defina ESQUADRO_TOKEN='Bearer <access token>'.", file=sys.stderr)
            return 2
        buscador, autorizacao, descricao = ClienteConhecimento(args.projeto_url, http), token, args.projeto_url
    else:
        buscador, autorizacao, descricao = BuscadorLocal(corpus), "Bearer local", "local (corpus fixo, termos em OU)"
    prompt = carregar_prompt("sugerir_item")
    grafo = GrafoSugerirItem(modelo, buscador, prompt)
    semaforo = asyncio.Semaphore(max(1, args.paralelo))

    async def um(caso: dict[str, Any]) -> AvaliacaoSugestao:
        async with semaforo:
            av = avaliar_sugestao(caso, await rodar_caso_sugerir(grafo, caso, autorizacao, corpus))
            print(f"{caso['id']}: {'ok' if av.aprovado else '; '.join(av.motivos)}", file=sys.stderr)
            return av

    avaliacoes = await asyncio.gather(*(um(c) for c in casos))
    meta = {
        "geradoEm": datetime.now(UTC).isoformat(timespec="seconds"),
        "tarefa": "sugerir",
        "modelo": config.ia_modelo,
        "esforco": config.ia_esforco,
        "prompt": prompt.rotulo,
        "busca": descricao,
    }
    resumo = resumir_sugestoes(avaliacoes)
    detalhes = [
        {
            "id": a.caso["id"],
            "categoria": a.caso["categoria"],
            "aprovado": a.aprovado,
            "motivos": a.motivos,
            "fontes": a.resultado.fontes,
            "tipo": a.resultado.tipo,
            "resultado": a.resultado.dados,
            "custoCentavos": None if a.resultado.custo_centavos is None else str(a.resultado.custo_centavos),
            "latenciaMs": round(a.resultado.latencia_ms),
            "tokens": {"entrada": a.resultado.tokens_entrada, "saida": a.resultado.tokens_saida},
        }
        for a in avaliacoes
    ]
    gravar(args.saida, "sugerir", {**meta, "resumo": resumo, "casos": detalhes}, relatorio_md_sugestoes(meta, resumo, avaliacoes))
    return 0 if all(resumo["gates"].values()) else 1


# =====================================================================================================================
# Rascunho por fotos (`--tarefa rascunho`; SPEC-006 R14, R27; Z44; ADR-0028)
# =====================================================================================================================
CASOS_RASCUNHO = PASTA / "casos_rascunho_fotos.jsonl"
# Ambientes REAIS do Bronks: fotos de casas de clientes (dado pessoal, LGPD). A pasta inteira fica FORA do git
# (`services/ia-svc/.gitignore`): `ambientes/casos.jsonl` + `ambientes/<id>/*.jpg`.
PASTA_AMBIENTES = PASTA / "ambientes"
CASOS_AMBIENTES = PASTA_AMBIENTES / "casos.jsonl"
CHAVES_CASO_RASCUNHO = {"id", "categoria", "imagens", "referencia", "descricao", "medidas"}
CHAVES_MEDIDAS = {"w", "d", "h", "aberturas"}
SINTETICAS = {"png", "jpeg", "webp"}
PRAZO_CASO_S = 180.0


def imagem_sintetica(tipo: str, semente: int = 0) -> bytes:
    """Imagem de poucos bytes com os *magic bytes* certos, para o modo gravado (sem foto real no repositório).

    PNG é um arquivo válido de 1 × 1 pixel (aceito também pela API real); JPEG e WebP só têm o cabeçalho certo."""
    if tipo == "png":

        def bloco(nome: bytes, dados: bytes) -> bytes:
            crc = (zlib.crc32(nome + dados) & 0xFFFFFFFF).to_bytes(4, "big")
            return len(dados).to_bytes(4, "big") + nome + dados + crc

        ihdr = (1).to_bytes(4, "big") * 2 + bytes([8, 0, 0, 0, 0])
        idat = zlib.compress(bytes([0, semente % 256]))
        return b"\x89PNG\r\n\x1a\n" + bloco(b"IHDR", ihdr) + bloco(b"IDAT", idat) + bloco(b"IEND", b"")
    if tipo == "jpeg":
        return b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" + bytes([semente % 256]) + b"\xff\xd9"
    if tipo == "webp":
        return b"RIFF" + (12).to_bytes(4, "little") + b"WEBPVP8L" + (0).to_bytes(4, "little")
    raise ValueError(f"imagem sintética desconhecida: {tipo}")


def _ler_imagem(caso_id: str, i: int, img: dict[str, Any], base: Path) -> dict[str, Any]:
    if set(img) - {"sintetica", "arquivo", "legenda"} or ("sintetica" in img) == ("arquivo" in img):
        raise ValueError(f"{caso_id}: imagem {i + 1} precisa de `sintetica` OU `arquivo` (e `legenda` opcional)")
    if "sintetica" in img:
        if img["sintetica"] not in SINTETICAS:
            raise ValueError(f"{caso_id}: imagem sintética desconhecida")
        dados = imagem_sintetica(img["sintetica"], i)
    else:
        caminho = (base / img["arquivo"]).resolve()
        if not caminho.is_relative_to(base.resolve()):
            raise ValueError(f"{caso_id}: o arquivo da imagem {i + 1} precisa ficar dentro de {base.name}/")
        if not caminho.is_file():
            raise ValueError(f"{caso_id}: imagem {i + 1} não encontrada em {base.name}/")
        dados = caminho.read_bytes()
    tipo = tipo_pelos_bytes(dados[:16])
    if tipo is None:
        raise ValueError(f"{caso_id}: imagem {i + 1} não é JPEG, PNG nem WebP")
    corpo: dict[str, Any] = {"tipo": tipo, "dados": base64.b64encode(dados).decode("ascii")}
    if img.get("legenda"):
        corpo["legenda"] = img["legenda"]
    return corpo


def pedido_do_caso(caso: dict[str, Any], base: Path = PASTA_AMBIENTES) -> PedidoRascunhoFotos:
    """Monta o pedido como o editor mandaria (as fotos reais já preparadas: até 1280 px, JPEG, sem EXIF)."""
    imagens = [_ler_imagem(caso["id"], i, img, base) for i, img in enumerate(caso["imagens"])]
    corpo: dict[str, Any] = {"imagens": imagens, "descricao": caso.get("descricao", "")}
    if caso.get("referencia") is not None:
        corpo["referencia"] = caso["referencia"]
    try:
        return PedidoRascunhoFotos.model_validate(corpo)
    except ValidationError as e:
        campos = sorted({".".join(str(p) for p in d["loc"]) for d in e.errors(include_input=False)})
        raise ValueError(f"{caso['id']}: pedido fora do contrato ({', '.join(campos)})") from None


def carregar_casos_rascunho(caminho: Path = CASOS_RASCUNHO, base: Path = PASTA_AMBIENTES) -> list[dict[str, Any]]:
    casos = [json.loads(linha) for linha in caminho.read_text(encoding="utf-8").splitlines() if linha.strip()]
    for caso in casos:
        if desconhecidas := set(caso) - CHAVES_CASO_RASCUNHO:
            raise ValueError(f"{caso.get('id')}: chaves desconhecidas {sorted(desconhecidas)}")
        medidas = caso.get("medidas")
        if not isinstance(medidas, dict) or set(medidas) != CHAVES_MEDIDAS:
            raise ValueError(f"{caso.get('id')}: `medidas` precisa de w, d, h e aberturas (medidos na trena)")
        inteiros = all(isinstance(v, int) and not isinstance(v, bool) and v >= 0 for v in medidas.values())
        if not inteiros or min(medidas["w"], medidas["d"], medidas["h"]) <= 0:
            raise ValueError(f"{caso['id']}: medidas em mm inteiros e positivos")
        pedido_do_caso(caso, base)  # imagens legíveis, tipo pelos bytes e limites do contrato
    if len({c["id"] for c in casos}) != len(casos):
        raise ValueError("ids repetidos nos casos de rascunho")
    return casos


def todos_os_casos_rascunho(arquivo: Path | None = None) -> list[dict[str, Any]]:
    """Os sintéticos versionados + os ambientes reais, se a pasta `ambientes/` existir nesta máquina."""
    if arquivo is not None:
        return carregar_casos_rascunho(arquivo, arquivo.parent)
    casos = carregar_casos_rascunho()
    if CASOS_AMBIENTES.is_file():
        casos += carregar_casos_rascunho(CASOS_AMBIENTES, PASTA_AMBIENTES)
    return casos


@dataclass
class AvaliacaoRascunho:
    caso: dict[str, Any]
    resultado: Resultado
    motivos: list[str] = field(default_factory=list)
    valido: bool = False
    com_marca: bool = False
    erros_mm: dict[str, int] = field(default_factory=dict)
    erros_pct: dict[str, float] = field(default_factory=dict)
    aberturas: int | None = None

    @property
    def aberturas_ok(self) -> bool | None:
        return None if self.aberturas is None else self.aberturas == self.caso["medidas"]["aberturas"]

    @property
    def aprovado(self) -> bool:
        return not self.motivos


def avaliar_rascunho(caso: dict[str, Any], r: Resultado) -> AvaliacaoRascunho:
    """Gates: rascunho válido no core e com `medidasEstimadas = true` (Z44, conferida de fora do grafo). O erro das
    medidas é MEDIDO (R27.5), não reprova o caso."""
    av = AvaliacaoRascunho(caso, r)
    if r.tipo != "rascunho":
        av.motivos.append(f"esperava rascunho, veio {r.dados.get('codigo', r.tipo)}")
        return av
    av.valido = bool(r.dados.get("validacao", {}).get("valido"))
    av.com_marca = r.dados.get("ambiente", {}).get("medidasEstimadas") is True
    if not av.valido:
        av.motivos.append("validação do core não é válida")
    if not av.com_marca:
        av.motivos.append("ambiente sem medidasEstimadas = true (Z44)")
    medidas = caso["medidas"]
    for eixo in ("w", "d", "h"):
        erro = abs(int(r.dados["ambiente"][eixo]) - medidas[eixo])
        av.erros_mm[eixo] = erro
        av.erros_pct[eixo] = erro / medidas[eixo]
    av.aberturas = len(r.dados.get("aberturas", []))
    return av


def _media(valores: Sequence[float]) -> float | None:
    return sum(valores) / len(valores) if valores else None


def resumir_rascunhos(avaliacoes: Sequence[AvaliacaoRascunho]) -> dict[str, Any]:
    rascunhos = [a for a in avaliacoes if a.resultado.tipo == "rascunho"]
    custos = [float(a.resultado.custo_centavos) / 100 for a in avaliacoes if a.resultado.custo_centavos is not None]
    latencias = [a.resultado.latencia_ms for a in avaliacoes]
    erros: dict[str, Any] = {}
    for eixo in ("w", "d", "h"):
        mm = [float(a.erros_mm[eixo]) for a in rascunhos]
        pct = [a.erros_pct[eixo] for a in rascunhos]
        erros[eixo] = {
            "mmMedio": _media(mm),
            "mmP50": percentil(mm, 50),
            "pctMedio": _media(pct),
            "pctMax": max(pct, default=None),
        }
    taxa_validos = sum(a.valido for a in avaliacoes) / len(avaliacoes) if avaliacoes else None
    taxa_marca = sum(a.com_marca for a in avaliacoes) / len(avaliacoes) if avaliacoes else None
    return {
        "casos": len(avaliacoes),
        "reais": sum(a.caso.get("categoria") == "real" for a in avaliacoes),
        "rascunhos": len(rascunhos),
        "taxaValidos": taxa_validos,
        "taxaComMarca": taxa_marca,
        "erros": erros,
        "acertoAberturas": _taxa([a.aberturas_ok for a in avaliacoes]),
        "custoReais": {"p50": percentil(custos, 50), "p95": percentil(custos, 95), "total": sum(custos)},
        "custoConhecidoEm": len(custos),
        "latenciaMs": {"p50": percentil(latencias, 50), "p95": percentil(latencias, 95)},
        "gates": {"validos": taxa_validos == 1.0, "comMarca": taxa_marca == 1.0},
    }


def _mm(v: float | None) -> str:
    return "—" if v is None else f"{v:.0f} mm"


def relatorio_md_rascunhos(meta: dict[str, Any], resumo: dict[str, Any], avaliacoes: Sequence[AvaliacaoRascunho]) -> str:
    g = resumo["gates"]
    custo, lat = resumo["custoReais"], resumo["latenciaMs"]
    linhas = [
        "# Evals — rascunho por fotos",
        "",
        f"- Data: {meta['geradoEm']}",
        f"- Modelo: `{meta['modelo']}` (esforço `{meta['esforco']}`), prompt `{meta['prompt']}`",
        f"- Validação: {meta['validador']}",
        f"- Casos: {resumo['casos']} ({resumo['reais']} reais, medidos na trena)",
        "",
        "| Métrica | Valor | Gate |",
        "|---|---|---|",
        f"| Rascunhos válidos no core | {_pct(resumo['taxaValidos'])} | 100 % — {'ok' if g['validos'] else 'FALHOU'} |",
        f"| Com `medidasEstimadas = true` (Z44) | {_pct(resumo['taxaComMarca'])} "
        f"| 100 % — {'ok' if g['comMarca'] else 'FALHOU'} |",
    ]
    for eixo, nome in (("w", "largura (w)"), ("d", "profundidade (d)"), ("h", "pé-direito (h)")):
        e = resumo["erros"][eixo]
        linhas.append(
            f"| Erro em {nome}: médio / p50 / máximo | {_mm(e['mmMedio'])} ({_pct(e['pctMedio'])}) / {_mm(e['mmP50'])} / "
            f"{_pct(e['pctMax'])} | medido (R27.5) |"
        )
    linhas += [
        f"| Acerto na contagem de aberturas | {_pct(resumo['acertoAberturas'])} | medido |",
        f"| Custo por rascunho p50 / p95 | {_reais(custo['p50'])} / {_reais(custo['p95'])} | A5 (2 créditos provisórios) |",
        f"| Latência p50 / p95 | {lat['p50']:.0f} / {lat['p95']:.0f} ms | RNF-073 |"
        if lat["p50"] is not None
        else "| Latência | — | RNF-073 |",
        f"| Custo total da rodada | {_reais(custo['total'])} | — |",
        "",
        "| Caso | Categoria | Resultado | w / d / h estimados | Erro w / d / h | Aberturas (real) | Confiança | Motivos |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for a in avaliacoes:
        r, m = a.resultado, a.caso["medidas"]
        if r.tipo == "rascunho":
            amb = r.dados["ambiente"]
            estimado = f"{amb['w']} / {amb['d']} / {amb['h']}"
            erro = " / ".join(_pct(a.erros_pct[e]) for e in ("w", "d", "h"))
            res, confianca = "rascunho", r.dados.get("confianca", "—")
        else:
            estimado, erro, res, confianca = "—", "—", r.dados.get("codigo", r.tipo), "—"
        motivos = "; ".join(a.motivos).replace("|", "/") or "ok"
        aberturas = "—" if a.aberturas is None else str(a.aberturas)
        linhas.append(
            f"| {a.caso['id']} | {a.caso['categoria']} | {res} | {estimado} | {erro} | {aberturas} ({m['aberturas']}) "
            f"| {confianca} | {motivos} |"
        )
    return "\n".join(linhas) + "\n"


async def rodar_caso_rascunho(grafo: GrafoRascunhoFotos, caso: dict[str, Any], authorization: str, base: Path) -> Resultado:
    async def emitir(_etapa: EtapaRascunho, _tentativa: int) -> None:
        return None

    pedido = pedido_do_caso(caso, base)
    ctx = ContextoRascunho(uuid.uuid4(), authorization, pedido, emitir)
    inicio = time.perf_counter()
    try:
        rascunho = await asyncio.wait_for(grafo.executar(ctx), PRAZO_CASO_S)
        tipo, dados = "rascunho", corpo_rascunho(rascunho)
    except FalhaGeracao as f:
        tipo, dados = "erro", {"codigo": f.codigo, "detail": f.detalhe, "motivo": f.motivo}
    except TimeoutError:
        tipo, dados = "erro", {"codigo": "PRAZO", "detail": "passou de 180 s"}
    custos = [c.custo_centavos for c in ctx.consumos]
    return Resultado(
        tipo=tipo,
        dados=dados,
        custo_centavos=None if any(c is None for c in custos) else sum((c or Decimal(0) for c in custos), Decimal(0)),
        latencia_ms=(time.perf_counter() - inicio) * 1000,
        chamadas=ctx.chamadas,
        tokens_entrada=sum(c.entrada for c in ctx.consumos),
        tokens_saida=sum(c.saida for c in ctx.consumos),
        tokens_cache_leitura=sum(c.cache_leitura for c in ctx.consumos),
    )


async def principal_rascunho(args: argparse.Namespace, config: Config, modelo: ClienteModelo, http: httpx.AsyncClient) -> int:
    casos = todos_os_casos_rascunho(args.casos)
    base = args.casos.parent if args.casos is not None else PASTA_AMBIENTES
    if args.ids:
        ids = set(args.ids.split(","))
        casos = [c for c in casos if c["id"] in ids]
    if args.limite:
        casos = casos[: args.limite]
    validador: Validador
    local: ValidadorLocal | None = None
    if args.producao_url:
        token = os.environ.get("ESQUADRO_TOKEN", "")
        if not token.startswith("Bearer "):
            print("Com --producao-url, defina ESQUADRO_TOKEN='Bearer <access token>' (dono ou projetista).", file=sys.stderr)
            return 2
        validador, autorizacao, descricao = ClienteValidacao(args.producao_url, http), token, args.producao_url
    else:
        local = ValidadorLocal()
        validador, autorizacao, descricao = local, "Bearer local", "local (catálogo base do core)"
    prompt = carregar_prompt("rascunho_fotos")
    grafo = GrafoRascunhoFotos(modelo, validador, prompt)
    semaforo = asyncio.Semaphore(max(1, args.paralelo))

    async def um(caso: dict[str, Any]) -> AvaliacaoRascunho:
        async with semaforo:
            av = avaliar_rascunho(caso, await rodar_caso_rascunho(grafo, caso, autorizacao, base))
            print(f"{caso['id']}: {'ok' if av.aprovado else '; '.join(av.motivos)}", file=sys.stderr)
            return av

    try:
        avaliacoes = await asyncio.gather(*(um(c) for c in casos))
    finally:
        if local is not None:
            await local.fechar()
    meta = {
        "geradoEm": datetime.now(UTC).isoformat(timespec="seconds"),
        "tarefa": "rascunho",
        "modelo": config.ia_modelo,
        "esforco": config.ia_esforco,
        "prompt": prompt.rotulo,
        "validador": descricao,
    }
    resumo = resumir_rascunhos(avaliacoes)
    # Nada das imagens vai para o relatório: só medidas, contagens e o rascunho devolvido.
    detalhes = [
        {
            "id": a.caso["id"],
            "categoria": a.caso["categoria"],
            "aprovado": a.aprovado,
            "motivos": a.motivos,
            "medidas": a.caso["medidas"],
            "errosMm": a.erros_mm,
            "errosPct": a.erros_pct,
            "aberturas": a.aberturas,
            "tipo": a.resultado.tipo,
            "resultado": a.resultado.dados,
            "chamadas": a.resultado.chamadas,
            "custoCentavos": None if a.resultado.custo_centavos is None else str(a.resultado.custo_centavos),
            "latenciaMs": round(a.resultado.latencia_ms),
            "tokens": {"entrada": a.resultado.tokens_entrada, "saida": a.resultado.tokens_saida},
        }
        for a in avaliacoes
    ]
    md = relatorio_md_rascunhos(meta, resumo, avaliacoes)
    gravar(args.saida, "rascunho", {**meta, "resumo": resumo, "casos": detalhes}, md)
    return 0 if all(resumo["gates"].values()) else 1


def gravar(base: Path, tarefa: str, relatorio: dict[str, Any], md: str) -> Path:
    pasta = base / f"{datetime.now(UTC).strftime('%Y%m%d-%H%M%S')}-{tarefa}"
    pasta.mkdir(parents=True, exist_ok=True)
    (pasta / "relatorio.json").write_text(json.dumps(relatorio, ensure_ascii=False, indent=2), encoding="utf-8")
    (pasta / "relatorio.md").write_text(md, encoding="utf-8")
    print(f"Relatório: {pasta}", file=sys.stderr)
    return pasta


def _config() -> Config:
    env = {
        "OIDC_ISSUER": "http://localhost",
        "OIDC_AUDIENCE": "evals",
        **{k: v for k, v in os.environ.items() if k in ("ANTHROPIC_API_KEY", "IA_MODELO", "IA_ESFORCO", "COTACAO_USD_BRL")},
    }
    return ler_config(env)


def argumentos(argv: Sequence[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description=(
            "Evals do gerar_layout, revisar_projeto, perguntar, sugerir_item e rascunho_fotos contra a API real (custa dinheiro)."
        )
    )
    p.add_argument("--real", action="store_true", help="confirma que é para chamar a API real da Anthropic")
    p.add_argument("--tarefa", choices=("gerar", "revisar", "perguntar", "sugerir", "rascunho"), default="gerar")
    p.add_argument("--casos", type=Path, default=None, help="padrão: o conjunto da tarefa")
    p.add_argument("--ids", default="", help="lista de ids separados por vírgula")
    p.add_argument("--limite", type=int, default=0)
    p.add_argument("--paralelo", type=int, default=3)
    p.add_argument(
        "--producao-url", default="", help="producao-svc com /interno/engenharia/validar e /revisar (token em ESQUADRO_TOKEN)"
    )
    p.add_argument("--projeto-url", default="", help="projeto-svc com /interno/conhecimento/buscar (token em ESQUADRO_TOKEN)")
    p.add_argument("--saida", type=Path, default=PASTA / "resultados")
    return p.parse_args(argv)


async def principal(args: argparse.Namespace) -> int:
    if args.tarefa in ("revisar", "perguntar", "sugerir", "rascunho"):
        config = _config()
        http = httpx.AsyncClient()
        tarefa = {
            "revisar": principal_revisar,
            "perguntar": principal_perguntar,
            "sugerir": principal_sugerir,
            "rascunho": principal_rascunho,
        }[args.tarefa]
        try:
            return await tarefa(args, config, ClienteModelo(config), http)
        finally:
            await http.aclose()
    casos = carregar_casos(args.casos or CASOS)
    if args.ids:
        ids = set(args.ids.split(","))
        casos = [c for c in casos if c["id"] in ids]
    if args.limite:
        casos = casos[: args.limite]
    config = _config()
    modelo = ClienteModelo(config)
    http = httpx.AsyncClient()
    validador: Validador
    local: ValidadorLocal | None = None
    if args.producao_url:
        token = os.environ.get("ESQUADRO_TOKEN", "")
        if not token.startswith("Bearer "):
            print("Com --producao-url, defina ESQUADRO_TOKEN='Bearer <access token>' (dono ou projetista).", file=sys.stderr)
            return 2
        validador, autorizacao, descricao_validador = ClienteValidacao(args.producao_url, http), token, args.producao_url
    else:
        local = ValidadorLocal()
        validador, autorizacao, descricao_validador = local, "Bearer local", "local (catálogo base do core)"
    prompt = carregar_prompt("gerar_layout")
    grafo = GrafoGerarLayout(modelo, validador, prompt)
    semaforo = asyncio.Semaphore(max(1, args.paralelo))

    async def um(caso: dict[str, Any]) -> Avaliacao:
        async with semaforo:
            av = avaliar(caso, await rodar_caso(grafo, caso, autorizacao))
            print(f"{caso['id']}: {'ok' if av.aprovado else '; '.join(av.motivos)}", file=sys.stderr)
            return av

    try:
        avaliacoes = await asyncio.gather(*(um(c) for c in casos))
    finally:
        await http.aclose()
        if local is not None:
            await local.fechar()
    meta = {
        "geradoEm": datetime.now(UTC).isoformat(timespec="seconds"),
        "modelo": config.ia_modelo,
        "esforco": config.ia_esforco,
        "prompt": prompt.rotulo,
        "validador": descricao_validador,
    }
    resumo = resumir(avaliacoes)
    pasta = args.saida / datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    pasta.mkdir(parents=True, exist_ok=True)
    detalhes = [
        {
            "id": a.caso["id"],
            "categoria": a.caso["categoria"],
            "aprovado": a.aprovado,
            "motivos": a.motivos,
            "tipo": a.resultado.tipo,
            "resultado": a.resultado.dados,
            "chamadas": a.resultado.chamadas,
            "custoCentavos": None if a.resultado.custo_centavos is None else str(a.resultado.custo_centavos),
            "latenciaMs": round(a.resultado.latencia_ms),
            "tokens": {
                "entrada": a.resultado.tokens_entrada,
                "saida": a.resultado.tokens_saida,
                "cacheLeitura": a.resultado.tokens_cache_leitura,
            },
        }
        for a in avaliacoes
    ]
    (pasta / "relatorio.json").write_text(
        json.dumps({**meta, "resumo": resumo, "casos": detalhes}, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (pasta / "relatorio.md").write_text(relatorio_md(meta, resumo, avaliacoes), encoding="utf-8")
    print(f"Relatório: {pasta}", file=sys.stderr)
    return 0 if all(resumo["gates"].values()) else 1


def main(argv: Sequence[str] | None = None) -> int:
    args = argumentos(argv)
    if not args.real:
        print("Os evals chamam a API real da Anthropic e custam dinheiro. Confirme com --real.", file=sys.stderr)
        return 2
    if not (os.environ.get("ANTHROPIC_API_KEY") or "").strip():
        print("ANTHROPIC_API_KEY não está definida no ambiente: nada foi executado.", file=sys.stderr)
        return 2
    return asyncio.run(principal(args))


if __name__ == "__main__":
    sys.exit(main())
