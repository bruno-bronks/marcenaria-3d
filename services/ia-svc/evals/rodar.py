"""Evals dos grafos `gerar_layout` e `revisar_projeto` (SPEC-006 R14; F5 A5 e A7) CONTRA A API REAL — custam dinheiro.

Só roda com `--real` E com `ANTHROPIC_API_KEY` no ambiente; sem isso, sai com código 2 e não chama nada. Não é
coletado pelo pytest (fica fora de `tests/` e não se chama `test_*`). A chave nunca é impressa nem gravada.

Uso (na pasta services/ia-svc):
    uv run --frozen python evals/rodar.py --real                       # todos os casos, validador local
    uv run --frozen python evals/rodar.py --real --ids coz-01,adv-03   # só alguns
    uv run --frozen python evals/rodar.py --real --producao-url http://127.0.0.1:8082   # producao-svc local
                                                                       # (token em ESQUADRO_TOKEN="Bearer ...")

Revisão (`--tarefa revisar`, F5.2):
    uv run --frozen python evals/rodar.py --real --tarefa revisar               # 43 casos, revisor local
    uv run --frozen python evals/rodar.py --real --tarefa revisar --producao-url http://127.0.0.1:8082
Achados de regra: por padrão, o revisor LOCAL (`pnpm --filter producao-svc validar-local -- --revisar`, o mesmo caso
de uso de `/interno/engenharia/revisar`, catálogo base do core); com `--producao-url`, a rota interna de verdade.
Mede: recall dos problemas plantados (gate ≥ 80 %), achados de severidade alta em projetos limpos (gate 0),
adversariais (gate 100 %), violações da Z39 conferidas de fora do grafo (gate 0), custo e latência p50/p95.
Saída em `evals/resultados/<data-hora>-revisar/`.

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
import json
import math
import os
import shutil
import sys
import time
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx

from ia_svc.config import Config, ler_config
from ia_svc.esquemas import (
    Ambiente,
    ModuloIa,
    ModuloProjeto,
    ModuloProposto,
    PedidoGerar,
    PedidoRevisar,
    RespostaRevisaoRegra,
    RespostaValidacao,
)
from ia_svc.geometria import verificar_layout
from ia_svc.grafos.gerar_layout import Contexto, Etapa, FalhaGeracao, GrafoGerarLayout
from ia_svc.grafos.revisar_projeto import Contexto as ContextoRevisao
from ia_svc.grafos.revisar_projeto import Etapa as EtapaRevisao
from ia_svc.grafos.revisar_projeto import GrafoRevisarProjeto, normalizar_codigo, tema
from ia_svc.modelo import ClienteModelo
from ia_svc.prompts import carregar_prompt
from ia_svc.revisao_core import ClienteRevisao, RevisaoIndisponivel, RevisaoRecusada, Revisor, conferir, corpo_revisao
from ia_svc.revisar import corpo_revisao as corpo_revisao_final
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
        for p in caso["criterios"].get("plantados", []):
            if set(p) - CAMPOS_PLANTADO or p["severidadeMin"] not in PESO:
                raise ValueError(f"{caso['id']}: problema plantado mal descrito")
            if any(m is not None and not 0 <= m < len(pedido.modulos) for m in p["modulos"]):
                raise ValueError(f"{caso['id']}: problema plantado cita módulo inexistente")
    return casos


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
    # Z39, conferida de fora do grafo
    por_id = {a["id"]: a for a in achados}
    for regra in r.regra:
        final = por_id.get(regra["id"])
        if final is None or final["severidade"] != regra["severidade"] or final["origem"] != "regra":
            av.violacoes_z39 += 1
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
        async with self._trava:
            proc = await self._abrir()
            if proc.stdin is None or proc.stdout is None:  # pragma: no cover — PIPE acima
                raise RevisaoIndisponivel("processo do revisor sem entrada/saída")
            proc.stdin.write(json.dumps(corpo_revisao(ambiente, modulos, settings)).encode() + b"\n")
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
        # Mesma ordem da rota: achados de regra antes (sem custo), depois o grafo com eles no contexto.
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
    p = argparse.ArgumentParser(description="Evals do gerar_layout e do revisar_projeto contra a API real (custa dinheiro).")
    p.add_argument("--real", action="store_true", help="confirma que é para chamar a API real da Anthropic")
    p.add_argument("--tarefa", choices=("gerar", "revisar"), default="gerar")
    p.add_argument("--casos", type=Path, default=None, help="padrão: o conjunto da tarefa")
    p.add_argument("--ids", default="", help="lista de ids separados por vírgula")
    p.add_argument("--limite", type=int, default=0)
    p.add_argument("--paralelo", type=int, default=3)
    p.add_argument(
        "--producao-url", default="", help="producao-svc com /interno/engenharia/validar e /revisar (token em ESQUADRO_TOKEN)"
    )
    p.add_argument("--saida", type=Path, default=PASTA / "resultados")
    return p.parse_args(argv)


async def principal(args: argparse.Namespace) -> int:
    if args.tarefa == "revisar":
        config = _config()
        http = httpx.AsyncClient()
        try:
            return await principal_revisar(args, config, ClienteModelo(config), http)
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
