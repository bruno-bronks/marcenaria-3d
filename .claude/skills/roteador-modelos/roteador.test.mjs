// Testes do roteador de modelos (node --test .claude/skills/roteador-modelos/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { classificar, escalar, indexarGrafo, inferirArquivos, raioDeImpacto } from "./roteador.mjs";

// Grafo de exemplo no formato do graphify: util.ts é usado por 3 arquivos; a.ts é usado por b.ts.
const no = (id, label, source_file, community) => ({ id, label, source_file, community });
const GRAFO = {
  built_at_commit: "abc",
  nodes: [
    no("u_fmt", "formatarPreco()", "src/util.ts", 1),
    no("a_x", "calcularTotal()", "src/a.ts", 2),
    no("b_y", "telaOrcamento()", "src/b.ts", 3),
    no("c_z", "relatorio()", "src/c.ts", 4),
    no("d_w", "Botao", "src/ui/Botao.svelte", 5),
  ],
  links: [
    { source: "a_x", target: "u_fmt", relation: "calls" },
    { source: "b_y", target: "u_fmt", relation: "imports_from" },
    { source: "c_z", target: "u_fmt", relation: "calls" },
    { source: "b_y", target: "a_x", relation: "calls" },
    { source: "a_x", target: "a_x", relation: "calls" },          // autoaresta: ignorada
    { source: "c_z", target: "u_fmt", relation: "contains" },      // relação estrutural: ignorada
  ],
};
const indice = indexarGrafo(GRAFO);

test("índice: dependentes por arquivo, sem autoarestas nem relações estruturais", () => {
  assert.deepEqual([...indice.dependentes.get("src/util.ts")].sort(), ["src/a.ts", "src/b.ts", "src/c.ts"]);
  assert.deepEqual([...indice.dependentes.get("src/a.ts")], ["src/b.ts"]);
  assert.equal(indice.dependentes.has("src/b.ts"), false);
});

test("raio de impacto em 2 níveis e comunidades atingidas", () => {
  const r = raioDeImpacto(["src/a.ts"], indice);
  assert.deepEqual(r.dependentes, ["src/b.ts"]);
  assert.equal(r.comunidades, 2);
  assert.deepEqual(raioDeImpacto(["src/util.ts"], indice).dependentes, ["src/a.ts", "src/b.ts", "src/c.ts"]);
  assert.equal(raioDeImpacto(["src/ui/Botao.svelte"], indice).parcial, true);
});

test("arquivos inferidos pelo nome de arquivo ou de símbolo citado no pedido", () => {
  assert.deepEqual(inferirArquivos("ajustar o arredondamento em formatarPreco", indice), ["src/util.ts"]);
  assert.deepEqual(inferirArquivos("mudar o src/c.ts", indice), ["src/c.ts"]);
  assert.deepEqual(inferirArquivos("trocar a cor do `Botao`", indice), ["src/ui/Botao.svelte"]);
  assert.deepEqual(inferirArquivos("mudar o deploy/apps/web/values.yaml", indice), ["deploy/apps/web/values.yaml"]);
});

test("palavras comuns não viram arquivos (só identificadores de código, caminhos e trechos entre crases)", () => {
  const comum = indexarGrafo({ nodes: [no("x", "entrar()", "src/sessao.ts", 1), no("y", "texto()", "src/csv.ts", 2)], links: [] });
  assert.deepEqual(inferirArquivos("trocar o texto do botão Entrar", comum), []);
  assert.deepEqual(inferirArquivos("ajustar `entrar`", comum), ["src/sessao.ts"]);
});

test("termos curtos casam a palavra inteira (\"rota\" não casa \"rotation\")", () => {
  const r = classificar({ tarefa: "token rotation" }, null);
  assert.ok(!r.motivos.some((m) => m.includes("rota)")), r.motivos.join(" | "));
});

test("tarefa simples → Haiku", () => {
  const r = classificar({ tarefa: "corrigir erro de digitação no texto do botão Salvar", arquivos: ["src/ui/Botao.svelte"] }, indice);
  assert.equal(r.nivel, "simples");
  assert.equal(r.modelo, "haiku");
  assert.equal(r.agente, "executor-simples");
});

test("tarefa média → Sonnet", () => {
  const r = classificar({ tarefa: "adicionar um filtro por material na tela de orçamento, com teste", arquivos: ["src/b.ts", "src/a.ts"] }, indice);
  assert.equal(r.nivel, "medio");
  assert.equal(r.modelo, "sonnet");
});

test("tarefa complexa → Opus (tema + decisão)", () => {
  const r = classificar({ tarefa: "projetar a sincronização com resolução de conflitos e idempotência entre dispositivos; decidir a estratégia" }, indice);
  assert.equal(r.nivel, "complexo");
  assert.equal(r.modelo, "opus");
});

test("raio de impacto grande sobe o nível mesmo com texto curto", () => {
  const nodes = [no("base", "nucleo()", "src/nucleo.ts", 0)];
  const links = [];
  for (let i = 0; i < 45; i++) { nodes.push(no(`n${i}`, `uso${i}()`, `src/m${i}.ts`, i % 8)); links.push({ source: `n${i}`, target: "base", relation: "calls" }); }
  const r = classificar({ tarefa: "mudar o nucleo", arquivos: ["src/nucleo.ts"] }, indexarGrafo({ nodes, links }));
  assert.ok(r.motivos.some((m) => m.includes("45 arquivos dependem")));
  assert.notEqual(r.nivel, "simples");
});

test("pisos de risco: arquivo de segurança/infra nunca vai para o modelo simples", () => {
  for (const arquivo of ["packages/identidade/src/identidade.ts", "services/projeto-svc/src/adapters/out/db/migracoes.ts", ".github/workflows/ci.yml", "infra/k3s-compartilhado/instalar.sh"]) {
    const r = classificar({ tarefa: "renomear uma variável", arquivos: [arquivo] }, indice);
    assert.equal(r.nivel, "complexo", arquivo);
    assert.ok(r.motivos.some((m) => m.startsWith("↑ piso complexo")), arquivo);
  }
  assert.equal(classificar({ tarefa: "atualizar o digest da imagem", arquivos: ["deploy/apps/web/values.yaml"] }, indice).nivel, "medio");
  assert.equal(classificar({ tarefa: "ajustar o texto sobre token de acesso" }, indice).nivel, "complexo");
});

test("sem grafo: decide pelo texto e avisa", () => {
  const r = classificar({ tarefa: "corrigir erro de digitação no README" }, null);
  assert.equal(r.nivel, "simples");
  assert.ok(r.motivos.some((m) => m.includes("sem grafo")));
});

test("escalar: simples → médio → complexo → complexo", () => {
  assert.equal(escalar("simples"), "medio");
  assert.equal(escalar("medio"), "complexo");
  assert.equal(escalar("complexo"), "complexo");
});

test("grafo real do repositório (se gerado): núcleo do editor tem impacto amplo", { skip: !existsSync("graphify-out/graph.json") }, () => {
  const real = indexarGrafo(JSON.parse(readFileSync("graphify-out/graph.json", "utf8")));
  const r = classificar({ tarefa: "mudar a assinatura de consolidar no core", arquivos: ["packages/core/src/projeto/consolidar.ts"] }, real);
  assert.ok(r.impacto.dependentes.length >= 5, `dependentes: ${r.impacto.dependentes.length}`);
  assert.notEqual(r.nivel, "simples");
});
