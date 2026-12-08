// SPEC-009 (F9.3): T-SPEC-009-07 (páginas públicas nas três faixas e em 320 px) e T-SPEC-009-08 (primeiro uso).
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { editorPronto } from "./menus";

const TELAS = { minima: { width: 320, height: 640 }, compacta: { width: 360, height: 740 }, media: { width: 768, height: 1024 }, ampla: { width: 1280, height: 900 } } as const;
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
const PROPOSTA = `/p/o/${TOKEN}`;
const visao = (status = "enviado") => ({
  empresa: { nome: "Marcenaria Silva & Filhos Móveis Planejados", telefone: "(11) 99999-0000", email: "contato@silva.com.br", documento: null, cor: "#7a2e1f", logo: false },
  projeto: "Cozinha da Maria Silva", cliente: "Maria Silva", versao: 3, status, emitidoEmMs: Date.now() - 86_400_000, validoAteMs: Date.now() + 14 * 86_400_000,
  modulos: Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, nome: `Balcão ${i + 1}`, tipo: "balcao", w: 800, h: 720, d: 560, valor: 185_050 })),
  total: 1_234_567, vista: 1_172_839, parcela: 123_457, parcelas: 10, descontoVista: 5, prazoDias: 30, garantiaMeses: 12,
  cena: { ambiente: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" }, modulos: [], materiais: {} },
});
/** Widget falso com a largura mínima do real: 300 px ("flexible") ou 150 px ("compact"). */
const TURNSTILE = `window.turnstile = { render(el, o) { const d = document.createElement("div"); d.className = "widget-falso"; el.append(d);
  d.style.width = o.size === "compact" ? "150px" : "100%"; d.style.minWidth = o.size === "compact" ? "150px" : "300px"; d.style.height = "65px"; return "w"; }, reset() {}, remove() {} };`;

async function simular(page: Page, proposta: ReturnType<typeof visao> | number = visao()) {
  await page.route("**/v1/**", (r) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/auth/sessao", (r) => r.fulfill({ json: { autenticado: false } }));
  await page.route("https://challenges.cloudflare.com/**", (r) => r.fulfill({ contentType: "application/javascript", body: TURNSTILE }));
  await page.route("**/v1/publico/propostas/**", (r) => (typeof proposta === "number" ? r.fulfill({ status: proposta, json: {} }) : r.fulfill({ json: proposta })));
}
const semRolagemLateral = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const semViolacoes = async (page: Page, onde: string) =>
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), onde).toEqual([]);
async function alvos(itens: Locator) {
  for (const i of await itens.all()) {
    const c = (await i.boundingBox())!;
    expect(c.height, (await i.textContent()) ?? "").toBeGreaterThanOrEqual(43.5);
  }
}

for (const [faixa, tela] of Object.entries(TELAS)) {
  test(`T-SPEC-009-07, ${faixa}: nenhuma página rola de lado e o axe passa, claro e escuro`, async ({ page }) => {
    test.slow();
    await page.setViewportSize(tela);
    await simular(page);
    for (const tema of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: tema });
      for (const caminho of ["/cadastro", "/ajuda", "/ajuda/orcamento-e-proposta", "/ajuda/movel-na-foto", "/termos", "/privacidade", PROPOSTA]) {
        await page.goto(caminho);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        if (caminho === "/cadastro") await expect(page.locator(".widget-falso")).toBeAttached();
        await semRolagemLateral(page);
        await semViolacoes(page, `${caminho} ${tema}`);
      }
    }
  });

  test(`T-SPEC-009-07, ${faixa}: na proposta, valor e resposta estão à vista ao abrir, e a resposta continua à mão no fim da página`, async ({ page }) => {
    await page.setViewportSize(tela);
    await simular(page);
    await page.goto(PROPOSTA);
    const aprovar = page.getByRole("button", { name: "Aprovar proposta" }), ajuste = page.getByRole("button", { name: "Pedir ajuste" });
    await expect(page.getByRole("banner")).toContainText("Marcenaria Silva");
    await expect(page.getByTestId("total-proposta")).toBeInViewport();
    for (const b of [aprovar, ajuste]) await expect(b).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
    for (const b of [aprovar, ajuste]) await expect(b).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.getByText("Proposta feita com o Esquadro 3D")).toBeInViewport({ ratio: 0.9 });
    if (tela.width < 768) {
      for (const b of [aprovar, ajuste]) await expect(b).toBeInViewport({ ratio: 1 });
      // a barra presa não cobre o fim da página
      const fim = (await page.getByText("Proposta feita com o Esquadro 3D").boundingBox())!, barra = (await page.locator(".pp-acoes").boundingBox())!;
      expect(fim.y + fim.height).toBeLessThanOrEqual(barra.y + 1);
      await alvos(page.locator("button:visible, .pp a:visible"));
    }
  });
}

test.describe("proposta no celular", () => {
  test.use({ viewport: TELAS.compacta });

  test("tocar em Aprovar ou teclar Enter no nome não aprova: só o botão de confirmar", async ({ page }) => {
    await simular(page);
    const envios: string[] = [];
    page.on("request", (r) => { if (r.method() === "POST") envios.push(r.url()); });
    await page.goto(PROPOSTA);
    const botao = (await page.getByRole("button", { name: "Aprovar proposta" }).boundingBox())!;
    await page.getByRole("button", { name: "Aprovar proposta" }).click();
    const dlg = page.getByRole("dialog", { name: "Aprovar esta proposta?" });
    await expect(dlg).toContainText("Cozinha da Maria Silva");
    await expect(dlg).toContainText("12.345,67");
    // o segundo toque de um toque duplo não cai no botão de confirmar
    const confirmar = (await dlg.getByRole("button", { name: "Confirmar aprovação" }).boundingBox())!;
    expect(confirmar.y + confirmar.height).toBeLessThan(botao.y);
    await dlg.getByLabel(/Seu nome/).fill("Maria");
    await page.keyboard.press("Enter");
    await expect(dlg).toBeVisible();
    expect(envios).toEqual([]);
  });

  test("sem 3D, a página mostra tudo e não deixa um buraco no lugar dele", async ({ page }) => {
    await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
    await simular(page);
    await page.goto(PROPOSTA);
    await expect(page.getByText(/Não foi possível mostrar o 3D/)).toBeVisible();
    await expect(page.getByTestId("total-proposta")).toBeInViewport();
    expect((await page.locator(".pp-3d").boundingBox())!.height).toBeLessThan(120);
  });

  test("o valor e a resposta não esperam o 3D chegar", async ({ page }) => {
    await simular(page);
    await page.route(/\/assets\/cena-.*\.js$/, () => {});          // o arquivo do 3D nunca chega
    await page.goto(PROPOSTA);
    await expect(page.getByText("Carregando o 3D…")).toBeVisible();
    await expect(page.getByTestId("total-proposta")).toBeVisible();
    await page.getByRole("button", { name: "Pedir ajuste" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("vencida: explica, oferece o contato da marcenaria e não mostra os botões de resposta", async ({ page }) => {
    await simular(page, visao("expirado"));
    await page.goto(PROPOSTA);
    const aviso = page.getByRole("status", { name: "Proposta vencida" });
    await expect(aviso.getByRole("link", { name: "Ligar para a marcenaria" })).toHaveAttribute("href", "tel:11999990000");
    await expect(aviso.getByRole("link", { name: "Enviar e-mail" })).toHaveAttribute("href", "mailto:contato@silva.com.br");
    await expect(page.locator(".pp-acoes")).toHaveCount(0);
  });

  test("sem conexão: Tentar de novo abre a proposta", async ({ page }) => {
    await simular(page);
    let falhar = true;
    await page.route("**/v1/publico/propostas/**", (r) => (falhar ? r.abort() : r.fallback()));
    await page.goto(PROPOSTA);
    await expect(page.getByRole("alert")).toContainText("Verifique sua internet");
    falhar = false;
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Cozinha da Maria Silva" })).toBeVisible();
  });
});

test.describe("cadastro e ajuda no celular", () => {
  for (const tela of [TELAS.minima, TELAS.compacta]) {
    test(`cadastro em ${tela.width} px: campos com 16 px e 44 px de altura; a verificação cabe no formulário`, async ({ page }) => {
      await page.setViewportSize(tela);
      await simular(page);
      await page.goto("/cadastro");
      const widget = (await page.locator(".widget-falso").boundingBox())!;
      expect(widget.x + widget.width).toBeLessThanOrEqual(tela.width);
      const campos = page.locator('form input:not([type="checkbox"]):not(#cd-site)');
      await expect(campos).toHaveCount(3);
      await alvos(campos);
      for (const c of await campos.all()) expect(await c.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
      await alvos(page.locator(".cd-topo a, .cd-topo button, form button, .cd-rodape a"));
      await expect(page.getByLabel(/Li e aceito os/)).not.toBeChecked();
    });
  }

  test("ajuda: a leitura começa no alto; um toque volta à lista de temas; Nesta página leva à seção", async ({ page }) => {
    await page.setViewportSize(TELAS.compacta);
    await page.goto("/ajuda/orcamento-e-proposta");
    const h1 = page.getByRole("heading", { level: 1 });
    expect((await h1.boundingBox())!.y).toBeLessThan(200);      // eram 13 temas antes do texto
    await page.getByText("Nesta página").click();
    await page.locator(".sumario").getByRole("link", { name: "Emitir o orçamento" }).click();
    await expect(page).toHaveURL(/#emitir-o-orcamento$/);
    const topo = (await page.getByRole("banner").boundingBox())!, h2 = (await page.getByRole("heading", { level: 2, name: "Emitir o orçamento" }).boundingBox())!;
    expect(h2.y).toBeGreaterThanOrEqual(topo.y + topo.height - 1);   // a barra presa não cobre o título
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole("link", { name: "Todos os temas" }).click();
    await expect(page).toHaveURL(/\/ajuda$/);
    await page.locator("article").getByRole("link", { name: "Plano de corte" }).click();
    await expect(h1).toHaveText("Plano de corte");
  });
});

const orientacao = (page: Page) => page.getByRole("region", { name: "Este projeto é um exemplo" });

for (const [faixa, tela] of Object.entries(TELAS)) {
  test(`T-SPEC-009-08, ${faixa}: a orientação aparece na primeira vez, não cobre botões nem prende o foco, e dispensada não volta`, async ({ page }) => {
    await page.setViewportSize(tela);
    await simular(page);
    await page.goto("/");
    await editorPronto(page);
    const o = orientacao(page);
    await expect(o).toBeVisible();
    expect(await o.evaluate((e) => e.contains(document.activeElement))).toBe(false);
    // nenhum botão do editor fica por baixo dela
    expect(await o.evaluate((e) => [...document.querySelectorAll<HTMLElement>("button, a[href], input, select")].filter((b) => {
      if (e.contains(b) || !b.checkVisibility({ visibilityProperty: true })) return false;
      const c = b.getBoundingClientRect(), topo = document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2);
      return !!topo && e.contains(topo);
    }).map((b) => b.textContent))).toEqual([]);
    await semRolagemLateral(page);
    await semViolacoes(page, "orientação");
    await o.getByRole("button", { name: "Entendi" }).click();
    await expect(o).toHaveCount(0);
    await page.reload();
    await editorPronto(page);
    await expect(page.locator(".stage .dica")).toBeAttached();   // a dica de sempre está no lugar dela
    await expect(o).toHaveCount(0);
  });
}

test("T-SPEC-009-08: a primeira mudança no projeto também dispensa, para sempre", async ({ page }) => {
  await simular(page);
  await page.goto("/");
  await expect(orientacao(page)).toBeVisible();
  await page.getByRole("button", { name: /Balcão/ }).first().click();
  await expect(orientacao(page)).toHaveCount(0);
  await page.reload();
  await editorPronto(page);
  await expect(page.locator(".stage .dica")).toBeAttached();
  await expect(orientacao(page)).toHaveCount(0);
});

test("T-SPEC-009-08: Começar o meu abre o novo projeto; criado vazio, o botão da cena leva a montar", async ({ page }) => {
  await page.setViewportSize(TELAS.compacta);
  await simular(page);
  await page.goto("/");
  await orientacao(page).getByRole("button", { name: "Começar o meu" }).click();
  await page.getByRole("dialog", { name: "Novo projeto" }).getByRole("button", { name: "Criar projeto" }).click();
  await expect(orientacao(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Adicionar módulo" }).click();
  await expect(page.locator("#area-montar")).toHaveAttribute("aria-current", "true");
});

for (const [nome, tela] of [["média", { width: 900, height: 700 }], ["ampla", { width: 1366, height: 650 }]] as const) {
  test(`T-SPEC-009-08: ambiente vazio na faixa ${nome}, o botão da cena oferece os módulos e adiciona o escolhido`, async ({ page }) => {
    await page.setViewportSize(tela);
    await simular(page);
    await page.goto("/");
    await orientacao(page).getByRole("button", { name: "Começar o meu" }).click();
    await page.getByRole("dialog", { name: "Novo projeto" }).getByRole("button", { name: "Criar projeto" }).click();
    const cena = page.getByRole("region", { name: "Visualização 3D" });
    const escolha = cena.getByRole("group", { name: "Escolher o primeiro módulo" });
    await cena.getByRole("button", { name: "Adicionar módulo" }).click();
    await expect(escolha.getByRole("button").first()).toBeFocused();
    await cena.getByRole("button", { name: "Voltar" }).click();
    await expect(cena.getByRole("button", { name: "Adicionar módulo" })).toBeFocused();
    await cena.getByRole("button", { name: "Adicionar módulo" }).click();
    await escolha.getByRole("button", { name: "Gaveteiro" }).click();
    await expect(escolha).toHaveCount(0);
    await expect(page.getByLabel("Nome do módulo")).toHaveValue(/Gaveteiro/);
  });
}

test("T-SPEC-009-08: funciona sem rede, e o dispensar vale sem rede", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();                                           // o service worker guarda o editor
  await editorPronto(page);
  await expect(page.locator("section.stage canvas")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await page.reload();
  await editorPronto(page);
  await expect(orientacao(page)).toBeVisible();                  // ainda não foi dispensada
  await orientacao(page).getByRole("button", { name: "Entendi" }).click();
  await expect(orientacao(page)).toHaveCount(0);
  await page.reload();
  await editorPronto(page);
  await expect(page.locator(".stage .dica")).toBeAttached();
  await expect(orientacao(page)).toHaveCount(0);
  await context.setOffline(false);
});

test("T-SPEC-009-08: quem já usava o editor antes da novidade não vê a orientação", async ({ page }) => {
  await simular(page);
  await page.goto("/");
  await expect(orientacao(page)).toBeVisible();
  await page.evaluate(() => new Promise<void>((ok, erro) => {
    const q = indexedDB.open("esquadro");
    q.onerror = () => erro(q.error);
    q.onsuccess = () => { const t = q.result.transaction("prefs", "readwrite"); t.objectStore("prefs").delete("primeiroUso"); t.oncomplete = () => { q.result.close(); ok(); }; };
  }));
  await page.reload();
  await editorPronto(page);
  await expect(page.locator(".stage .dica")).toBeAttached();
  await expect(orientacao(page)).toHaveCount(0);
});
