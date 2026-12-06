#!/usr/bin/env node
// Ensaio de fumaça SEM o k6: executa o próprio cenarios.js no Node, com uma imitação mínima dos módulos do k6
// (k6, k6/http, k6/data, k6/execution), para conferir rotas, corpos, status, checks e o resumo antes de ir ao CI.
// Não mede carga (é sequencial e de um processo só): latências aqui não valem como resultado do ensaio.
//
// Uso: node testes/carga/fumaca-node.mjs   (variáveis: as do cenarios.js, mais FUMACA_VUS (2), FUMACA_ITERACOES (40),
//      FUMACA_PAUSAS=1 para respeitar as pausas). Sai com código 1 se algum check ou limite falhar.
import { register } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MessageChannel, Worker, receiveMessageOnPort } from "node:worker_threads";

const AQUI = fileURLToPath(new URL(".", import.meta.url));
const VUS = Number(process.env.FUMACA_VUS ?? 2);
const ITERACOES = Number(process.env.FUMACA_ITERACOES ?? 40);
const PAUSAS = process.env.FUMACA_PAUSAS === "1";

// ---------- HTTP síncrono (o k6 é síncrono): um worker faz o fetch e a thread principal espera com Atomics ----------
const sinal = new Int32Array(new SharedArrayBuffer(4));
const { port1, port2 } = new MessageChannel();
const worker = new Worker(`
  const { workerData } = require("node:worker_threads");
  const { porta, sinal } = workerData;
  porta.on("message", async ({ metodo, url, corpo, cabecalhos, timeoutMs }) => {
    const inicio = performance.now();
    let resposta;
    try {
      const r = await fetch(url, { method: metodo, headers: cabecalhos, body: corpo ?? undefined, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      const body = await r.text();
      resposta = { status: r.status, body, headers: Object.fromEntries(r.headers), duracao: performance.now() - inicio };
    } catch (e) {
      resposta = { status: 0, body: "", headers: {}, duracao: performance.now() - inicio, erro: String(e && e.message || e) };
    }
    porta.postMessage(resposta);
    Atomics.store(sinal, 0, 1);
    Atomics.notify(sinal, 0);
  });
`, { eval: true, workerData: { porta: port2, sinal }, transferList: [port2] });
worker.unref();

function requisitar(pedido) {
  Atomics.store(sinal, 0, 0);
  port1.postMessage(pedido);
  Atomics.wait(sinal, 0, 0);
  return receiveMessageOnPort(port1).message;
}

// ---------- métricas ----------
const amostras = [];   // { duracao, falhou, tags }
const checks = { passou: 0, falhou: 0, falhas: new Map() };
let vuAtual = 1;

globalThis.__fumaca = {
  http: {
    request(metodo, url, corpo, params = {}) {
      const r = requisitar({ metodo, url, corpo, cabecalhos: params.headers ?? {}, timeoutMs: 60_000 });
      const esperados = params.responseCallback ?? [];
      const falhou = esperados.length ? !esperados.includes(r.status) : !(r.status >= 200 && r.status < 400);
      amostras.push({ duracao: r.duracao, falhou, tags: params.tags ?? {} });
      if (falhou) console.error(`  ✗ ${metodo} ${url.replace(/^https?:\/\/[^/]+/, "")} → ${r.status} ${r.erro ?? r.body.slice(0, 300)}`);
      return { status: r.status, body: r.body, headers: r.headers, timings: { duration: r.duracao }, json() { return JSON.parse(r.body); } };
    },
    expectedStatuses: (...s) => s,
  },
  check(valor, verificacoes) {
    let ok = true;
    for (const [nome, fn] of Object.entries(verificacoes)) {
      let r = false;
      try { r = !!fn(valor); } catch { r = false; }
      if (r) checks.passou++; else { checks.falhou++; ok = false; checks.falhas.set(nome, (checks.falhas.get(nome) ?? 0) + 1); }
    }
    return ok;
  },
  sleep(s) { if (PAUSAS && s > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000); },
  vu: () => vuAtual,
};

const SHIMS = {
  k6: "const f = globalThis.__fumaca; export const check = f.check; export const sleep = f.sleep; export default { check, sleep };",
  "k6/http": "export default globalThis.__fumaca.http;",
  "k6/data": "export class SharedArray { constructor(_n, fn) { return fn(); } }",
  "k6/execution": "export default { get vu() { return { idInTest: globalThis.__fumaca.vu() }; } };",
};
const ganchos = `
  const SHIMS = ${JSON.stringify(SHIMS)};
  export async function resolve(especificador, contexto, proximo) {
    if (Object.hasOwn(SHIMS, especificador)) return { url: "data:text/javascript," + encodeURIComponent(SHIMS[especificador]), shortCircuit: true };
    return proximo(especificador, contexto);
  }`;
register(`data:text/javascript,${encodeURIComponent(ganchos)}`);

// Globais do k6: __ENV e open() (caminho relativo ao script, como no k6).
const SCRIPT = join(AQUI, "cenarios.js");
globalThis.__ENV = { ...process.env };
globalThis.open = (p) => readFileSync(isAbsolute(p) ? p : resolve(dirname(SCRIPT), p), "utf8");

// ---------- execução: cada VU é uma instância separada do módulo (como os runtimes do k6) ----------
const instancias = [];
for (let v = 1; v <= VUS; v++) {
  vuAtual = v;
  instancias.push(await import(`${pathToFileURL(SCRIPT).href}?vu=${v}`));
}
const inicio = Date.now();
for (let it = 0; it < ITERACOES; it++) {
  for (let v = 1; v <= VUS; v++) { vuAtual = v; instancias[v - 1].default(); }
}
const segundos = (Date.now() - inicio) / 1000;

// ---------- resumo no formato do k6 (o mesmo handleSummary do cenarios.js) ----------
const pctl = (xs, p) => { if (!xs.length) return undefined; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };
function tendencia(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return { count: s.length, avg: s.reduce((a, b) => a + b, 0) / (s.length || 1), min: s[0], med: pctl(s, 50), "p(90)": pctl(s, 90), "p(95)": pctl(s, 95), "p(99)": pctl(s, 99), max: s[s.length - 1] };
}
function avaliar(expr, valores) {
  const m = /^(.+?)(<=|>=|<|>)(.+)$/.exec(expr);
  const v = valores[m[1].trim()], lim = Number(m[3]);
  return { "<": v < lim, "<=": v <= lim, ">": v > lim, ">=": v >= lim }[m[2]] ?? false;
}
const { options } = instancias[0];
const metricas = {};
const total = amostras.length;
metricas.http_reqs = { values: { count: total, rate: total / segundos } };
metricas.http_req_failed = { values: { rate: amostras.filter((a) => a.falhou).length / (total || 1) } };
metricas.checks = { values: { rate: checks.passou / ((checks.passou + checks.falhou) || 1) } };
metricas.iterations = { values: { count: ITERACOES * VUS } };
metricas.vus_max = { values: { max: VUS } };
for (const [nome, limites] of Object.entries(options.thresholds)) {
  const sub = /^(\w+)\{(\w+):([^}]+)\}$/.exec(nome);
  const valores = sub ? tendencia(amostras.filter((a) => a.tags[sub[2]] === sub[3]).map((a) => a.duracao)) : metricas[nome].values;
  metricas[nome] = { values: valores, thresholds: Object.fromEntries(limites.map((l) => [l, { ok: valores.count === 0 || avaliar(l, valores) }])) };
}
const saidas = instancias[0].handleSummary({ metrics: metricas });
for (const [destino, conteudo] of Object.entries(saidas)) {
  if (destino === "stdout") { console.log(conteudo); continue; }
  mkdirSync(dirname(resolve(destino)), { recursive: true });
  writeFileSync(destino, conteudo);
}
const falhasLimite = Object.entries(metricas).flatMap(([n, m]) => Object.entries(m.thresholds ?? {}).filter(([, t]) => !t.ok).map(([l]) => `${n} ${l}`));
if (checks.falhas.size) console.error("checks que falharam:", Object.fromEntries(checks.falhas));
if (falhasLimite.length) console.error("limites que falharam:", falhasLimite);
console.log(`fumaça: ${total} requisições, ${ITERACOES * VUS} iterações, ${checks.falhou} checks falhos, ${segundos.toFixed(1)} s`);
process.exit(checks.falhou || falhasLimite.length ? 1 : 0);
