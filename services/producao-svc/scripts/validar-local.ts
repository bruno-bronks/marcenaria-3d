// Validador local para os evals do ia-svc (SPEC-006 R14): o MESMO caso de uso de POST /interno/engenharia/validar
// (criarServicoValidacao) — ou, com --revisar, o de POST /interno/engenharia/revisar (criarServicoRevisao, SPEC-006 R18) —
// com o catálogo base do core e sem rede, banco nem token.
// Protocolo: uma linha JSON por pedido na entrada ({ ambiente?, modulos, settings? }) → uma linha JSON na saída
// (a resposta 200 da rota, ou { "erro": "..." }; na revisão, módulo inválido sai como { "erro": "modulos-invalidos", "violacoes": [...] }).
// Uso: pnpm --filter producao-svc validar-local [-- --revisar]
// Na revisão, sem `ambiente` vale o ambiente padrão do core (a rota exige o ambiente; aqui é só conveniência dos evals).
// Também na revisão (F5.4), a linha pode trazer `catalogo` (itens da empresa, em centavos, como `GET /v1/catalogo/itens`)
// e `compatibilidade` (arestas, como `GET /v1/catalogo/compatibilidade`), que fazem o papel do projeto-svc.
import { createInterface } from "node:readline";
import { AMBIENTE_PADRAO, ehTipoModulo, type Aresta, type ItemCatalogoCentavos } from "@esquadro/core";
import { criarServicoValidacao, MODULOS_MAX, type EntradaValidacao } from "../src/application/validacao";
import { criarServicoRevisao } from "../src/application/revisao";

const validar = criarServicoValidacao({ fonte: { catalogo: async () => [] } });
const modoRevisao = process.argv.slice(2).includes("--revisar");

type EntradaLocal = EntradaValidacao & { catalogo?: ItemCatalogoCentavos[]; compatibilidade?: Aresta[] };

async function responder(linha: EntradaLocal): Promise<unknown> {
  const { catalogo, compatibilidade, ...entrada } = linha;
  if (!Array.isArray(entrada.modulos) || entrada.modulos.length < 1 || entrada.modulos.length > MODULOS_MAX) {
    return { erro: "modulos precisa ter de 1 a 40 itens" };
  }
  if (!modoRevisao) {
    const r = await validar(entrada, "Bearer validacao-local");
    return r.ok ? r.resposta : { erro: r.erro };
  }
  // A rota recusa tipo desconhecido no esquema (422); aqui, o mesmo, para o índice dos achados bater com a entrada.
  const desconhecido = entrada.modulos.findIndex((m) => !ehTipoModulo((m as { type?: unknown })?.type));
  if (desconhecido >= 0) return { erro: `modulos[${desconhecido}] tem tipo desconhecido` };
  const revisar = criarServicoRevisao({
    fonte: { catalogo: async () => (Array.isArray(catalogo) ? catalogo : []), compatibilidade: async () => (Array.isArray(compatibilidade) ? compatibilidade : []) },
  });
  const r = await revisar({ ...entrada, ambiente: { ...AMBIENTE_PADRAO, ...(entrada.ambiente ?? {}) } }, "Bearer validacao-local");
  if (r.ok) return r.resposta;
  return r.erro === "modulos-invalidos" ? { erro: r.erro, violacoes: r.violacoes } : { erro: r.erro };
}

const linhas = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const linha of linhas) {
  if (!linha.trim()) continue;
  let saida: unknown;
  try {
    saida = await responder(JSON.parse(linha) as EntradaLocal);
  } catch (e) {
    saida = { erro: e instanceof Error ? e.message : "entrada inválida" };
  }
  process.stdout.write(JSON.stringify(saida) + "\n");
}
