// Fase F0 — testes de caracterização (docs/09-qualidade/tdd-estrategia.md §2).
// Extrai as funções de domínio do protótipo esquadro.html, executa-as num sandbox
// sem DOM (IDs determinísticos, catálogo customizado vazio) e grava golden files
// com ENTRADA + SAÍDA. O @esquadro/core precisa reproduzir essas saídas.
//
// Uso: node tools/caracterizacao/extrair.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const htmlPath = join(raiz, "esquadro.html");
const destino = join(raiz, "packages", "core", "test", "caracterizacao");

const html = readFileSync(htmlPath, "utf8");
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const fonte = scripts.find((s) => s.includes("function buildParts"));
if (!fonte) throw new Error("Script principal do protótipo não encontrado");

// ---------- extração de declarações por nome (scanner com strings/templates/comentários) ----------
function fimDeclaracao(src, inicio, modo) {
  // modo "func": termina no fechamento da primeira chave de nível 0
  // modo "const": termina no primeiro ';' de nível 0
  let i = inicio, prof = 0, abriu = false;
  const pilhaTemplate = []; // profundidade em que cada ${ foi aberto
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === "/" && d === "/") { i = src.indexOf("\n", i); if (i < 0) i = src.length; continue; }
    if (c === "/" && d === "*") { i = src.indexOf("*/", i + 2) + 2; continue; }
    if (c === '"' || c === "'") {
      i++;
      while (src[i] !== c) { if (src[i] === "\\") i++; i++; }
      i++; continue;
    }
    if (c === "`") { i = lerTemplate(i + 1); continue; }
    if (c === "}" && pilhaTemplate.length && prof === pilhaTemplate[pilhaTemplate.length - 1]) {
      pilhaTemplate.pop(); i = lerTemplate(i + 1); continue; // fecha ${...} e volta ao texto do template
    }
    if (c === "{" || c === "(" || c === "[") { prof++; abriu = abriu || c === "{"; }
    if (c === "}" || c === ")" || c === "]") {
      prof--;
      if (modo === "func" && abriu && prof === 0 && c === "}") return i + 1;
    }
    if (modo === "const" && c === ";" && prof === 0) return i + 1;
    i++;
  }
  throw new Error("Fim de declaração não encontrado");

  function lerTemplate(j) {
    while (j < src.length) {
      if (src[j] === "\\") { j += 2; continue; }
      if (src[j] === "`") return j + 1;
      if (src[j] === "$" && src[j + 1] === "{") { pilhaTemplate.push(prof); return j + 2; }
      j++;
    }
    throw new Error("Template não terminado");
  }
}

function extrair(nome) {
  const reFunc = new RegExp(`^(async\\s+)?function\\s+${nome}\\s*\\(`, "m");
  const reConst = new RegExp(`^const\\s+${nome}\\s*=`, "m");
  let m = reFunc.exec(fonte);
  if (m) return fonte.slice(m.index, fimDeclaracao(fonte, m.index, "func"));
  m = reConst.exec(fonte);
  if (m) return fonte.slice(m.index, fimDeclaracao(fonte, m.index, "const"));
  throw new Error(`Declaração não encontrada: ${nome}`);
}

const nomes = [
  "num", "norm", "clamp", "TIPOS", "CATALOG_BASE", "chapaPreco", "TYPES", "DEF_SETTINGS",
  "newModule", "demoProject", "hingeHoles", "buildParts", "hardwareFor", "packSheets", "computeAll",
];
const corpo = nomes.map(extrair).join("\n\n");
// fixProject é "function" mas usa newModule/TYPES/DEF_SETTINGS — também extraída
const fixProjectSrc = extrair("fixProject");

const sandboxSrc = `"use strict";
let __seq = 0;
const uid = () => "id" + String(++__seq).padStart(4, "0");
let customCatalog = [];
const catalog = () => [...CATALOG_BASE, ...customCatalog];
const item = ref => catalog().find(i => i.ref === ref) || null;
${corpo}
${fixProjectSrc}
return {
  TYPES, DEF_SETTINGS, CATALOG_BASE, newModule, demoProject, hingeHoles, buildParts,
  hardwareFor, packSheets, computeAll, fixProject, chapaPreco,
  reiniciarIds: () => { __seq = 0; },
};`;
const P0 = new Function(sandboxSrc)();

// ---------- projetos de referência ----------
function rng(semente) { // mulberry32
  let a = semente >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const tipos = Object.keys(P0.TYPES);
const chapas = ["DTX-BRD", "DTX-HAN", "DTX-FRP", "DTX-CSG", "ARC-BSP", "ARC-GIA", "GUA-LOU", "BER-AZP"];
const dobradicas = ["BLM-71B3550", "HTT-8645I", "FGV-DOB35-AMT"];
const corredicas = ["FGV-TEL-45", "BLM-MOV-40", "BLM-TBX-ANT"];
const puxadores = ["HAF-PERF-160", "HAF-BOT-ESC", "GEN-CAVA"];

function projeto(nome, room, settings, modulos) {
  return P0.fixProject({ id: "proj-" + nome, name: nome, client: {}, room, settings, modules: modulos });
}

function projetoAleatorio(n) {
  const r = rng(1000 + n);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const settings = {
    kerf: pick([0, 3, 4, 5]),
    trim: pick([0, 10, 15]),
    chargeMode: pick(["inteira", "inteira", "area"]),
    perdaFita: pick([0, 10, 15]),
    margem: pick([20, 35, 50]),
    impostos: pick([0, 6, 12, 80]),
    descontoVista: pick([0, 5, 10]),
    moM2: pick([100, 135, 180]),
  };
  if (n % 5 === 0) Object.assign(settings, { sheetL: 2440, sheetW: 1220 });
  const qtd = int(1, 9);
  const mods = [];
  let x = 0;
  for (let i = 0; i < qtd; i++) {
    const type = tipos[(n + i) % tipos.length];
    const T = P0.TYPES[type];
    const t = pick([15, 18, 18, 25]);
    const over = {
      nome: `${T.nome} ${i + 1}`, x,
      w: Math.max(300, Math.round((T.w * (0.6 + r() * 0.8)) / 10) * 10),
      h: type === "tampo" ? T.h : Math.max(200, Math.round((T.h * (0.7 + r() * 0.5)) / 10) * 10),
      d: type === "painel" ? T.d : Math.max(250, Math.round((T.d * (0.8 + r() * 0.4)) / 10) * 10),
      t, mat: pick(chapas), matF: pick(chapas), hinge: pick(dobradicas), slide: pick(corredicas), handle: pick(puxadores),
    };
    if (!T.panel && !T.top) {
      Object.assign(over, { doors: int(0, 4), drawers: int(0, 5), shelves: int(0, 4), div: int(0, 3), drawerPos: pick(["topo", "base"]) });
    }
    mods.push(P0.newModule(type, over));
    x += over.w;
  }
  // overrides de peça em alguns módulos (RF-005)
  if (n % 3 === 0) {
    const alvo = mods[0];
    const pecas = P0.buildParts(alvo);
    const p = pecas[Math.min(1, pecas.length - 1)];
    alvo.ov = { [p.key]: { edges: [1, 1, 1, 1], mat: "BER-VSL", ops: [{ k: "furo", x: 50, y: 50, d: 8 }] } };
  }
  return projeto("aleatorio-" + String(n).padStart(2, "0"), { w: 4000, d: 3000, h: 2700 }, settings, mods);
}

P0.reiniciarIds();
const projetos = [];
projetos.push(P0.fixProject(P0.demoProject()));
for (let n = 1; n <= 17; n++) projetos.push(projetoAleatorio(n));
// casos de borda escolhidos à mão
projetos.push(projeto("borda-peca-nao-cabe", { w: 4000, d: 3000, h: 2700 }, {},
  [P0.newModule("painel", { w: 3000, h: 2000, mat: "DTX-HAN", matF: "DTX-HAN" }), P0.newModule("nicho", { x: 3000 })]));
projetos.push(projeto("borda-espessura-sem-preco", { w: 4000, d: 3000, h: 2700 }, { chargeMode: "area" },
  [P0.newModule("estante", { t: 25, mat: "DTX-FRP", matF: "DTX-FRP" }), P0.newModule("balcao", { x: 1000, mat: "REF-INEXISTENTE" })]));
projetos.push(projeto("borda-gavetas-na-base", { w: 4000, d: 3000, h: 2700 }, { kerf: 0, trim: 0 },
  [P0.newModule("torre", { doors: 3, drawers: 4, drawerPos: "base", shelves: 5, div: 2 })]));

// ---------- serialização ----------
const serial = (R) => ({
  parts: R.parts,
  hw: R.hw,
  hwLines: R.hwLines.map(({ ref, q, unit, cost }) => ({ ref, q, unit, cost })),
  lines: R.lines.map(({ it, ...resto }) => resto),
  cut: R.cut.map((c) => ({
    mat: c.g.mat, t: c.g.t, area: c.area, wood: !!c.wood,
    sheets: c.res.sheets.map((s) => ({
      area: s.area,
      used: s.used.map((u) => ({ x: u.x, y: u.y, w: u.w, h: u.h, rot: u.rot, code: u.p.part.code })),
      free: s.free,
    })),
    over: c.res.over.map((p) => p.part.code),
  })),
  matCost: R.matCost, fitaCost: R.fitaCost, hwCost: R.hwCost, mo: R.mo, custo: R.custo,
  comMargem: R.comMargem, total: R.total, vista: R.vista,
  perMod: R.perMod.map(({ m, value }) => ({ id: m.id, value })),
  areaPecas: R.areaPecas, frontArea: R.frontArea,
});

const entradaCongelada = (p) => JSON.parse(JSON.stringify(p));
const casos = projetos.map((p) => {
  const entrada = entradaCongelada(p);
  const saida = serial(P0.computeAll(entradaCongelada(p)));
  return { nome: p.name, entrada, saida };
});

const furacao = [];
for (const L of [201, 500, 700, 900, 901, 1500, 1600, 1601, 2000, 2001, 2297, 2700])
  for (const left of [true, false]) furacao.push({ L, W: 397, left, saida: P0.hingeHoles(L, 397, left) });

const precos = [];
for (const it of P0.CATALOG_BASE) for (const t of [3, 6, 15, 18, 25]) precos.push({ ref: it.ref, t, saida: P0.chapaPreco(it, t) });
precos.push({ ref: null, t: 18, saida: P0.chapaPreco(null, 18) });

const sha = createHash("sha256").update(html).digest("hex");
const manifesto = {
  geradoPor: "tools/caracterizacao/extrair.mjs",
  prototipo: "esquadro.html",
  prototipoSha256: sha,
  funcoes: nomes.concat("fixProject"),
  projetos: casos.length,
};

mkdirSync(destino, { recursive: true });
const grava = (arq, obj) => writeFileSync(join(destino, arq), JSON.stringify(obj, null, 1) + "\n");
grava("manifesto.json", manifesto);
grava("projetos.golden.json", casos);
grava("furacao.golden.json", furacao);
grava("precos.golden.json", precos);
grava("padroes.golden.json", { TYPES: P0.TYPES, DEF_SETTINGS: P0.DEF_SETTINGS, CATALOG_BASE: P0.CATALOG_BASE });

const resumo = casos.map((c) => `${c.nome.padEnd(28)} módulos=${String(c.entrada.modules.length).padStart(2)} peças=${String(c.saida.parts.length).padStart(4)} chapas=${c.saida.cut.reduce((a, g) => a + g.sheets.length, 0)} sobra=${c.saida.cut.reduce((a, g) => a + g.over.length, 0)} total=${c.saida.total.toFixed(2)}`);
console.log(resumo.join("\n"));
console.log(`\n${casos.length} projetos, ${furacao.length} casos de furação, ${precos.length} preços → ${destino}`);
console.log(`protótipo sha256 ${sha.slice(0, 16)}…`);
