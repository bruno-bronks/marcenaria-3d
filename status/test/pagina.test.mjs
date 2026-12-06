import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { atrasada, diaLocal, janela, nivel, percentual, rotuloEstado, horaBrasilia } from "../pagina/status.js";
import { diaLocal as diaLocalAgregacao } from "../agregar.mjs";

test("página e agregação cortam o dia do mesmo jeito (UTC-3)", () => {
  for (const iso of ["2026-12-07T02:59:59Z", "2026-12-07T03:00:00Z", "2027-01-01T00:30:00Z"]) assert.equal(diaLocal(iso), diaLocalAgregacao(iso));
});

test("barra: 90 dias terminando hoje, do mais antigo ao mais novo", () => {
  const dias = janela("2026-12-06");
  assert.equal(dias.length, 90);
  assert.equal(dias[0], "2026-09-08");
  assert.equal(dias.at(-1), "2026-12-06");
});

test("cor do dia por disponibilidade", () => {
  assert.equal(nivel(undefined), "vazio");
  assert.equal(nivel({ total: 0, ok: 0 }), "vazio");
  assert.equal(nivel({ total: 288, ok: 288 }), "ok");
  assert.equal(nivel({ total: 1000, ok: 995 }), "ok");
  assert.equal(nivel({ total: 1000, ok: 994 }), "alerta");
  assert.equal(nivel({ total: 100, ok: 95 }), "alerta");
  assert.equal(nivel({ total: 100, ok: 94 }), "ruim");
});

test("percentual em pt-BR, truncado (uma falha nunca vira 100,00%)", () => {
  assert.equal(percentual(1).replace(/\s/g, " "), "100,00%");
  assert.equal(percentual(0.99996).replace(/\s/g, " "), "99,99%");
  assert.equal(percentual(null), "—");
});

test("aviso de sonda atrasada só depois de 20 min", () => {
  const em = "2026-12-06T21:00:00Z";
  assert.equal(atrasada(em, Date.parse("2026-12-06T21:20:00Z")), false);
  assert.equal(atrasada(em, Date.parse("2026-12-06T21:20:01Z")), true);
});

test("rótulos de estado e hora de Brasília", () => {
  assert.equal(rotuloEstado({ ok: true }).texto, "Operando normalmente");
  assert.equal(rotuloEstado({ ok: false, falhasSeguidas: 1 }).texto, "Com falhas");
  assert.equal(rotuloEstado({ ok: false, falhasSeguidas: 2 }).texto, "Fora do ar");
  assert.equal(rotuloEstado(undefined).texto, "Sem dados");
  assert.equal(horaBrasilia("2026-12-06T21:05:00Z"), "06/12/2026 às 18:05");
});

test("página sem origem externa nem rastreadores; texto só por textContent", async () => {
  const html = await readFile(new URL("../pagina/index.html", import.meta.url), "utf8");
  const js = await readFile(new URL("../pagina/status.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../pagina/estilo.css", import.meta.url), "utf8");
  assert.match(html, /<html lang="pt-BR">/);
  assert.match(html, /default-src 'none'; script-src 'self'; style-src 'self';/);
  assert.doesNotMatch(html, /<(script|link)[^>]+(src|href)="https?:/);
  assert.doesNotMatch(css, /@import|url\(\s*["']?https?:/);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  assert.match(css, /prefers-color-scheme: dark/);
});

test("exemplo de status/test/fixtures tem o formato que a página lê (dados de exemplo, não reais)", async () => {
  const d = JSON.parse(await readFile(new URL("./fixtures/diario-exemplo.json", import.meta.url), "utf8"));
  assert.equal(d.versao, 1);
  assert.equal(Object.keys(d.dias).length, 90);
  assert.deepEqual(d.componentes.map((c) => c.id), ["site", "api", "login", "mcp"]);
  assert.deepEqual(Object.keys(d.dias).sort(), janela(diaLocal(d.atual.em)));
});
