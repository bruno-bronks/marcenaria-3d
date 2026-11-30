"""Evals do grafo `gerar_layout` (SPEC-006 R14; F5 A5 e A7) CONTRA A API REAL da Anthropic — custam dinheiro.

Só roda com `--real` E com `ANTHROPIC_API_KEY` no ambiente; sem isso, sai com código 2 e não chama nada. Não é
coletado pelo pytest (fica fora de `tests/` e não se chama `test_*`). A chave nunca é impressa nem gravada.

Uso (na pasta services/ia-svc):
    uv run --frozen python evals/rodar.py --real                       # todos os casos, validador local
    uv run --frozen python evals/rodar.py --real --ids coz-01,adv-03   # só alguns
    uv run --frozen python evals/rodar.py --real --producao-url http://127.0.0.1:8082   # producao-svc local
                                                                       # (token em ESQUADRO_TOKEN="Bearer ...")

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

from ia_svc.config import ler_config
from ia_svc.esquemas import Ambiente, ModuloIa, ModuloProposto, PedidoGerar, RespostaValidacao
from ia_svc.geometria import verificar_layout
from ia_svc.grafos.gerar_layout import Contexto, Etapa, FalhaGeracao, GrafoGerarLayout
from ia_svc.modelo import ClienteModelo
from ia_svc.prompts import carregar_prompt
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


def argumentos(argv: Sequence[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Evals do gerar_layout contra a API real (custa dinheiro).")
    p.add_argument("--real", action="store_true", help="confirma que é para chamar a API real da Anthropic")
    p.add_argument("--casos", type=Path, default=CASOS)
    p.add_argument("--ids", default="", help="lista de ids separados por vírgula")
    p.add_argument("--limite", type=int, default=0)
    p.add_argument("--paralelo", type=int, default=3)
    p.add_argument("--producao-url", default="", help="producao-svc com /interno/engenharia/validar (token em ESQUADRO_TOKEN)")
    p.add_argument("--saida", type=Path, default=PASTA / "resultados")
    return p.parse_args(argv)


async def principal(args: argparse.Namespace) -> int:
    casos = carregar_casos(args.casos)
    if args.ids:
        ids = set(args.ids.split(","))
        casos = [c for c in casos if c["id"] in ids]
    if args.limite:
        casos = casos[: args.limite]
    env = {
        "OIDC_ISSUER": "http://localhost",
        "OIDC_AUDIENCE": "evals",
        **{k: v for k, v in os.environ.items() if k in ("ANTHROPIC_API_KEY", "IA_MODELO", "IA_ESFORCO", "COTACAO_USD_BRL")},
    }
    config = ler_config(env)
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
