// Ensaio de carga do Esquadro 3D (F6.1; RNF-001, RNF-004; SLOs em docs/12-observabilidade/observabilidade.md §1).
//
// Usuários virtuais (VUs) usam o editor pelo BFF, o caminho real: cookie de sessão → BFF → projeto-svc/producao-svc.
// Cada VU fica numa empresa sorteada de forma determinística (permutação com SEMENTE) entre as 150 semeadas e, a cada
// iteração, faz UMA ação sorteada com pesos realistas, seguida de uma pausa de "pensar" do usuário.
// Nenhuma chamada à IA (ia-svc fica fora: custa crédito).
//
// Grupos de métrica (tag "grupo"), com os limites iguais aos SLOs:
//   leitura     GET da API                                      p95 < 300 ms   (RNF-004)
//   escrita     mutações (PUT, op-log, emissão, link)           p95 < 800 ms   (RNF-004)
//   corte       plano de corte calculado no servidor (DXF)      p95 < 2 s      (RNF-001; projetos ≤ 300 peças)
//   exportacao  arquivos síncronos (proposta, etiquetas, CSV)   p99 < 60 s     (SLO de exportação, SPEC-005)
//   e http_req_failed < 0,5 % no total.
//
// Variáveis: BASE_URL, VUS (40), DURACAO (10m), SEMENTE, PAUSA_MIN_S (1), PAUSA_MAX_S (3), ARQ_TOKENS, ARQ_SEMENTE,
//            RESULTADO_DIR (onde gravar resumo.md e resumo.json).
import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import exec from "k6/execution";

const BASE = (__ENV.BASE_URL || "http://127.0.0.1:8080").replace(/\/$/, "");
const ORIGEM = __ENV.ORIGEM || BASE;   // o BFF compara o Origin das escritas com o APP_URL
const VUS = inteiro(__ENV.VUS, 40);
const DURACAO = __ENV.DURACAO || "10m";
const SEMENTE = inteiro(__ENV.SEMENTE, 20261206);
const PAUSA_MIN_S = Number(__ENV.PAUSA_MIN_S || 1);
const PAUSA_MAX_S = Number(__ENV.PAUSA_MAX_S || 3);
const DIR = __ENV.CARGA_DIR || ".saida";
const ARQ_TOKENS = __ENV.ARQ_TOKENS || `${DIR}/tokens.json`;
const ARQ_SEMENTE = __ENV.ARQ_SEMENTE || `${DIR}/semente.json`;
const RESULTADO_DIR = __ENV.RESULTADO_DIR || ".";

function inteiro(v, padrao) {
  const n = v === undefined || v === "" ? padrao : Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`valor inteiro positivo esperado, recebido: ${v}`);
  return n;
}

/** Gerador pseudoaleatório determinístico (mulberry32). */
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Sessões (emissor) + base semeada, juntas por empresa. SharedArray: uma cópia só, compartilhada pelos VUs.
const EMPRESAS = new SharedArray("empresas", () => {
  const t = JSON.parse(open(ARQ_TOKENS));
  const s = JSON.parse(open(ARQ_SEMENTE));
  const porIndice = new Map(t.empresas.map((e) => [e.indice, e]));
  return s.empresas.map((e) => {
    const sessoes = porIndice.get(e.indice);
    if (!sessoes) throw new Error(`empresa ${e.indice} sem sessão no tokens.json`);
    const cookies = {};
    for (const [papel, v] of Object.entries(sessoes.papeis)) cookies[papel] = v.cookie;
    return { ...e, cookies };
  });
});

// Permutação determinística das empresas: VU n → PERMUTACAO[(n − 1) mod 150]. Com até 150 VUs, nenhum par de VUs
// divide empresa (logo, nenhum conflito de revisão entre VUs); acima disso, as empresas passam a ser compartilhadas.
const PERMUTACAO = (() => {
  const p = Array.from({ length: EMPRESAS.length }, (_, i) => i);
  const r = mulberry32(SEMENTE);
  for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  return p;
})();

/** Ações do usuário e seus pesos (somam 100). */
const ACOES = [
  { nome: "abrir-editor", peso: 32, fn: abrirEditor },          // lista, projeto, catálogo, empresa, assinatura
  { nome: "sincronizar-oplog", peso: 20, fn: sincronizarOpLog }, // salvamento automático do editor (op-log)
  { nome: "salvar-projeto", peso: 10, fn: salvarProjeto },       // PUT do documento inteiro (If-Match)
  { nome: "calcular-corte", peso: 10, fn: calcularCorte },       // plano de corte no servidor (DXF)
  { nome: "emitir-orcamento", peso: 8, fn: emitirOrcamento },    // emite, gera o link e abre a proposta pública
  { nome: "proposta-publica", peso: 12, fn: propostaPublica },   // o cliente final abre o link recebido
  { nome: "exportar", peso: 8, fn: exportar },                   // proposta, etiquetas e lista de corte
];
const PESO_TOTAL = ACOES.reduce((s, a) => s + a.peso, 0);

const GRUPOS = { leitura: "p(95)<300", escrita: "p(95)<800", corte: "p(95)<2000", exportacao: "p(99)<60000" };
const ROTAS = [
  "projetos.listar", "projetos.obter", "projetos.orcamentos", "catalogo.itens", "catalogo.compatibilidade", "empresa.obter",
  "assinatura.obter", "projetos.salvar", "projetos.operacoes", "orcamentos.emitir", "orcamentos.link", "publico.proposta",
  "exportacoes.dxf", "exportacoes.proposta", "exportacoes.etiquetas", "exportacoes.csv",
];

export const options = {
  scenarios: {
    editor: { executor: "constant-vus", vus: VUS, duration: DURACAO, gracefulStop: "30s" },
  },
  thresholds: {
    http_req_failed: ["rate<0.005"],
    checks: ["rate>0.995"],
    ...Object.fromEntries(Object.entries(GRUPOS).map(([g, limite]) => [`http_req_duration{grupo:${g}}`, [limite]])),
    // Só para o resumo por rota (sempre passam): sem um limite, o k6 não separa a submétrica.
    ...Object.fromEntries(ROTAS.map((r) => [`http_req_duration{rota:${r}}`, ["max>=0"]])),
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max", "count"],
  tags: { ensaio: "f6.1" },
  noCookiesReset: true,
};

// ---------- estado do VU ----------
let rng;
let empresa;
let dispositivo;
let seq = 0;
let primeira = true;

function preparar() {
  if (empresa) return;
  const vu = exec.vu.idInTest;
  empresa = EMPRESAS[PERMUTACAO[(vu - 1) % PERMUTACAO.length]];
  rng = mulberry32((SEMENTE ^ (vu * 0x9e3779b1)) >>> 0);
  // dispositivo único por VU e por execução: o op-log ignora seq repetida do mesmo dispositivo (idempotência).
  dispositivo = `carga-${Date.now().toString(36)}-vu${vu}`;
}

const sortear = (lista) => lista[Math.floor(rng() * lista.length)];

// ---------- HTTP ----------
function chamar(metodo, caminho, { corpo, papel = "projetista", grupo, rota, cabecalhos = {}, esperado = [200], anonimo = false } = {}) {
  const headers = { accept: "application/json", ...cabecalhos };
  if (!anonimo) headers.cookie = empresa.cookies[papel];
  if (corpo !== undefined) headers["content-type"] = "application/json";
  if (metodo !== "GET") headers.origin = ORIGEM;
  const r = http.request(metodo, BASE + caminho, corpo === undefined ? null : JSON.stringify(corpo), {
    headers, tags: { grupo, rota, name: rota }, responseCallback: http.expectedStatuses(...esperado), timeout: "60s",
  });
  check(r, { [`${rota}: status ${esperado.join("/")}`]: (x) => esperado.includes(x.status) }, { grupo, rota });
  return r;
}

function json(r) {
  try { return r.json(); } catch { return null; }
}

function obterProjeto(id, papel = "projetista") {
  const r = chamar("GET", `/v1/projetos/${id}`, { papel, grupo: "leitura", rota: "projetos.obter" });
  return r.status === 200 ? json(r) : null;
}

// ---------- ações ----------
function abrirEditor() {
  chamar("GET", "/v1/projetos?limite=100", { grupo: "leitura", rota: "projetos.listar" });
  chamar("GET", "/v1/assinatura", { grupo: "leitura", rota: "assinatura.obter" });
  chamar("GET", "/v1/empresa", { grupo: "leitura", rota: "empresa.obter" });
  chamar("GET", "/v1/catalogo/itens", { grupo: "leitura", rota: "catalogo.itens" });
  chamar("GET", "/v1/catalogo/compatibilidade", { grupo: "leitura", rota: "catalogo.compatibilidade" });
  const id = sortear(empresa.projetos);
  obterProjeto(id);
  chamar("GET", `/v1/projetos/${id}/orcamentos`, { grupo: "leitura", rota: "projetos.orcamentos" });
}

function sincronizarOpLog() {
  const id = sortear(empresa.projetos);
  const n = 1 + Math.floor(rng() * 5);
  const operacoes = [];
  for (let k = 0; k < n; k++) {
    seq++;
    operacoes.push({
      seq,
      comando: k % 2 === 0
        ? { t: "cliente.alterar", campos: { phone: `11 9${String(seq).padStart(8, "0").slice(-8)}` } }
        : { t: "projeto.renomear", nome: `Projeto de carga ${empresa.indice + 1} · alteração ${seq}` },
    });
  }
  const r = chamar("POST", `/v1/projetos/${id}/operacoes`, { corpo: { dispositivoId: dispositivo, operacoes }, grupo: "escrita", rota: "projetos.operacoes" });
  const j = json(r);
  check(j, { "op-log: todas as operações aplicadas": (x) => !!x && x.aplicadas === n && x.rejeitadas.length === 0 });
}

function salvarProjeto() {
  const id = sortear(empresa.projetos);
  const atual = obterProjeto(id);
  if (!atual) return;
  const projeto = { ...atual.projeto, client: { ...atual.projeto.client, addr: `Rua do Ensaio, ${Math.floor(rng() * 9999) + 1}` } };
  chamar("PUT", `/v1/projetos/${id}`, { corpo: { projeto }, cabecalhos: { "if-match": `"${atual.rev}"` }, grupo: "escrita", rota: "projetos.salvar" });
}

function calcularCorte() {
  const id = sortear(empresa.projetos);
  const atual = obterProjeto(id, "producao");
  if (!atual) return;
  const r = chamar("GET", `/v1/exportacoes/dxf?projetoId=${encodeURIComponent(id)}&rev=${atual.rev}`,
    { papel: "producao", grupo: "corte", rota: "exportacoes.dxf", cabecalhos: { accept: "*/*" } });
  check(r, { "corte: DXF com chapas": (x) => x.status !== 200 || (typeof x.body === "string" && x.body.includes("CHAPA")) });
}

function emitirOrcamento() {
  // Nunca no projeto do orçamento semeado: a proposta semeada continua válida para as outras ações.
  const candidatos = empresa.projetos.filter((p) => p !== empresa.projetoOrcamento);
  const id = sortear(candidatos.length ? candidatos : empresa.projetos);
  const atual = obterProjeto(id, "dono");
  if (!atual) return;
  const orc = chamar("POST", "/v1/orcamentos", { papel: "dono", corpo: { projetoId: id, rev: atual.rev }, grupo: "escrita", rota: "orcamentos.emitir", esperado: [201] });
  const o = json(orc);
  if (orc.status !== 201 || !o) return;
  const link = chamar("POST", `/v1/orcamentos/${o.id}/link`, { papel: "dono", grupo: "escrita", rota: "orcamentos.link", esperado: [201] });
  const l = json(link);
  if (link.status !== 201 || !l) return;
  sleep(0.5 + rng());   // o cliente abre o link um pouco depois
  chamar("GET", `/v1/publico/propostas/${l.token}`, { anonimo: true, grupo: "leitura", rota: "publico.proposta" });
}

function propostaPublica() {
  chamar("GET", `/v1/publico/propostas/${empresa.tokenProposta}`, { anonimo: true, grupo: "leitura", rota: "publico.proposta" });
}

function exportar() {
  chamar("GET", `/v1/exportacoes/proposta?orcamentoId=${empresa.orcamentoId}`,
    { grupo: "exportacao", rota: "exportacoes.proposta", cabecalhos: { accept: "*/*" } });
  const id = sortear(empresa.projetos);
  const atual = obterProjeto(id, "producao");
  if (!atual) return;
  const tipo = rng() < 0.5 ? "etiquetas" : "csv";
  chamar("GET", `/v1/exportacoes/${tipo}?projetoId=${encodeURIComponent(id)}&rev=${atual.rev}`,
    { papel: "producao", grupo: "exportacao", rota: `exportacoes.${tipo}`, cabecalhos: { accept: "*/*" } });
}

const pausa = () => sleep(PAUSA_MIN_S + rng() * Math.max(0, PAUSA_MAX_S - PAUSA_MIN_S));

export default function () {
  preparar();
  if (primeira) { primeira = false; sleep(rng() * PAUSA_MAX_S); }   // espalha a chegada dos VUs
  let x = rng() * PESO_TOTAL;
  const acao = ACOES.find((a) => (x -= a.peso) < 0) ?? ACOES[0];
  acao.fn();
  pausa();
}

// ---------- resumo (Markdown para o $GITHUB_STEP_SUMMARY e JSON como artefato) ----------
const ms = (v) => (typeof v === "number" ? `${v.toFixed(v < 10 ? 1 : 0)} ms` : "—");
const pct = (v) => (typeof v === "number" ? `${(v * 100).toFixed(2).replace(".", ",")} %` : "—");

function situacao(m) {
  if (!m || !m.thresholds) return "—";
  return Object.values(m.thresholds).every((t) => t.ok) ? "ok" : "**FALHOU**";
}

export function resumoMarkdown(data) {
  const m = data.metrics;
  const linhas = [];
  const vus = m.vus_max ? m.vus_max.values.max : VUS;
  linhas.push("## Ensaio de carga (F6.1)", "");
  linhas.push(`Alvo: \`${BASE}\` · ${vus} VUs · duração ${DURACAO} · semente ${SEMENTE} · ${EMPRESAS.length} empresas`, "");
  linhas.push("### Limites (SLOs)", "", "| Métrica | Limite | Medido | Requisições | Situação |", "|---|---|---|---|---|");
  for (const [g, limite] of Object.entries(GRUPOS)) {
    const s = m[`http_req_duration{grupo:${g}}`];
    const est = limite.slice(0, limite.indexOf("<"));
    const v = s ? s.values[est] : undefined;
    linhas.push(`| duração · ${g} | ${est} < ${limite.split("<")[1]} ms | ${ms(v)} | ${s ? s.values.count : 0} | ${situacao(s)} |`);
  }
  const f = m.http_req_failed;
  linhas.push(`| http_req_failed | < 0,5 % | ${pct(f && f.values.rate)} | ${m.http_reqs ? m.http_reqs.values.count : 0} | ${situacao(f)} |`);
  const c = m.checks;
  linhas.push(`| checks | > 99,5 % | ${pct(c && c.values.rate)} | — | ${situacao(c)} |`, "");
  linhas.push("### Por rota", "", "| Rota | Requisições | mediana | p95 | p99 | máx. |", "|---|---|---|---|---|---|");
  for (const r of ROTAS) {
    const s = m[`http_req_duration{rota:${r}}`];
    if (!s || !s.values.count) continue;
    linhas.push(`| ${r} | ${s.values.count} | ${ms(s.values.med)} | ${ms(s.values["p(95)"])} | ${ms(s.values["p(99)"])} | ${ms(s.values.max)} |`);
  }
  const reqs = m.http_reqs ? m.http_reqs.values : {};
  linhas.push("", `Vazão: ${reqs.rate ? reqs.rate.toFixed(1).replace(".", ",") : "—"} req/s · iterações: ${m.iterations ? m.iterations.values.count : 0}`);
  linhas.push("", "> Máquina do GitHub com a CPU dos serviços limitada à da VPS (2 núcleos); não é a VPS. Veja testes/carga/README.md.");
  return linhas.join("\n") + "\n";
}

export function handleSummary(data) {
  const md = resumoMarkdown(data);
  return {
    stdout: md,
    [`${RESULTADO_DIR}/resumo.md`]: md,
    [`${RESULTADO_DIR}/resumo.json`]: JSON.stringify(data, null, 2),
  };
}
