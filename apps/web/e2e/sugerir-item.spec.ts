// F5.6 (SPEC-006 R12, R26; SPEC-004 R11; ADR-0027; Z43): sugerir item de catálogo pela IA em navegador real. Sessão, IA e
// projeto-svc são simulados por page.route (um catálogo da empresa em memória); nada é gravado sem o clique em "Gravar no catálogo".
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
const estadoOk = { disponivel: true, motivo: null, creditos: { plano: "oficina", limite: 60, usados: 12, restantes: 48, renovaEm: "2027-01-01T03:00:00Z" } };
const EXEC = "77777777-7777-4777-8777-777777777777";
const REF = "ARA-LOURO-X";
const citacoes = [
  { n: 1, tipo: "ficha-tecnica", titulo: "Tabela Arauco dez/2026", documentoId: "44444444-4444-4444-8444-444444444444", pagina: 4, trecho: "ARA-LOURO-X MDF Louro Freijó 18 mm R$ 329,90; fita 22 mm R$ 2,50/m" },
  { n: 2, tipo: "catalogo", titulo: "Louro Freijó (Guararapes)", ref: "GUA-LOU", trecho: "Chapa amadeirada semelhante, linha Guararapes." },
];
const sugestaoChapa = {
  execucaoId: EXEC, identificado: true, confianca: "alta", justificativa: "A tabela da Arauco traz a referência, a espessura de 18 mm e o preço.",
  precosDescartados: 0, camposDaIa: ["fab", "nome", "tipo", "cor", "tex", "espessuras", "precos", "fita"], citacoes, modelo: "claude-opus-5-5",
  item: {
    ref: REF, fab: "Arauco", nome: "MDF Louro Freijó", tipo: "chapa", cor: "#8A6A4A", tex: "madeira", espessuras: [15, 18],
    precos: { 18: 32990 }, fita: 250, fontesDosPrecos: { "precos.18": 1, fita: 1 }, source: "ia-nao-verificado",
  },
};
const fluxo = (s: unknown) => sse("progresso", { etapa: "buscando", tentativa: 1 }) + sse("progresso", { etapa: "sugerindo", tentativa: 1 }) + sse("sugestao", s);

interface Opcoes { papeis?: string[]; estado?: unknown; sugerir?: (r: Route) => Promise<void> | void; atraso?: number }

async function simular(page: Page, o: Opcoes = {}) {
  const itens: Record<string, unknown>[] = [];
  const pedidosSugestao: unknown[] = [];
  const puts: { url: string; corpo: Record<string, unknown> }[] = [];
  let versao = 1;
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "1001", nome: "Ana" }, organizacao: "org", papeis: o.papeis ?? ["dono"] } }));
  for (const p of ["**/v1/projetos**", "**/v1/catalogo**", "**/v1/empresa**", "**/v1/assinatura**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));
  await page.route("**/v1/catalogo/itens", (r: Route) => r.fulfill({ headers: { etag: `"cat-${versao}"` }, json: { itens, versao: String(versao) } }));
  await page.route("**/v1/catalogo/itens/*", async (r: Route) => {
    if (r.request().method() !== "PUT") return r.fulfill({ status: 405, json: {} });
    const corpo = r.request().postDataJSON() as Record<string, unknown>;
    puts.push({ url: new URL(r.request().url()).pathname, corpo });
    const i = itens.findIndex((x) => x.ref === corpo.ref);
    if (i >= 0) itens[i] = corpo; else itens.push(corpo);
    versao++;
    await r.fulfill({ status: i >= 0 ? 200 : 201, json: corpo });
  });
  await page.route("**/v1/creditos-ia", (r: Route) => r.fulfill({ json: estadoOk.creditos }));
  await page.route("**/v1/ia/estado", (r: Route) => r.fulfill({ json: o.estado ?? estadoOk }));
  await page.route("**/v1/conhecimento/documentos", (r: Route) => r.fulfill({ json: { documentos: [], limite: 100 } }));
  await page.route("**/v1/ia/sugerir-item", async (r: Route) => {
    pedidosSugestao.push(r.request().postDataJSON());
    if (o.sugerir) return o.sugerir(r);
    await r.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: fluxo(sugestaoChapa) });
  });
  return { itens, pedidosSugestao, puts };
}

async function abrirCatalogo(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem")).toHaveCount(8);
  await page.getByRole("tab", { name: "Catálogo" }).click();
}
const buscar = (page: Page, texto: string) => page.getByLabel("Referência, nome ou fabricante").fill(texto);
const botaoSugerir = (page: Page) => page.getByRole("button", { name: "Sugerir com IA (0,2 crédito)" });
const semViolacoes = async (page: Page, seletor: string) => {
  const r = await new AxeBuilder({ page }).include(seletor).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
};

test("busca sem resultado → sugerir → conferir campos marcados e preço da fonte → preencher → gravar → selo na lista", async ({ page }) => {
  const s = await simular(page);
  await abrirCatalogo(page);
  await buscar(page, "ara-louro-x");
  await expect(page.getByText("Nada encontrado.")).toBeVisible();
  await expect(botaoSugerir(page)).toBeEnabled();
  await page.getByLabel("O que você sabe do item (opcional)").fill("MDF amadeirado da Arauco");
  await semViolacoes(page, "[data-testid='sugerir']");
  await botaoSugerir(page).click();

  const dlg = page.getByRole("dialog", { name: `Conferir item sugerido ${REF}` });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole("heading", { name: `Conferir item sugerido ${REF}` })).toBeFocused();
  expect(s.pedidosSugestao[0]).toEqual({ ref: REF, descricao: "MDF amadeirado da Arauco" });

  await expect(dlg.getByTestId("sug-confianca")).toHaveText("alta");
  await expect(dlg.getByTestId("sug-resumo")).toContainText("A tabela da Arauco traz a referência");
  await expect(dlg.getByTestId("sug-descartados")).toHaveCount(0);
  await expect(dlg.getByLabel(/^Fabricante/)).toHaveValue("Arauco");
  await expect(dlg.getByLabel(/^Nome/)).toHaveValue("MDF Louro Freijó");
  await expect(dlg.getByLabel(/^Tipo/)).toHaveValue("chapa");
  await expect(dlg.getByLabel(/^Textura/)).toHaveValue("madeira");
  // fab, nome, tipo, cor, textura, 2 espessuras, preço de 18 mm e fita
  await expect(dlg.getByTestId("marca-ia")).toHaveCount(9);

  const linhas = dlg.getByTestId("sug-linha");
  await expect(linhas).toHaveCount(2);
  await expect(linhas.nth(0).getByLabel(/^Preço 15 mm/)).toHaveValue("");
  await expect(linhas.nth(0).getByTestId("sug-preencha")).toHaveText("preencha o preço");
  await expect(linhas.nth(1).getByLabel(/^Preço 18 mm/)).toHaveValue("329,90");
  await expect(linhas.nth(1).getByTestId("sug-fonte-preco")).toHaveText("da fonte [1]: Tabela Arauco dez/2026");
  await expect(linhas.nth(1)).toContainText("R$ 329,90; fita 22 mm");
  await expect(dlg.getByLabel(/^Fita de borda/)).toHaveValue("2,50");
  await expect(dlg.getByTestId("sug-fonte")).toHaveCount(2);
  await expect(dlg.getByTestId("sug-fonte").nth(1)).toContainText("ref. GUA-LOU");
  await semViolacoes(page, "dialog[open]");

  // preço obrigatório: sem o de 15 mm, não grava
  await dlg.getByRole("button", { name: "Gravar no catálogo" }).click();
  await expect(dlg.getByRole("alert")).toContainText("Corrija os campos marcados");
  await expect(linhas.nth(0).getByLabel(/^Preço 15 mm/)).toBeFocused();
  expect(s.puts).toHaveLength(0);

  await linhas.nth(0).getByLabel(/^Preço 15 mm/).fill("289,90");
  await dlg.getByLabel(/^Nome/).fill("MDF Louro Freijó Arauco");
  await expect(dlg.getByTestId("marca-ia")).toHaveCount(8);   // o nome editado deixa de ser "sugerido pela IA"
  await dlg.getByRole("button", { name: "Gravar no catálogo" }).click();
  await expect(dlg).toBeHidden();

  expect(s.puts).toHaveLength(1);
  expect(s.puts[0]!.url).toBe(`/v1/catalogo/itens/${REF}`);
  expect(s.puts[0]!.corpo).toEqual({
    ref: REF, fab: "Arauco", nome: "MDF Louro Freijó Arauco", tipo: "chapa", cor: "#8A6A4A", tex: "madeira", source: "ia-nao-verificado",
    precos: { 15: 28990, 18: 32990 }, fita: 250,
  });
  await expect(page.getByText(`Item ${REF} gravado no catálogo da empresa, com o selo “sugerido pela IA”.`)).toBeVisible();

  const item = page.getByRole("list", { name: "Itens do catálogo" }).getByRole("listitem").filter({ hasText: "MDF Louro Freijó Arauco" });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("da empresa");
  await expect(item.getByTestId("selo-ia")).toContainText("sugerido pela IA");
  await expect(item.getByTestId("selo-ia")).toHaveAttribute("title", "Conferido por você, mas sugerido pela IA. Importe a tabela do fornecedor para confirmar o preço.");
  await expect(page.getByTestId("sugerir")).toHaveCount(0);
});

test("409 CATALOGO_REF_EXISTENTE: mensagem clara, sem crédito usado e sem diálogo", async ({ page }) => {
  const s = await simular(page, { sugerir: (r) => r.fulfill({ status: 409, headers: { "content-type": "application/problem+json" }, json: { type: "about:blank", title: "Conflito", status: 409, codigo: "CATALOGO_REF_EXISTENTE" } }) });
  await abrirCatalogo(page);
  await buscar(page, "EMP-JA-EXISTE");
  await botaoSugerir(page).click();
  await expect(page.getByTestId("sugerir-erro")).toHaveText("Essa referência já está no catálogo (da empresa ou de referência). Nenhum crédito foi usado.");
  await expect(page.getByTestId("sugerir-erro")).toHaveAttribute("role", "alert");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(s.puts).toHaveLength(0);
});

test("preços descartados (Z43): aviso, preço vazio com 'preencha o preço' e nenhuma fonte inventada", async ({ page }) => {
  const descartada = {
    execucaoId: EXEC, identificado: true, confianca: "baixa", justificativa: "Reconheci a linha pela descrição, sem tabela de preço.", precosDescartados: 2,
    camposDaIa: ["fab", "nome", "tipo"], citacoes: [],
    item: { ref: "FGV-TEL-55", fab: "FGV", nome: "Corrediça telescópica 550", tipo: "corredica", cor: "#B9BDB8", tex: "liso", fontesDosPrecos: {}, source: "ia-nao-verificado" },
  };
  const s = await simular(page, { sugerir: (r) => r.fulfill({ headers: { "content-type": "text/event-stream" }, body: fluxo(descartada) }) });
  await abrirCatalogo(page);
  await buscar(page, "FGV-TEL-55");
  await botaoSugerir(page).click();
  const dlg = page.getByRole("dialog", { name: "Conferir item sugerido FGV-TEL-55" });
  await expect(dlg.getByTestId("sug-descartados")).toHaveText("A IA citou 2 preço(s) que não estavam nas fontes; eles foram descartados.");
  await expect(dlg.getByLabel(/^Preço unitário/)).toHaveValue("");
  await expect(dlg.getByTestId("sug-preencha")).toHaveText("preencha o preço");
  await expect(dlg.getByTestId("sug-fonte-preco")).toHaveCount(0);
  await expect(dlg.getByTestId("sug-fontes")).toHaveCount(0);
  await expect(dlg).toContainText("Nenhuma fonte da empresa citou este item");
  await dlg.getByLabel(/^Preço unitário/).fill("45,00");
  await dlg.getByRole("button", { name: "Gravar no catálogo" }).click();
  await expect(dlg).toBeHidden();
  expect(s.puts[0]!.corpo).toMatchObject({ ref: "FGV-TEL-55", tipo: "corredica", preco: 4500, source: "ia-nao-verificado" });
});

test("IA não reconheceu: cadastro manual no mesmo formulário, gravado como tabela", async ({ page }) => {
  const s = await simular(page, { sugerir: (r) => r.fulfill({ headers: { "content-type": "text/event-stream" }, body: fluxo({ execucaoId: EXEC, identificado: false, confianca: "baixa", justificativa: "Não achei essa referência.", precosDescartados: 0, camposDaIa: [], citacoes: [] }) }) });
  await abrirCatalogo(page);
  await buscar(page, "XYZ-123");
  await botaoSugerir(page).click();
  await expect(page.getByTestId("sug-nao-identificado")).toContainText("A IA não reconheceu essa referência.");
  await page.getByRole("button", { name: "Cadastrar manualmente" }).click();
  const dlg = page.getByRole("dialog", { name: "Cadastrar item XYZ-123" });
  await dlg.getByLabel(/^Fabricante/).fill("Häfele");
  await dlg.getByLabel(/^Nome/).fill("Pistão a gás 100 N");
  await dlg.getByLabel(/^Preço unitário/).fill("32,40");
  await expect(dlg.getByTestId("marca-ia")).toHaveCount(0);
  await dlg.getByRole("button", { name: "Gravar no catálogo" }).click();
  await expect(dlg).toBeHidden();
  expect(s.puts[0]!.corpo).toEqual({ ref: "XYZ-123", fab: "Häfele", nome: "Pistão a gás 100 N", tipo: "acessorio", cor: "#B9BDB8", tex: "liso", source: "tabela", preco: 3240 });
  const item = page.getByRole("list", { name: "Itens do catálogo" }).getByRole("listitem").filter({ hasText: "Pistão a gás 100 N" });
  await expect(item.getByTestId("selo-ia")).toHaveCount(0);
});

test("produção não vê 'Sugerir com IA'; sem IA disponível (R12) o botão fica desabilitado com a mensagem", async ({ page }) => {
  const s = await simular(page, { papeis: ["producao"] });
  await abrirCatalogo(page);
  await buscar(page, "ARA-LOURO-X");
  await expect(page.getByText("Nada encontrado.")).toBeVisible();
  await expect(page.getByTestId("sugerir")).toHaveCount(0);
  await expect(botaoSugerir(page)).toHaveCount(0);
  expect(s.pedidosSugestao).toHaveLength(0);

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await simular(page, { estado: { disponivel: false, motivo: "sem-chave", creditos: null } });
  await abrirCatalogo(page);
  await buscar(page, "ARA-LOURO-X");
  await expect(botaoSugerir(page)).toBeDisabled();
  await expect(page.getByTestId("sugerir-dica")).toContainText("Assistente indisponível no momento");
  await expect(page.getByRole("button", { name: "Cadastrar à mão" })).toBeEnabled();
});
