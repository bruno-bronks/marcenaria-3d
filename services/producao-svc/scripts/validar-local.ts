// Validador local para os evals do ia-svc (SPEC-006 R14): o MESMO caso de uso de POST /interno/engenharia/validar
// (criarServicoValidacao), com o catálogo base do core e sem rede, banco nem token.
// Protocolo: uma linha JSON por pedido na entrada ({ ambiente?, modulos, settings? }) → uma linha JSON na saída
// (a resposta 200 da rota, ou { "erro": "..." }). Uso: pnpm --filter producao-svc validar-local
import { createInterface } from "node:readline";
import { criarServicoValidacao, MODULOS_MAX, type EntradaValidacao } from "../src/application/validacao";

const validar = criarServicoValidacao({ fonte: { catalogo: async () => [] } });

const linhas = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const linha of linhas) {
  if (!linha.trim()) continue;
  let saida: unknown;
  try {
    const entrada = JSON.parse(linha) as EntradaValidacao;
    if (!Array.isArray(entrada.modulos) || entrada.modulos.length < 1 || entrada.modulos.length > MODULOS_MAX) {
      saida = { erro: "modulos precisa ter de 1 a 40 itens" };
    } else {
      const r = await validar(entrada, "Bearer validacao-local");
      saida = r.ok ? r.resposta : { erro: r.erro };
    }
  } catch (e) {
    saida = { erro: e instanceof Error ? e.message : "entrada inválida" };
  }
  process.stdout.write(JSON.stringify(saida) + "\n");
}
