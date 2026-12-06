import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  agregar, decidirPublicacao, diaLocal, diarioVazio, estadoDe, horaBrasilia, somarDias, JANELA_DIAS,
} from "../agregar.mjs";

const amostra = (em, estados) => ({
  versao: 1, em,
  componentes: Object.fromEntries(Object.entries(estados).map(([id, v]) => {
    const c = typeof v === "boolean" ? { ok: v } : v;
    return [id, { nome: id.toUpperCase(), ms: 100, tentativas: 1, ...(c.ok ? {} : { motivo: "HTTP 502" }), ...c }];
  })),
});

/** Aplica amostras em sequência, como as execuções do workflow. */
function dobrar(amostras, inicial = {}) {
  let estado = { historico: inicial.historico ?? null, diario: inicial.diario ?? null };
  for (const a of amostras) estado = agregar({ ...estado, amostra: a });
  return estado;
}

test("corte do dia em UTC-3: 02:59 UTC ainda é o dia anterior; 03:00 UTC já é o dia seguinte", () => {
  assert.equal(diaLocal("2026-12-07T02:59:59.999Z"), "2026-12-06");
  assert.equal(diaLocal("2026-12-07T03:00:00.000Z"), "2026-12-07");
  assert.equal(diaLocal("2027-01-01T01:00:00Z"), "2026-12-31");   // virada de ano
  assert.equal(horaBrasilia("2026-12-07T02:30:00Z"), "06/12/2026 23:30");
});

test("amostras dos dois lados da meia-noite de Brasília caem em dias diferentes", () => {
  const { diario } = dobrar([
    amostra("2026-12-07T02:55:00Z", { site: true }),
    amostra("2026-12-07T03:00:00Z", { site: false }),
    amostra("2026-12-07T03:05:00Z", { site: true }),
  ]);
  assert.deepEqual(diario.dias["2026-12-06"].site, { total: 1, ok: 1, novaTentativa: 0 });
  assert.deepEqual(diario.dias["2026-12-07"].site, { total: 2, ok: 1, novaTentativa: 0 });
  assert.equal(diario.corteDoDia, "UTC-3");
});

test("janela de 90 dias: dias mais velhos saem; o dia de hoje (UTC-3) conta como o 90º", () => {
  const diario = diarioVazio();
  for (let i = 0; i < 120; i++) diario.dias[somarDias("2026-12-06", -i)] = { site: { total: 288, ok: 288, novaTentativa: 0 } };
  diario.componentes = [{ id: "site", nome: "Site" }];
  const r = agregar({ historico: null, diario, amostra: amostra("2026-12-06T15:00:00Z", { site: true }) });
  const dias = Object.keys(r.diario.dias);
  assert.equal(dias.length, JANELA_DIAS);
  assert.equal(dias[0], somarDias("2026-12-06", -89));
  assert.equal(dias.at(-1), "2026-12-06");
  assert.deepEqual(r.diario.dias["2026-12-06"].site, { total: 289, ok: 289, novaTentativa: 0 });
  // ao virar o dia, o mais antigo sai
  const r2 = agregar({ ...r, amostra: amostra("2026-12-07T03:01:00Z", { site: true }) });
  assert.equal(Object.keys(r2.diario.dias).length, JANELA_DIAS);
  assert.equal(Object.keys(r2.diario.dias)[0], somarDias("2026-12-07", -89));
});

test("alvo novo: entra na lista, sem inventar histórico nos dias antigos", () => {
  const antes = dobrar([amostra("2026-12-05T12:00:00Z", { site: true }), amostra("2026-12-05T12:05:00Z", { site: false })]);
  const r = agregar({ ...antes, amostra: amostra("2026-12-06T12:00:00Z", { site: true, mcp: true }) });
  assert.deepEqual(r.diario.componentes.map((c) => c.id), ["site", "mcp"]);
  assert.equal(r.diario.dias["2026-12-05"].mcp, undefined);
  assert.deepEqual(r.diario.dias["2026-12-06"].mcp, { total: 1, ok: 1, novaTentativa: 0 });
  assert.equal(r.diario.atual.componentes.mcp.disponibilidade90, 1);
  assert.equal(r.diario.atual.componentes.site.disponibilidade90, 0.666667);
});

test("alvo removido deixa de aparecer no estado atual e na lista", () => {
  const r = dobrar([amostra("2026-12-05T12:00:00Z", { site: true, velho: true }), amostra("2026-12-05T12:05:00Z", { site: true })]);
  assert.deepEqual(r.diario.componentes.map((c) => c.id), ["site"]);
  assert.equal(r.diario.atual.componentes.velho, undefined);
});

test("amostra com nova tentativa: sucesso na 2ª tentativa conta como disponível; falha nas duas, não", () => {
  const { diario } = dobrar([
    amostra("2026-12-06T12:00:00Z", { api: { ok: true, tentativas: 2 } }),
    amostra("2026-12-06T12:05:00Z", { api: { ok: false, tentativas: 2 } }),
    amostra("2026-12-06T12:10:00Z", { api: { ok: true, tentativas: 1 } }),
  ]);
  assert.deepEqual(diario.dias["2026-12-06"].api, { total: 3, ok: 2, novaTentativa: 2 });
});

test("sequência de falhas: conta seguidas, guarda o início e registra a última queda ao voltar", () => {
  const passos = [];
  let estado = {};
  for (const [em, ok] of [["2026-12-06T12:00:00Z", true], ["2026-12-06T12:05:00Z", false], ["2026-12-06T12:10:00Z", false], ["2026-12-06T12:15:00Z", true]]) {
    estado = agregar({ ...estado, amostra: amostra(em, { api: ok }) });
    passos.push(structuredClone(estado.diario.atual.componentes.api));
  }
  assert.deepEqual(passos.map((p) => p.falhasSeguidas), [0, 1, 2, 0]);
  assert.deepEqual(passos.map(estadoDe), ["operando", "instavel", "fora", "operando"]);
  assert.equal(passos[2].desde, "2026-12-06T12:05:00Z");
  assert.equal(passos[2].motivo, "HTTP 502");
  assert.deepEqual(passos[3].ultimaFalha, { inicio: "2026-12-06T12:05:00Z", fim: "2026-12-06T12:15:00Z" });
  assert.equal(passos[3].motivo, undefined);
});

test("idempotente: a mesma amostra duas vezes conta uma vez", () => {
  const a = amostra("2026-12-06T12:00:00Z", { site: true });
  const r1 = agregar({ historico: null, diario: null, amostra: a });
  const r2 = agregar({ ...r1, amostra: a });
  assert.equal(r2.incorporada, false);
  assert.deepEqual(r2.diario.dias["2026-12-06"].site.total, 1);
  assert.equal(r2.historico.amostras.length, 1);
});

test("fora de ordem: amostra atrasada entra na contagem, mas não muda o estado atual", () => {
  const r = dobrar([amostra("2026-12-06T12:10:00Z", { site: true }), amostra("2026-12-06T12:05:00Z", { site: false })]);
  assert.equal(r.diario.atual.em, "2026-12-06T12:10:00Z");
  assert.equal(r.diario.atual.componentes.site.ok, true);
  assert.deepEqual(r.diario.dias["2026-12-06"].site, { total: 2, ok: 1, novaTentativa: 0 });
  assert.deepEqual(r.historico.amostras.map((a) => a.em), ["2026-12-06T12:05:00Z", "2026-12-06T12:10:00Z"]);
  // mais velha que 48 h em relação ao que já se conhece: ignorada
  const velha = agregar({ ...r, amostra: amostra("2026-12-04T12:00:00Z", { site: false }) });
  assert.equal(velha.incorporada, false);
  assert.equal(velha.diario.dias["2026-12-04"], undefined);
});

test("histórico guarda só as últimas 48 h, sem o nome e sem motivo quando passou", () => {
  const amostras = [];
  for (let i = 0; i < 3 * 288; i++) amostras.push(amostra(new Date(Date.parse("2026-12-01T00:00:00Z") + i * 300_000).toISOString(), { site: i % 7 !== 0 }));
  const { historico } = dobrar(amostras);
  assert.equal(historico.amostras.length, 2 * 288);   // (t − 48 h, t]
  const ultima = historico.amostras.at(-1);
  assert.ok(Date.parse(ultima.em) - Date.parse(historico.amostras[0].em) < 2 * 86_400_000);
  assert.deepEqual(Object.keys(ultima.componentes.site).sort(), ["ms", "ok", "tentativas"]);
});

test("determinístico: as mesmas entradas geram exatamente os mesmos JSON", () => {
  const seq = [amostra("2026-12-06T12:00:00Z", { site: true, api: false }), amostra("2026-12-06T12:05:00Z", { api: true, site: true })];
  assert.equal(JSON.stringify(dobrar(seq)), JSON.stringify(dobrar(seq)));
});

test("entrada malformada falha alto em vez de corromper o histórico", () => {
  assert.throws(() => agregar({ amostra: { em: "ontem", componentes: {} } }), /amostra inválida/);
  assert.throws(() => agregar({ amostra: { em: "2026-12-06T12:00:00Z", componentes: { "../x": { ok: true } } } }), /amostra inválida/);
  assert.throws(() => agregar({ amostra: { em: "2026-12-06T12:00:00Z", componentes: { site: { ok: "sim" } } } }), /amostra inválida/);
});

test("regra de publicação: Pages ligado e (manual, primeira, mudança de estado ou 55 min)", () => {
  const base = dobrar([amostra("2026-12-06T12:00:00Z", { site: true, api: true })]);
  const igual = agregar({ ...base, amostra: amostra("2026-12-06T12:05:00Z", { site: true, api: true }) });
  const caiu = agregar({ ...base, amostra: amostra("2026-12-06T12:05:00Z", { site: true, api: false }) });
  const agora = Date.parse("2026-12-06T12:05:30Z");
  const p = (o) => decidirPublicacao({ anterior: base.diario, novo: igual.diario, ultimaPublicacao: "2026-12-06T11:50:00Z", agora, pagesAtivo: true, ...o });
  assert.deepEqual(p({ pagesAtivo: false, forcar: true }).publicar, false);
  assert.equal(p({ forcar: true }).publicar, true);
  assert.equal(p({ ultimaPublicacao: undefined }).publicar, true);
  assert.equal(p({}).publicar, false);
  assert.match(p({ novo: caiu.diario }).motivo, /estado de "api" mudou/);
  assert.equal(p({ ultimaPublicacao: "2026-12-06T11:10:30Z" }).publicar, true);
  assert.equal(p({ ultimaPublicacao: "2026-12-06T11:10:31Z" }).publicar, false);
});

test("CLI: lê a pasta do ramo status, grava os JSON e informa se publica", async () => {
  const pasta = await mkdtemp(join(tmpdir(), "status-"));
  try {
    const arqAmostra = join(pasta, "amostra.json");
    const saida = join(pasta, "github-output");
    await writeFile(arqAmostra, JSON.stringify(amostra("2026-12-06T12:00:00Z", { site: true })));
    const script = fileURLToPath(new URL("../agregar.mjs", import.meta.url));
    const env = { ...process.env, GITHUB_OUTPUT: saida, GITHUB_STEP_SUMMARY: "" };
    await promisify(execFile)(process.execPath, [script, "--amostra", arqAmostra, "--dados", pasta, "--pages", "true"], { env });
    const diario = JSON.parse(await readFile(join(pasta, "diario.json"), "utf8"));
    assert.equal(diario.atual.componentes.site.ok, true);
    assert.equal(await readFile(saida, "utf8"), "publicar=true\n");
    assert.ok(JSON.parse(await readFile(join(pasta, "publicacao.json"), "utf8")).ultimaPublicacao);
    // JSON corrompido no ramo: o CLI falha e não sobrescreve
    await writeFile(join(pasta, "diario.json"), "{corrompido");
    await assert.rejects(promisify(execFile)(process.execPath, [script, "--amostra", arqAmostra, "--dados", pasta], { env }));
    assert.equal(await readFile(join(pasta, "diario.json"), "utf8"), "{corrompido");
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
});

test("pura: não altera o histórico nem o diário recebidos", () => {
  const r = dobrar([amostra("2026-12-06T12:00:00Z", { site: true })]);
  const copia = JSON.stringify(r);
  agregar({ ...r, amostra: amostra("2026-12-06T12:05:00Z", { site: false }) });
  assert.equal(JSON.stringify(r), copia);
});
