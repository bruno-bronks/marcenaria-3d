// F5.1 (SPEC-006 R4, R11, R12): "Gerar com IA" em navegador real, com sessão e API de IA simuladas por page.route.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
const estadoOk = { disponivel: true, motivo: null, creditos: { plano: "prata", limite: 60, usados: 12.5, restantes: 47.5, renovaEm: "2026-12-01T03:00:00Z" } };
const modulos = [
  { type: "balcao", nome: "Balcão IA", x: 2800, z: 0, rot: 0, w: 500, h: 720, d: 560, doors: 1, drawers: 1 },
  { type: "aereo", nome: "Aéreo IA", x: 2800, z: 0, rot: 0, w: 500, h: 700, d: 330, doors: 1 },
];
const proposta = {
  execucaoId: "11111111-1111-4111-8111-111111111111", ambiente: { w: 3400, d: 2600, h: 2650 }, modulos,
  observacoes: "Completei a parede da direita com um balcão e um aéreo.", avisos: ["Confira a posição da janela."],
  validacao: { valido: true, violacoes: [], resumo: { modulos: 2, pecas: 22, chapas: 2, totalCentavos: 345678 } }, modelo: "claude-opus-5-5",
};
const fluxoFeliz = sse("progresso", { etapa: "interpretando", tentativa: 1 }) + sse("progresso", { etapa: "gerando", tentativa: 1 }) + sse("progresso", { etapa: "validando", tentativa: 1 }) + sse("proposta", proposta);

interface Opcoes { papeis?: string[]; estado?: unknown; estadoStatus?: number; gerar?: (r: Route) => Promise<void> | void }

async function simular(page: Page, o: Opcoes = {}) {
  const gerarCorpos: unknown[] = [];
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "1001", nome: "Ana" }, organizacao: "org", papeis: o.papeis ?? ["dono"] } }));
  for (const p of ["**/v1/projetos**", "**/v1/catalogo**", "**/v1/empresa**", "**/v1/assinatura**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));   // F5.4: mapa de compatibilidade vazio
  await page.route("**/v1/creditos-ia", (r: Route) => r.fulfill({ json: (estadoOk.creditos) }));
  await page.route("**/v1/ia/estado", (r: Route) => r.fulfill({ status: o.estadoStatus ?? 200, json: o.estado ?? estadoOk }));
  await page.route("**/v1/conhecimento/documentos", (r: Route) => r.fulfill({ json: { documentos: [], limite: 100 } }));   // fichas técnicas (F5.3): lista vazia
  await page.route("**/v1/ia/gerar", async (r: Route) => {
    gerarCorpos.push(r.request().postDataJSON());
    if (o.gerar) return o.gerar(r);
    await r.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: fluxoFeliz });
  });
  return gerarCorpos;
}

async function abrirIa(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem")).toHaveCount(8);
  await page.getByRole("tab", { name: "Assistente IA" }).click();
}
/** O total do orçamento fica na aba Orçamento: vai até lá, lê e volta (trocar de aba descarta a proposta aberta). */
async function total(page: Page) {
  await page.getByRole("tab", { name: "Orçamento" }).click();
  await expect(page.getByTestId("total")).toContainText("R$");
  const t = await page.getByTestId("total").textContent();
  await page.getByRole("tab", { name: "Assistente IA" }).click();
  return t;
}
const lista = (page: Page) => page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem");
async function pedir(page: Page, texto = "Completar a parede da direita com um balcão e um aéreo de 50 cm") {
  await page.getByLabel("Descrição do ambiente").fill(texto);
  await page.getByRole("button", { name: "Gerar proposta" }).click();
}

test("fluxo feliz: progresso, proposta com diff, Aplicar adiciona os módulos e recalcula o orçamento", async ({ page }) => {
  const corpos = await simular(page);
  await abrirIa(page);
  await expect(page.getByTestId("ia-creditos")).toContainText("47,5 restantes de 60");
  const botao = page.getByRole("button", { name: "Gerar proposta" });
  await expect(botao).toBeDisabled();
  await expect(page.getByLabel("Descrição do ambiente")).toBeVisible();
  const totalAntes = await total(page);

  await pedir(page);
  const painel = page.getByTestId("ia-proposta");
  await expect(painel).toBeVisible();
  await expect(painel.getByRole("heading", { name: "Proposta do assistente" })).toBeFocused();
  await expect(painel).toContainText("Completei a parede da direita");
  await expect(painel).toContainText("Confira a posição da janela.");
  await expect(page.getByTestId("ia-valor")).toContainText("3.456,78");
  await expect(painel.getByTestId("ia-modulo")).toHaveCount(2);
  await expect(painel.getByRole("table", { name: "Módulos propostos" })).toContainText("500×720×560");
  await expect(page.getByTestId("ia-diff-resumo")).toContainText("adicionados 2 módulos");

  // R4: nada mudou ainda
  await expect(lista(page)).toHaveCount(8);

  const corpo = corpos[0] as { descricao: string; ambiente: object; modulosAtuais: unknown[] };
  expect(corpo.descricao).toContain("balcão e um aéreo");
  expect(corpo.ambiente).toMatchObject({ w: 3400, d: 2600, h: 2650 });
  expect(corpo.modulosAtuais).toHaveLength(8);

  await page.getByRole("button", { name: "Aplicar" }).click();
  await expect(lista(page)).toHaveCount(10);
  await expect(page.getByRole("button", { name: /Balcão IA/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Aéreo IA/ })).toBeVisible();
  await expect.poll(() => total(page)).not.toBe(totalAntes);

  // desfazer (Ctrl+Z) tira os módulos da IA, um por vez, e o orçamento volta
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(lista(page)).toHaveCount(8);
  await expect.poll(() => total(page)).toBe(totalAntes);
});

test("Desfazer tudo remove de uma vez os módulos aplicados pela IA", async ({ page }) => {
  await simular(page);
  await abrirIa(page);
  await pedir(page);
  await page.getByRole("button", { name: "Aplicar" }).click();
  await expect(lista(page)).toHaveCount(10);
  await page.getByRole("button", { name: "Desfazer tudo" }).click();
  await expect(lista(page)).toHaveCount(8);
  await expect(page.getByTestId("ia-info")).toContainText("desfeita");
});

test("Descartar não muda nada no projeto", async ({ page }) => {
  await simular(page);
  await abrirIa(page);
  const totalAntes = await total(page);
  await pedir(page);
  await expect(page.getByTestId("ia-proposta")).toBeVisible();
  await page.getByRole("button", { name: "Descartar" }).click();
  await expect(page.getByTestId("ia-proposta")).toHaveCount(0);
  await expect(lista(page)).toHaveCount(8);
  expect(await total(page)).toBe(totalAntes);
  await page.getByRole("tab", { name: "Assistente IA" }).click();
  await expect(page.getByLabel("Descrição do ambiente")).toBeVisible();
  await page.keyboard.press("Control+z");   // nada para desfazer: continua igual
  await expect(lista(page)).toHaveCount(8);
});

test("avisa quando a proposta se sobrepõe a módulos que já existem", async ({ page }) => {
  const sobre = { ...proposta, modulos: [{ ...modulos[0]!, x: 0, nome: "Balcão em cima do gaveteiro" }] };
  await simular(page, { gerar: (r) => r.fulfill({ headers: { "content-type": "text/event-stream" }, body: sse("proposta", sobre) }) });
  await abrirIa(page);
  await pedir(page);
  await expect(page.getByTestId("ia-sobreposicao")).toContainText("Balcão em cima do gaveteiro");
  await expect(page.getByTestId("ia-sobreposicao")).toContainText("Gaveteiro");
});

test("sem consultas (429): mensagem diz quando renova e o projeto não muda", async ({ page }) => {
  await simular(page, { gerar: (r) => r.fulfill({ status: 429, headers: { "content-type": "application/problem+json" }, json: { type: "about:blank", title: "Limite", status: 429, codigo: "IA_LIMITE_PLANO" } }) });
  await abrirIa(page);
  await pedir(page);
  await expect(page.getByTestId("ia-erro")).toContainText("consultas de IA deste mês acabaram");
  await expect(page.getByTestId("ia-erro")).toContainText("renovam em 1 de dezembro");
  await expect(lista(page)).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Gerar proposta" })).toBeEnabled();
});

test("erro no fluxo: a consulta volta e a mensagem é clara", async ({ page }) => {
  await simular(page, { gerar: (r) => r.fulfill({ headers: { "content-type": "text/event-stream" }, body: sse("progresso", { etapa: "gerando", tentativa: 1 }) + sse("erro", { type: "about:blank", title: "Recusada", status: 422, codigo: "IA_RECUSADA" }) }) });
  await abrirIa(page);
  await pedir(page);
  await expect(page.getByTestId("ia-erro")).toContainText("recusou este pedido");
  await expect(lista(page)).toHaveCount(8);
});

test("IA indisponível: a ação some com uma dica e o resto do editor segue funcionando", async ({ page }) => {
  await simular(page, { estado: { disponivel: false, motivo: "provedor-indisponivel", creditos: null } });
  await abrirIa(page);
  await expect(page.getByTestId("ia-dica")).toContainText("Assistente indisponível no momento");
  await expect(page.getByRole("button", { name: "Gerar proposta" })).toHaveCount(0);
  await expect(page.getByLabel("Descrição do ambiente")).toHaveCount(0);
  await page.getByRole("heading", { name: "Adicionar módulo" }).locator("..").getByRole("button", { name: /Gaveteiro/ }).click();
  await expect(lista(page)).toHaveCount(9);
});

test("estado da IA com erro do servidor (503) também esconde a ação", async ({ page }) => {
  await simular(page, { estadoStatus: 503, estado: { codigo: "SERVICO_INDISPONIVEL" } });
  await abrirIa(page);
  await expect(page.getByTestId("ia-dica")).toBeVisible();
  await expect(page.getByRole("button", { name: "Gerar proposta" })).toHaveCount(0);
});

test("papel sem permissão de gerar (produção): a aba existe (perguntar e fichas), mas sem o formulário de gerar", async ({ page }) => {
  await simular(page, { papeis: ["producao"] });
  await abrirIa(page);
  await expect(page.getByRole("tab", { name: "Arquivos e etiquetas" })).toBeVisible();
  await expect(page.getByText("Gerar e revisar projetos com IA é do dono e dos projetistas")).toBeVisible();
  await expect(page.getByLabel("Descrição do ambiente")).toHaveCount(0);
  await expect(page.getByLabel("Sua pergunta")).toBeVisible();
});

test("Cancelar interrompe a geração: nada muda e dá para pedir de novo", async ({ page }) => {
  let liberar!: () => void;
  const segura = new Promise<void>((ok) => { liberar = ok; });
  await simular(page, {
    gerar: async (r) => {
      await segura;
      await r.fulfill({ headers: { "content-type": "text/event-stream" }, body: fluxoFeliz }).catch(() => {});   // o navegador já abortou
    },
  });
  await abrirIa(page);
  await pedir(page);
  await expect(page.getByTestId("ia-progresso")).toContainText("Enviando o pedido");
  await expect(page.getByRole("button", { name: "Gerar proposta" })).toHaveCount(0);
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByTestId("ia-info")).toContainText("Geração cancelada");
  await expect(page.getByTestId("ia-proposta")).toHaveCount(0);
  await expect(lista(page)).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Gerar proposta" })).toBeEnabled();
  liberar();
});

test("celular: gerar e aplicar numa tela de 390 px, sem rolagem lateral na página", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await simular(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Documentos", exact: true }).click();   // barra inferior (SPEC-009 R8)
  await page.getByRole("tab", { name: "Assistente IA" }).click();
  await pedir(page);
  await expect(page.getByTestId("ia-proposta")).toBeVisible();
  const largura = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, janela: window.innerWidth }));
  expect(largura.doc).toBeLessThanOrEqual(largura.janela);
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.getByRole("button", { name: "Montar", exact: true }).click();   // a lista de módulos fica na folha Montar
  await expect(page.getByRole("button", { name: /Balcão IA/ })).toBeVisible();
});

test("acessibilidade: o painel com a proposta não tem violações (axe)", async ({ page }) => {
  await simular(page);
  await abrirIa(page);
  await pedir(page);
  await expect(page.getByTestId("ia-proposta")).toBeVisible();
  const r = await new AxeBuilder({ page }).include(".ia").withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});
