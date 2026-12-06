#!/usr/bin/env node
// Dados de EXEMPLO para ver a página localmente — nunca vão para o ramo status nem para o Pages.
//   node status/exemplo.mjs            → regrava status/test/fixtures/diario-exemplo.json (data fixa, determinístico)
//   node status/exemplo.mjs --servir   → serve status/pagina em http://127.0.0.1:4173 com um exemplo terminando agora
// Os dados passam pela mesma agregação da produção (agregar.mjs), com quedas simuladas e um componente novo.
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { agregar } from "./agregar.mjs";

const AQUI = fileURLToPath(new URL(".", import.meta.url));
const NOMES = { site: "Site", api: "API", login: "Login", mcp: "Conector do Claude" };

/** PRNG determinístico (mulberry32). */
function aleatorio(semente) {
  return () => {
    semente = (semente + 0x6d2b79f5) | 0;
    let t = Math.imul(semente ^ (semente >>> 15), 1 | semente);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function gerarExemplo(fim) {
  const sorte = aleatorio(20261206);
  const passo = 5 * 60_000;
  const n = 90 * 288;
  const inicio = fim - (n - 1) * passo;
  const quedas = [   // [componente, início (amostras antes do fim), duração em amostras]
    ["api", 60 * 288, 9], ["login", 41 * 288 + 100, 40], ["site", 12 * 288, 3], ["api", 3 * 288 + 20, 2], ["mcp", 2, 2],
  ];
  let estado = { historico: null, diario: null };
  for (let i = 0; i < n; i++) {
    const t = inicio + i * passo;
    const restantes = n - 1 - i;
    const componentes = {};
    for (const id of Object.keys(NOMES)) {
      if (id === "mcp" && restantes > 30 * 288) continue;   // conector entrou na sonda há 30 dias
      const caido = quedas.some(([c, ini, dur]) => c === id && restantes <= ini && restantes > ini - dur);
      const passageira = !caido && sorte() < 0.003;           // falha que passou na nova tentativa
      componentes[id] = {
        nome: NOMES[id], ok: !caido, ms: Math.round(150 + sorte() * 400), tentativas: caido || passageira ? 2 : 1,
        ...(caido ? { motivo: id === "api" ? "HTTP 502 na API" : "tempo esgotado (10 s)" } : {}),
      };
    }
    estado = agregar({ ...estado, amostra: { versao: 1, em: new Date(t).toISOString(), componentes } });
  }
  return estado.diario;
}

async function servir() {
  const diario = JSON.stringify(gerarExemplo(Math.floor(Date.now() / 300_000) * 300_000));
  const tipos = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json" };
  const arquivos = new Set(["index.html", "estilo.css", "status.js"]);
  createServer(async (req, res) => {
    const nome = new URL(req.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
    if (nome === "diario.json") { res.writeHead(200, { "content-type": tipos[".json"] }); return res.end(diario); }
    if (!arquivos.has(nome)) { res.writeHead(404); return res.end(); }   // só os arquivos da página, sem caminhos arbitrários
    res.writeHead(200, { "content-type": tipos[extname(nome)] });
    res.end(await readFile(join(AQUI, "pagina", nome)));
  }).listen(4173, "127.0.0.1", () => console.log("Prévia (dados de exemplo): http://127.0.0.1:4173/"));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--servir")) await servir();
  else {
    const destino = join(AQUI, "test", "fixtures", "diario-exemplo.json");
    await writeFile(destino, JSON.stringify(gerarExemplo(Date.parse("2026-12-06T21:00:00Z")), null, 1) + "\n");
    console.log(`Exemplo gravado em ${destino}`);
  }
}
