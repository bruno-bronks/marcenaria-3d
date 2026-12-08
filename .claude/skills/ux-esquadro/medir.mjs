// Fotografa e mede o editor em vários tamanhos (skill ux-esquadro). A API é simulada: nada sai da máquina.
// Uso: node .claude/skills/ux-esquadro/medir.mjs --saida <pasta> [--url …] [--papel dono] [--tema dark] [--larguras 360,768] [--caminho /] [--sem-login]
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { chromium } = createRequire(new URL("../../../apps/web/package.json", import.meta.url))("@playwright/test");
const { values: v } = parseArgs({ options: {
  saida: { type: "string" }, url: { type: "string", default: "http://127.0.0.1:4173" }, papel: { type: "string", default: "dono" }, tema: { type: "string", default: "light" },
  larguras: { type: "string", default: "360,768,1024,1280,1440" }, caminho: { type: "string", default: "/" }, "sem-login": { type: "boolean", default: false },
} });
if (!v.saida) { console.error("Falta --saida <pasta>"); process.exit(1); }
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(v.url)) { console.error("Só mede o app local (127.0.0.1 ou localhost)"); process.exit(1); }
mkdirSync(v.saida, { recursive: true });

const navegador = await chromium.launch();
try {
  for (const largura of v.larguras.split(",").map(Number)) {
    const toque = largura < 1200, altura = largura < 768 ? 780 : largura === 768 ? 1024 : largura === 1024 ? 768 : 900;
    const contexto = await navegador.newContext({ viewport: { width: largura, height: altura }, hasTouch: toque, isMobile: toque, colorScheme: v.tema === "dark" ? "dark" : "light", serviceWorkers: "block" });
    const p = await contexto.newPage();
    await p.route("**/v1/**", (r) => r.fulfill({ status: 404, json: {} }));
    await p.route("**/auth/sessao", (r) => r.fulfill({ json: v["sem-login"] ? { autenticado: false } : { autenticado: true, usuario: { id: "u", nome: "Ana" }, organizacao: "org", papeis: [v.papel] } }));
    await p.goto(v.url + v.caminho);
    await p.waitForTimeout(3000);
    const m = await p.evaluate(() => {
      const caixa = (s) => document.querySelector(s)?.getBoundingClientRect();
      const alvos = [...document.querySelectorAll("button, a[href], input:not([type=hidden]):not(.sr), select, textarea, summary, label.btn")].filter((e) => e.checkVisibility?.({ visibilityProperty: true }) ?? e.offsetParent);
      const peq = alvos.filter((e) => { const c = e.getBoundingClientRect(); return c.height < 44 || c.width < 44; });
      return {
        rolagemLateral: document.documentElement.scrollWidth > document.documentElement.clientWidth, alturaPagina: document.documentElement.scrollHeight,
        alturaBarra: Math.round(caixa("header.top")?.height ?? 0), palcoTopo: Math.round(caixa(".stage")?.top ?? -1), palcoAltura: Math.round(caixa(".stage")?.height ?? -1),
        alvos: alvos.length, alvosMenoresQue44: peq.length, exemplosPequenos: peq.slice(0, 8).map((e) => (e.getAttribute("aria-label") || e.textContent || e.id).trim().slice(0, 24)),
      };
    });
    console.log(largura, JSON.stringify(m));
    await p.screenshot({ path: join(v.saida, `${v.tema}-${largura}.png`) });
    await contexto.close();
  }
} finally { await navegador.close(); }
