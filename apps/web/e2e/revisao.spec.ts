// F5.2 (SPEC-006 R18, R19, Z39): revisão técnica grátis e "Revisar com IA" em navegador real, com sessão e API de IA
// simuladas por page.route. O projeto de exemplo tem 4 alertas de regra (flecha das prateleiras, severidade baixa).
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
const estadoOk = { disponivel: true, motivo: null, creditos: { plano: "prata", limite: 60, usados: 12.5, restantes: 47.5, renovaEm: "2026-12-01T03:00:00Z" } };
// A IA acrescenta dois achados; o índice 1 é o segundo módulo enviado ("Balcão pia" no exemplo).
const revisao = {
  execucaoId: "22222222-2222-4222-8222-222222222222", modelo: "claude-opus-5-5",
  resumo: "Layout coerente; a bancada da pia poderia ter mais área de apoio ao lado da cuba.",
  achados: [
    { id: "ia-1", origem: "ia", severidade: "alta", categoria: "outros", modulo: 1, codigo: "IA_APOIO_PIA", mensagem: "Pouca área de apoio ao lado da cuba.", sugestao: "Amplie o balcão da pia em 300 mm." },
    { id: "ia-2", origem: "ia", severidade: "media", categoria: "outros", modulo: null, codigo: "IA_ILUMINACAO", mensagem: "Sem iluminação indicada sob os aéreos." },
  ],
};
const fluxoFeliz = sse("progresso", { etapa: "analisando", tentativa: 1 }) + sse("progresso", { etapa: "revisando", tentativa: 1 }) + sse("revisao", revisao);

interface Opcoes { papeis?: string[]; estado?: unknown; revisar?: (r: Route) => Promise<void> | void }

async function simular(page: Page, o: Opcoes = {}) {
  const corpos: unknown[] = [];
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "1001", nome: "Ana" }, organizacao: "org", papeis: o.papeis ?? ["dono"] } }));
  for (const p of ["**/v1/projetos**", "**/v1/catalogo**", "**/v1/empresa**", "**/v1/assinatura**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));   // F5.4: mapa de compatibilidade vazio
  await page.route("**/v1/creditos-ia", (r: Route) => r.fulfill({ json: estadoOk.creditos }));
  await page.route("**/v1/ia/estado", (r: Route) => r.fulfill({ json: o.estado ?? estadoOk }));
  await page.route("**/v1/conhecimento/documentos", (r: Route) => r.fulfill({ json: { documentos: [], limite: 100 } }));   // fichas técnicas (F5.3): lista vazia
  await page.route("**/v1/ia/revisar", async (r: Route) => {
    corpos.push(r.request().postDataJSON());
    if (o.revisar) return o.revisar(r);
    await r.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: fluxoFeliz });
  });
  return corpos;
}

const lista = (page: Page) => page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem");
async function abrir(page: Page) {
  await page.goto("/");
  await expect(lista(page)).toHaveCount(8);
}
async function abrirIa(page: Page) {
  await abrir(page);
  await page.getByRole("tab", { name: "Assistente IA" }).click();
}
const botaoRevisar = (page: Page) => page.getByRole("button", { name: "Revisar com IA (1 consulta)" });
/** O módulo selecionado fica marcado (aria-current) na lista "Módulos do projeto". */
const selecionado = (page: Page) => page.getByRole("list", { name: "Módulos do projeto" }).locator("[aria-current='true']");

test("revisão grátis aparece sem login: selo com a contagem, lista por severidade e módulo clicável", async ({ page }) => {
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: false } }));
  await abrir(page);
  const selo = page.getByTestId("revisao-selo");
  await expect(selo).toHaveText("4 alertas (4 baixas)");
  // discreta: a lista só abre sob demanda
  await expect(page.getByTestId("achado")).toHaveCount(0);
  await selo.click();
  await expect(page.getByTestId("achado")).toHaveCount(4);
  const baixa = page.getByTestId("achados-baixa");
  await expect(baixa).toContainText("Severidade baixa (4)");
  const primeiro = baixa.getByTestId("achado").first();
  await expect(primeiro).toContainText("verga além do limite");
  await expect(primeiro).toContainText("Sugestão:");
  await expect(page.getByTestId("achado-origem")).toHaveCount(0);   // só regras: sem selo de origem

  // clicar no módulo citado o seleciona no editor
  await expect(selecionado(page)).toHaveCount(0);
  await primeiro.getByRole("button", { name: /Selecionar o módulo/ }).click();
  await expect(selecionado(page)).toHaveCount(1);
  await expect(page.getByLabel("Nome do módulo")).toHaveValue(/Balcão|Aéreo/);

  const r = await new AxeBuilder({ page }).include("[data-testid='revisao-tecnica']").withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});

test("a revisão grátis acompanha o projeto: um balcão novo, na altura padrão, não gera alerta de bancada; desfazer volta ao estado anterior", async ({ page }) => {
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: false } }));
  await abrir(page);
  await expect(page.getByTestId("revisao-selo")).toHaveText("4 alertas (4 baixas)");
  await page.getByRole("heading", { name: "Adicionar módulo" }).locator("..").getByRole("button", { name: /Balcão/ }).first().click();
  // o balcão novo (720 mm sobre pés de 100 mm + 30 mm de tampo de pedra assumido = 850 mm) fica na faixa: sem alerta de bancada
  await expect(page.getByTestId("revisao-selo")).not.toContainText("média");
  // (o balcão novo entra depois dos módulos existentes e passa da largura do ambiente de exemplo: "fora do ambiente", alta, é correto)
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("revisao-selo")).toHaveText("4 alertas (4 baixas)");
});

test("Revisar com IA: custo, progresso, resumo e lista mesclada com selo regra/IA; módulo clicável; o projeto não muda", async ({ page }) => {
  const corpos = await simular(page);
  await abrirIa(page);
  await expect(page.getByTestId("rev-creditos")).toContainText("1 consulta");
  await expect(page.getByTestId("rev-creditos")).toContainText("47,5");
  await expect(botaoRevisar(page)).toBeEnabled();
  const modulosAntes = await lista(page).allTextContents();

  await botaoRevisar(page).click();
  const painel = page.getByTestId("rev-resultado");
  await expect(painel).toBeVisible();
  await expect(painel.getByRole("heading", { name: "Revisão da IA" })).toBeFocused();
  await expect(page.getByTestId("rev-resumo")).toContainText("Layout coerente");

  // 4 regras (baixa) + 2 da IA (alta e média): agrupados por severidade, alta primeiro
  await expect(painel.getByTestId("achado")).toHaveCount(6);
  await expect(painel.getByTestId("achados-alta")).toContainText("Pouca área de apoio ao lado da cuba.");
  await expect(painel.getByTestId("achados-media")).toContainText("Sem iluminação");
  await expect(painel.getByTestId("achados-alta").getByTestId("achado-origem")).toHaveText("IA");
  await expect(painel.getByTestId("achados-baixa").getByTestId("achado-origem").first()).toHaveText("Regra");
  await expect(painel.getByTestId("achados-baixa").getByTestId("achado")).toHaveCount(4);
  await expect(page.getByTestId("rev-contagem")).toContainText("6 alertas (1 alta, 1 média, 4 baixas)");

  // pedido: o projeto inteiro e só campos técnicos das configurações
  const corpo = corpos[0] as { ambiente: object; modulos: { id: string; nome: string }[]; settings?: Record<string, unknown> };
  expect(corpo.modulos).toHaveLength(8);
  expect(corpo.ambiente).toMatchObject({ w: 3400, d: 2600, h: 2650 });
  expect(Object.keys(corpo.settings ?? {}).filter((k) => !["sheetL", "sheetW", "kerf", "trim", "corte"].includes(k))).toEqual([]);

  // módulo clicável: o índice 1 é o "Balcão pia"
  await painel.getByTestId("achados-alta").getByRole("button", { name: /Selecionar o módulo/ }).click();
  await expect(selecionado(page)).toContainText("Balcão pia");

  // R19: a revisão não altera o projeto
  expect(await lista(page).allTextContents()).toEqual(modulosAntes);
  await page.getByRole("button", { name: "Fechar revisão" }).click();
  await expect(painel).toHaveCount(0);
  await expect(lista(page)).toHaveCount(8);
});

test("acessibilidade: o painel com a revisão da IA não tem violações (axe)", async ({ page }) => {
  await simular(page);
  await abrirIa(page);
  await botaoRevisar(page).click();
  await expect(page.getByTestId("rev-resultado")).toBeVisible();
  const r = await new AxeBuilder({ page }).include("[data-testid='revisao-ia']").withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});

test("sem consultas (429): mensagem diz quando renova e o projeto não muda", async ({ page }) => {
  await simular(page, { revisar: (r) => r.fulfill({ status: 429, headers: { "content-type": "application/problem+json" }, json: { type: "about:blank", title: "Limite", status: 429, codigo: "IA_LIMITE_PLANO" } }) });
  await abrirIa(page);
  await botaoRevisar(page).click();
  await expect(page.getByTestId("rev-erro")).toContainText("consultas de IA deste mês acabaram");
  await expect(page.getByTestId("rev-erro")).toContainText("renovam em 1 de dezembro");
  await expect(page.getByTestId("rev-resultado")).toHaveCount(0);
  await expect(lista(page)).toHaveCount(8);
  await expect(botaoRevisar(page)).toBeEnabled();
  // a revisão grátis segue lá
  await page.getByRole("tab", { name: "Orçamento" }).click();
  await expect(page.getByTestId("revisao-selo")).toHaveText("4 alertas (4 baixas)");
});

test("erro no fluxo: a consulta volta e a mensagem fala de revisão", async ({ page }) => {
  await simular(page, { revisar: (r) => r.fulfill({ headers: { "content-type": "text/event-stream" }, body: sse("progresso", { etapa: "revisando", tentativa: 1 }) + sse("erro", { type: "about:blank", title: "Saída", status: 422, codigo: "IA_SAIDA_INVALIDA" }) }) });
  await abrirIa(page);
  await botaoRevisar(page).click();
  await expect(page.getByTestId("rev-erro")).toContainText("concluir a revisão");
  await expect(page.getByTestId("rev-erro")).toContainText("consulta foi devolvida");
});

test("revisão fora do formato não é mostrada", async ({ page }) => {
  const ruim = { ...revisao, achados: [{ ...revisao.achados[0], severidade: "critica" }] };
  await simular(page, { revisar: (r) => r.fulfill({ headers: { "content-type": "text/event-stream" }, body: sse("revisao", ruim) }) });
  await abrirIa(page);
  await botaoRevisar(page).click();
  await expect(page.getByTestId("rev-erro")).toContainText("formato inesperado");
  await expect(page.getByTestId("rev-resultado")).toHaveCount(0);
});

test("IA indisponível: o botão some com a dica, e a revisão grátis continua funcionando", async ({ page }) => {
  await simular(page, { estado: { disponivel: false, motivo: "provedor-indisponivel", creditos: null } });
  await abrirIa(page);
  await expect(page.getByTestId("ia-dica")).toContainText("Assistente indisponível no momento");
  await expect(botaoRevisar(page)).toHaveCount(0);
  await expect(page.getByTestId("revisao-ia")).toHaveCount(0);
  await expect(page.getByTestId("revisao-selo")).toHaveText("4 alertas (4 baixas)");
});

test("papel sem permissão de gerar (produção): vê a aba só com o que cabe ao papel (sem gerar nem revisar) e a revisão grátis", async ({ page }) => {
  await simular(page, { papeis: ["producao"] });
  await abrirIa(page);
  await expect(page.getByText("Gerar e revisar projetos com IA é do dono e dos projetistas")).toBeVisible();
  await expect(page.getByRole("button", { name: "Gerar proposta" })).toHaveCount(0);
  await expect(botaoRevisar(page)).toHaveCount(0);
  await expect(page.getByTestId("revisao-ia")).toHaveCount(0);
  await page.getByRole("tab", { name: "Orçamento" }).click();
  await expect(page.getByTestId("revisao-selo")).toHaveText("4 alertas (4 baixas)");
});

test("Cancelar interrompe a revisão: nada muda e dá para pedir de novo", async ({ page }) => {
  let liberar!: () => void;
  const segura = new Promise<void>((ok) => { liberar = ok; });
  await simular(page, {
    revisar: async (r) => {
      await segura;
      await r.fulfill({ headers: { "content-type": "text/event-stream" }, body: fluxoFeliz }).catch(() => {});   // o navegador já abortou
    },
  });
  await abrirIa(page);
  await botaoRevisar(page).click();
  await expect(page.getByTestId("rev-progresso")).toContainText("Enviando o projeto");
  await expect(botaoRevisar(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Cancelar revisão" }).click();
  await expect(page.getByTestId("rev-info")).toContainText("Revisão cancelada");
  await expect(page.getByTestId("rev-resultado")).toHaveCount(0);
  await expect(lista(page)).toHaveCount(8);
  await expect(botaoRevisar(page)).toBeEnabled();
  liberar();
});

test("celular: revisar numa tela de 390 px, sem rolagem lateral na página", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await simular(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Documentos", exact: true }).click();   // barra inferior (SPEC-009 R8)
  await page.getByRole("tab", { name: "Assistente IA" }).click();
  await botaoRevisar(page).click();
  await expect(page.getByTestId("rev-resultado")).toBeVisible();
  const largura = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, janela: window.innerWidth }));
  expect(largura.doc).toBeLessThanOrEqual(largura.janela);
});
