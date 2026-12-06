#!/usr/bin/env node
// Avisos por issue da página de status (F6.3). Função pura: o workflow lista as issues abertas, chama este script
// e executa o que ele decidir com o `gh`.
//   abrir:  componente fora em 2 ou mais verificações seguidas e sem issue "Fora do ar: <componente>" aberta
//   fechar: componente de volta e com a issue ainda aberta (fecha com um comentário)
// Uso: node status/avisos.mjs --diario diario.json --abertas abertas.json [--execucao <url>]  →  JSON no stdout
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { horaBrasilia } from "./agregar.mjs";

export const FALHAS_PARA_ABRIR = 2;
export const tituloQueda = (nome) => `Fora do ar: ${nome}`;

function duracao(inicio, fim) {
  const min = Math.max(0, Math.round((Date.parse(fim) - Date.parse(inicio)) / 60_000));
  if (min < 60) return `cerca de ${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return `cerca de ${h} h${m ? ` ${m} min` : ""}`;
}

export function decidirAvisos({ diario, abertas, execucao }) {
  const porTitulo = new Map((abertas ?? []).map((i) => [String(i.title).trim(), i.number]));
  const abrir = [];
  const fechar = [];
  for (const { id, nome } of diario?.componentes ?? []) {
    const c = diario.atual?.componentes?.[id];
    if (!c) continue;
    const titulo = tituloQueda(nome);
    const numero = porTitulo.get(titulo);
    if (!c.ok && c.falhasSeguidas >= FALHAS_PARA_ABRIR && numero === undefined) {
      abrir.push({
        id, titulo,
        corpo: [
          `A sonda externa da página de status não conseguiu acessar **${nome}** em ${c.falhasSeguidas} verificações seguidas `
            + "(cada verificação já inclui uma nova tentativa após 20 s).",
          "",
          `- Fora desde: ${horaBrasilia(c.desde)} (horário de Brasília)`,
          `- Última verificação: ${horaBrasilia(diario.atual.em)}`,
          `- Motivo: ${c.motivo ?? "não informado"}`,
          ...(execucao ? [`- Execução: ${execucao}`] : []),
          "",
          "Esta issue é fechada automaticamente quando o componente voltar a responder.",
        ].join("\n"),
      });
    } else if (c.ok && numero !== undefined) {
      const f = c.ultimaFalha;
      fechar.push({
        id, numero,
        comentario: f
          ? `Voltou ao ar: a verificação de ${horaBrasilia(f.fim)} (horário de Brasília) passou. Ficou fora desde ${horaBrasilia(f.inicio)} — ${duracao(f.inicio, f.fim)}.`
          : `Voltou ao ar: a verificação de ${horaBrasilia(diario.atual.em)} (horário de Brasília) passou.`,
      });
    }
  }
  return { abrir, fechar };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { values: a } = parseArgs({ options: { diario: { type: "string" }, abertas: { type: "string" }, execucao: { type: "string" } } });
  if (!a.diario || !a.abertas) throw new Error("uso: avisos.mjs --diario <arquivo> --abertas <arquivo> [--execucao <url>]");
  const [diario, abertas] = await Promise.all([a.diario, a.abertas].map(async (p) => JSON.parse(await readFile(p, "utf8"))));
  console.log(JSON.stringify(decidirAvisos({ diario, abertas, execucao: a.execucao })));
}
