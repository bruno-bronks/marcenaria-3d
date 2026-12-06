#!/usr/bin/env node
// Agregação da página de status (F6.3). Funções puras e determinísticas; o CLI só lê e grava arquivos.
//   historico.json — amostras das últimas 48 h (uma por execução da sonda)
//   diario.json    — disponibilidade por dia (corte em UTC-3, horário de Brasília) e por componente, 90 dias,
//                    mais o estado atual; é o único arquivo que a página publicada lê
//   publicacao.json — hora da última publicação no GitHub Pages (regra em decidirPublicacao)
// Uso: node status/agregar.mjs --amostra amostra.json --dados <pasta do ramo status> [--pages true] [--forcar true]
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const DIA_MS = 86_400_000;
export const DESLOCAMENTO_BRASILIA_MS = 3 * 3_600_000;   // UTC-3 (o Brasil não tem horário de verão desde 2019)
export const JANELA_HISTORICO_MS = 2 * DIA_MS;
export const JANELA_DIAS = 90;
export const INTERVALO_PUBLICACAO_MS = 55 * 60_000;       // "a cada hora", com folga para o atraso do agendamento

/** Dia civil em UTC-3 ("AAAA-MM-DD") de um instante. */
export function diaLocal(instante) {
  const ms = typeof instante === "number" ? instante : Date.parse(instante);
  return new Date(ms - DESLOCAMENTO_BRASILIA_MS).toISOString().slice(0, 10);
}

export function somarDias(dia, n) {
  return new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
}

/** "06/12/2026 18:40" no horário de Brasília. */
export function horaBrasilia(instante) {
  const s = new Date(Date.parse(instante) - DESLOCAMENTO_BRASILIA_MS).toISOString();
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`;
}

/** operando | instavel (falhou na última verificação) | fora (2 ou mais seguidas) | sem-dados */
export function estadoDe(c) {
  if (!c) return "sem-dados";
  if (c.ok) return "operando";
  return c.falhasSeguidas >= 2 ? "fora" : "instavel";
}

function validarAmostra(a) {
  if (!a || typeof a.em !== "string" || Number.isNaN(Date.parse(a.em)) || !a.componentes || typeof a.componentes !== "object") {
    throw new Error("amostra inválida: esperado { em: ISO-8601, componentes: { ... } }");
  }
  for (const [id, c] of Object.entries(a.componentes)) {
    if (!/^[a-z0-9-]{1,32}$/.test(id) || typeof c?.ok !== "boolean") throw new Error(`amostra inválida no componente "${id}"`);
  }
}

const ordenarChaves = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
const arredondar = (x) => Math.round(x * 1e6) / 1e6;

export function diarioVazio() {
  return { versao: 1, corteDoDia: "UTC-3", atualizadoEm: null, componentes: [], dias: {}, atual: null };
}

/**
 * Incorpora uma amostra. Idempotente (a mesma `em` não conta duas vezes). Amostras fora de ordem entram na
 * contagem do dia, mas só a mais recente define o estado atual. Amostras mais velhas que 48 h são ignoradas.
 */
export function agregar({ historico, diario, amostra }) {
  validarAmostra(amostra);
  const h = historico ?? { versao: 1, amostras: [] };
  const d = diario ?? diarioVazio();
  const t = Date.parse(amostra.em);
  // as amostras do histórico ficam sempre em ordem cronológica: a última é a mais recente
  const ultimaDoHistorico = h.amostras.length ? Date.parse(h.amostras.at(-1).em) : -Infinity;
  const ultimaConhecida = Math.max(t, ultimaDoHistorico, d.atualizadoEm ? Date.parse(d.atualizadoEm) : -Infinity);
  if (h.amostras.some((a) => a.em === amostra.em) || t <= ultimaConhecida - JANELA_HISTORICO_MS) {
    return { historico: h, diario: d, incorporada: false };
  }

  // histórico: só o necessário para a sequência de falhas e para conferência (48 h)
  const compacta = { em: amostra.em, componentes: {} };
  for (const [id, c] of Object.entries(amostra.componentes)) {
    compacta.componentes[id] = { ok: c.ok, ms: c.ms, tentativas: c.tentativas, ...(c.ok ? {} : { motivo: c.motivo }) };
  }
  const amostras = [...h.amostras, compacta];
  if (t < ultimaDoHistorico) amostras.sort((a, b) => Date.parse(a.em) - Date.parse(b.em));   // chegou fora de ordem
  let corte = 0;
  while (corte < amostras.length && Date.parse(amostras[corte].em) <= ultimaConhecida - JANELA_HISTORICO_MS) corte++;
  amostras.splice(0, corte);

  // dias: contagem por componente; janela de 90 dias terminando no dia (UTC-3) da amostra mais recente
  const dia = diaLocal(t);
  const primeiroDia = somarDias(diaLocal(ultimaConhecida), -(JANELA_DIAS - 1));
  const dias = {};
  for (const [k, v] of Object.entries(d.dias)) {
    if (k >= primeiroDia) dias[k] = Object.fromEntries(Object.entries(v).map(([id, n]) => [id, { ...n }]));   // cópia: função pura
  }
  if (dia >= primeiroDia) {
    const doDia = (dias[dia] ??= {});
    for (const [id, c] of Object.entries(amostra.componentes)) {
      const n = (doDia[id] ??= { total: 0, ok: 0, novaTentativa: 0 });
      n.total += 1;
      if (c.ok) n.ok += 1;
      if (c.tentativas > 1) n.novaTentativa += 1;
    }
    dias[dia] = ordenarChaves(doDia);
  }

  // estado atual: só avança com a amostra mais recente
  const maisRecente = !d.atual || t > Date.parse(d.atual.em);
  let componentes = d.componentes;
  let atual = d.atual;
  if (maisRecente) {
    componentes = Object.entries(amostra.componentes).map(([id, c]) => ({ id, nome: c.nome ?? d.componentes.find((x) => x.id === id)?.nome ?? id }));
    const estados = {};
    for (const [id, c] of Object.entries(amostra.componentes)) {
      const ant = d.atual?.componentes?.[id];
      const caido = ant && !ant.ok;
      const e = { ok: c.ok, ms: c.ms, tentativas: c.tentativas, falhasSeguidas: c.ok ? 0 : (ant?.falhasSeguidas ?? 0) + 1 };
      if (!c.ok) { e.motivo = c.motivo; e.desde = caido ? ant.desde : amostra.em; }
      const ultimaFalha = c.ok && caido ? { inicio: ant.desde, fim: amostra.em } : ant?.ultimaFalha;
      if (ultimaFalha) e.ultimaFalha = ultimaFalha;
      estados[id] = e;
    }
    atual = { em: amostra.em, componentes: estados };
  }
  if (atual) {
    for (const { id } of componentes) {
      let total = 0, ok = 0;
      for (const v of Object.values(dias)) { total += v[id]?.total ?? 0; ok += v[id]?.ok ?? 0; }
      if (atual.componentes[id]) atual.componentes[id].disponibilidade90 = total ? arredondar(ok / total) : null;
    }
  }

  return {
    historico: { versao: 1, amostras },
    diario: { versao: 1, corteDoDia: "UTC-3", atualizadoEm: new Date(ultimaConhecida).toISOString(), componentes, dias: ordenarChaves(dias), atual },
    incorporada: true,
  };
}

/**
 * Publica no GitHub Pages só quando vale a pena (economiza execuções do job de deploy):
 * Pages ligado E (execução manual OU primeira publicação OU algum componente mudou de estado OU 55 min ou mais desde a última).
 */
export function decidirPublicacao({ anterior, novo, ultimaPublicacao, agora, pagesAtivo, forcar = false }) {
  if (!pagesAtivo) return { publicar: false, motivo: "GitHub Pages desligado" };
  if (forcar) return { publicar: true, motivo: "execução manual" };
  if (!ultimaPublicacao) return { publicar: true, motivo: "primeira publicação" };
  const ids = new Set([...Object.keys(anterior?.atual?.componentes ?? {}), ...Object.keys(novo?.atual?.componentes ?? {})]);
  for (const id of ids) {
    if (estadoDe(anterior?.atual?.componentes?.[id]) !== estadoDe(novo?.atual?.componentes?.[id])) {
      return { publicar: true, motivo: `estado de "${id}" mudou` };
    }
  }
  if (agora - Date.parse(ultimaPublicacao) >= INTERVALO_PUBLICACAO_MS) return { publicar: true, motivo: "publicação horária" };
  return { publicar: false, motivo: "sem mudança de estado desde a última publicação" };
}

async function lerJson(caminho) {
  let texto;
  try { texto = await readFile(caminho, "utf8"); }
  catch (e) { if (e.code === "ENOENT") return null; throw e; }
  return JSON.parse(texto);   // JSON corrompido: falha alto em vez de apagar o histórico
}

async function principal() {
  const { values: a } = parseArgs({ options: { amostra: { type: "string" }, dados: { type: "string" }, pages: { type: "string" }, forcar: { type: "string" } } });
  if (!a.amostra || !a.dados) throw new Error("uso: agregar.mjs --amostra <arquivo> --dados <pasta> [--pages true] [--forcar true]");
  const amostra = await lerJson(a.amostra);
  const [historico, diario, publicacao] = await Promise.all(["historico.json", "diario.json", "publicacao.json"].map((n) => lerJson(join(a.dados, n))));
  const r = agregar({ historico, diario, amostra });
  const decisao = r.incorporada
    ? decidirPublicacao({ anterior: diario, novo: r.diario, ultimaPublicacao: publicacao?.ultimaPublicacao, agora: Date.now(), pagesAtivo: a.pages === "true", forcar: a.forcar === "true" })
    : { publicar: false, motivo: "amostra repetida ou antiga" };
  await writeFile(join(a.dados, "historico.json"), JSON.stringify(r.historico) + "\n");
  await writeFile(join(a.dados, "diario.json"), JSON.stringify(r.diario) + "\n");
  if (decisao.publicar) await writeFile(join(a.dados, "publicacao.json"), JSON.stringify({ ultimaPublicacao: new Date().toISOString() }) + "\n");

  const linhas = r.diario.componentes.map(({ id, nome }) => {
    const c = r.diario.atual?.componentes?.[id];
    return `| ${nome} | ${estadoDe(c)} | ${c?.ms ?? "—"} ms | ${c?.tentativas ?? "—"} | ${c?.motivo ?? ""} |`;
  });
  const resumo = [`Verificação de ${horaBrasilia(amostra.em)} (horário de Brasília) — publicar: ${decisao.publicar ? "sim" : "não"} (${decisao.motivo})`, "",
    "| Componente | Estado | Tempo | Tentativas | Motivo |", "|---|---|---|---|---|", ...linhas].join("\n");
  console.log(resumo);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, resumo + "\n");
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `publicar=${decisao.publicar}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await principal();
