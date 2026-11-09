#!/usr/bin/env node
// Uso:
//   node .claude/skills/roteador-modelos/classificar.mjs --tarefa "corrigir o texto do botão Entrar" [--arquivos a.ts,b.ts] [--json]
//   node .claude/skills/roteador-modelos/classificar.mjs --escalar medio
// Lê o grafo do graphify em graphify-out/graph.json (raiz do repositório). Sem grafo, decide só pelo texto.
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { classificar, escalar, indexarGrafo, NIVEIS } from "./roteador.mjs";

const args = process.argv.slice(2);
const valor = (nome) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : undefined; };

if (args.includes("--escalar")) {
  const n = escalar(valor("--escalar"));
  console.log(JSON.stringify({ nivel: n, ...NIVEIS[n] }));
  process.exit(0);
}

const tarefa = valor("--tarefa");
if (!tarefa) {
  console.error('informe a tarefa: --tarefa "descrição"');
  process.exit(2);
}
const arquivos = (valor("--arquivos") ?? "").split(",").map((s) => s.trim()).filter(Boolean);

let raiz = process.cwd();
try { raiz = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(); } catch { /* fora de um repositório git */ }
const caminho = join(raiz, "graphify-out", "graph.json");
const indice = existsSync(caminho) ? indexarGrafo(JSON.parse(readFileSync(caminho, "utf8"))) : null;

const r = classificar({ tarefa, arquivos }, indice);

// Grafo velho? Avisa quantos commits atrás ele foi gerado.
let defasagem = null;
if (indice?.commit) {
  try { defasagem = Number(execFileSync("git", ["rev-list", "--count", `${indice.commit}..HEAD`], { encoding: "utf8", cwd: raiz }).trim()); } catch { /* commit não existe mais */ }
}

if (args.includes("--json")) {
  console.log(JSON.stringify({ ...r, grafoDefasadoEmCommits: defasagem }, null, 2));
} else {
  console.log(`nível: ${r.nivel} → agente ${r.agente} (modelo ${r.modelo}) · pontos ${r.pontos}`);
  for (const m of r.motivos) console.log(`  ${m}`);
  if (r.arquivos.length) console.log(`  arquivos: ${r.arquivos.join(", ")}`);
  if (r.impacto) console.log(`  impacto: ${r.impacto.dependentes.length} dependentes, ${r.impacto.comunidades} comunidades`);
  if (defasagem) console.log(`  aviso: grafo gerado ${defasagem} commit(s) atrás — atualize com o graphify`);
}
