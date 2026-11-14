// Mede o ganho de otimizada-v1 sobre a rápida no corpus (F4-plano §4.1, SPEC-002 §8).
// Aproveitamento do grupo = Σ área das peças ÷ (chapas × área útil); do projeto = média ponderada pela área.
// Projetos reais anonimizados: arquivos JSON do editor em bench/reais/ (fora do git).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { consolidar, type Projeto, type ResultadoProjeto } from "../src/index";
import { corpusSintetico } from "../test/corpus/corpus";

function medir(r: ResultadoProjeto) {
  const S = r.config, util = (S.sheetL - 2 * S.trim) * (S.sheetW - 2 * S.trim);
  let pecas = 0, chapas = 0, ocupada = 0, grupos = 0, noMinimo = 0;
  for (const g of r.cut) {
    const n = g.resultado.sheets.length, a = g.resultado.sheets.reduce((s, c) => s + c.area, 0);
    chapas += n; pecas += a; ocupada += n * util; grupos++;
    // limite inferior por área (ignora kerf e geometria): nenhuma estratégia usa menos chapas que isso
    if (n === Math.ceil(a / util)) noMinimo++;
  }
  return { chapas, aproveitamento: ocupada ? pecas / ocupada : 1, grupos, noMinimo };
}

const reais = (): Projeto[] => {
  const dir = join(__dirname, "reais");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Projeto);
};

it("ganho da otimizada-v1 sobre a rápida", () => {
  const linhas: string[] = [];
  let somaGanho = 0, n = 0, economia = 0, chapasR = 0, grupos = 0, minR = 0, minO = 0;
  const tempos: number[] = [];
  for (const p of [...corpusSintetico(), ...reais()]) {
    const r = medir(consolidar(p));
    const t0 = performance.now();
    const o = medir(consolidar({ ...p, settings: { ...(p.settings ?? {}), corte: "otimizada-v1" } }));
    tempos.push(performance.now() - t0);
    const ganho = (o.aproveitamento - r.aproveitamento) * 100;
    somaGanho += ganho; n++; economia += r.chapas - o.chapas; chapasR += r.chapas;
    grupos += r.grupos; minR += r.noMinimo; minO += o.noMinimo;
    linhas.push(`${p.name.padEnd(16)} rápida ${String(r.chapas).padStart(3)} ch ${(r.aproveitamento * 100).toFixed(1)} % · otimizada ${String(o.chapas).padStart(3)} ch ${(o.aproveitamento * 100).toFixed(1)} % · ${ganho >= 0 ? "+" : ""}${ganho.toFixed(1)} pp`);
    expect(o.chapas).toBeLessThanOrEqual(r.chapas);
  }
  tempos.sort((a, b) => a - b);
  console.log([...linhas, "",
    `Projetos: ${n} · ganho médio: ${(somaGanho / n).toFixed(2)} pp · chapas: ${chapasR} → ${chapasR - economia} (−${economia})`,
    `Grupos no mínimo teórico (limite por área): rápida ${minR}/${grupos} · otimizada ${minO}/${grupos}`,
    `Tempo da otimizada (projeto inteiro, Node): mediana ${tempos[Math.floor(n / 2)]!.toFixed(0)} ms · máx ${tempos.at(-1)!.toFixed(0)} ms`].join("\n"));
});
