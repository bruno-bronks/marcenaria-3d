// E2E da F2.1 em navegador real: WebGL, Web Worker, IndexedDB e service worker de verdade.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const total = (page: Page) => page.getByTestId("total").textContent();

/** A cena 3D desenhou algo além do fundo? (amostra pixels do canvas WebGL) */
async function cenaDesenhada(page: Page) {
  return page.locator("section.stage canvas").evaluate((c: HTMLCanvasElement) => {
    const img = new Image(); img.src = c.toDataURL();
    return new Promise<number>((ok) => { img.onload = () => {
      const t = document.createElement("canvas"); t.width = 64; t.height = 40;
      const g = t.getContext("2d")!; g.drawImage(img, 0, 0, 64, 40);
      const d = g.getImageData(0, 0, 64, 40).data; const cores = new Set<string>();
      for (let i = 0; i < d.length; i += 4) cores.add(`${d[i]! >> 4},${d[i + 1]! >> 4},${d[i + 2]! >> 4}`);
      ok(cores.size);
    }; });
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Projetos" })).toBeVisible();
});

test("UC-01: abre com o projeto de exemplo, cena 3D desenhada e orçamento calculado no worker", async ({ page }) => {
  await expect(page.getByLabel("Nome do projeto")).toHaveValue("Cozinha — exemplo");
  await expect(page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem")).toHaveCount(8);
  await expect(page.getByTestId("total")).toContainText("R$");
  await expect.poll(() => cenaDesenhada(page), { timeout: 15_000 }).toBeGreaterThan(20);
});

test("UC-01: adicionar módulo atualiza lista, inspetor e orçamento", async ({ page }) => {
  await expect(page.getByTestId("total")).toContainText("R$");
  const antes = await total(page);
  await page.getByRole("heading", { name: "Adicionar módulo" }).locator("..").getByRole("button", { name: /Gaveteiro/ }).click();
  await expect(page.getByRole("button", { name: /Gaveteiro 2/ })).toBeVisible();
  await expect(page.getByLabel("Nome do módulo")).toHaveValue("Gaveteiro 2");
  await expect.poll(() => total(page)).not.toBe(antes);
});

test("inspetor: medida inválida é recusada com mensagem; Ctrl+Z desfaz", async ({ page }) => {
  await page.getByRole("button", { name: /Balcão pia/ }).click();
  const largura = page.getByRole("complementary", { name: "Propriedades" }).getByLabel("Largura");
  await largura.fill("40"); await largura.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: /largura/i })).toBeVisible();
  await largura.fill("950"); await largura.press("Enter");
  await expect(page.getByRole("button", { name: /Balcão pia/ })).toContainText("950×720");
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: /Balcão pia/ })).toContainText("800×720");
});

test("plano de corte desenha as chapas em SVG", async ({ page }) => {
  await page.getByRole("tab", { name: "Plano de corte" }).click();
  await expect(page.getByTestId("total-chapas")).toContainText("chapas no total");
  expect(await page.getByRole("img", { name: /Chapa \d+ de/ }).count()).toBeGreaterThan(0);
});

test("persistência local: o nome do projeto sobrevive ao recarregar (IndexedDB real)", async ({ page }) => {
  await page.getByLabel("Nome do projeto").fill("Cozinha Silva");
  await page.getByLabel("Nome do projeto").press("Enter");
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel("Nome do projeto")).toHaveValue("Cozinha Silva");
});

test("funciona offline depois do primeiro acesso (service worker)", async ({ page, context }) => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();                          // segundo carregamento passa pelo service worker e enche o cache
  await expect(page.getByTestId("total")).toContainText("R$");
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel("Nome do projeto")).toHaveValue("Cozinha — exemplo");
  await expect(page.getByTestId("total")).toContainText("R$");
  await context.setOffline(false);
});

test("acessibilidade: nenhuma violação grave ou crítica (axe)", async ({ page }) => {
  await expect(page.getByTestId("total")).toContainText("R$");
  const r = await new AxeBuilder({ page }).exclude("section.stage canvas").analyze();
  const graves = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(graves.map((v) => `${v.id}: ${v.nodes.length} nó(s) — ${v.help}`)).toEqual([]);
});

test("fontes Barlow e Barlow Condensed são servidas na mesma origem e carregam (CSP font-src 'self')", async ({ page }) => {
  await expect.poll(() => page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('16px "Barlow"');
  })).toBe(true);
  const carregadas = await page.evaluate(() =>
    [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, "")));
  expect(carregadas).toContain("Barlow");
  expect(carregadas).toContain("Barlow Condensed");
});

test("arrastar o módulo selecionado no piso move o módulo; um Ctrl+Z desfaz o arraste inteiro", async ({ page }) => {
  await expect.poll(() => cenaDesenhada(page), { timeout: 15_000 }).toBeGreaterThan(20);
  // Nicho novo (fica selecionado) no centro do ambiente de exemplo (3400 × 2600): na vista Planta, ele cai no centro da tela.
  await page.getByRole("heading", { name: "Adicionar módulo" }).locator("..").getByRole("button", { name: /Nicho/ }).click();
  const posX = page.getByLabel("Posição X");
  await posX.fill("1400"); await posX.press("Tab");
  const daParede = page.getByLabel("Da parede");
  await daParede.fill("1150"); await daParede.press("Tab");
  await expect(posX).toHaveValue("1400");
  await page.getByRole("button", { name: "Planta", exact: true }).click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  const canvas = page.locator("section.stage canvas");
  const caixa = (await canvas.boundingBox())!;
  const cx = caixa.x + caixa.width / 2, cy = caixa.y + caixa.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(cx + i * 8, cy, { steps: 2 });
  await page.mouse.up();

  await expect.poll(async () => Number(await posX.inputValue())).toBeGreaterThan(1400);
  await expect(page.getByLabel("Da parede")).toHaveValue("1150");   // arrastou só no eixo X da tela

  await page.keyboard.press("Control+z");
  await expect(posX).toHaveValue("1400");                            // um passo de desfazer para o arraste todo
  await expect(page.getByRole("button", { name: /Nicho/ }).first()).toBeVisible();   // o módulo continua lá
});

test("arrastar o fundo (sem módulo selecionado embaixo) continua girando a câmera e não move nada", async ({ page }) => {
  await expect.poll(() => cenaDesenhada(page), { timeout: 15_000 }).toBeGreaterThan(20);
  await page.getByRole("button", { name: /Balcão pia/ }).first().click();
  const posX = await page.getByLabel("Posição X").inputValue();
  const canvas = page.locator("section.stage canvas");
  const caixa = (await canvas.boundingBox())!;
  await page.mouse.move(caixa.x + 20, caixa.y + 20);
  await page.mouse.down();
  await page.mouse.move(caixa.x + 160, caixa.y + 60, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByLabel("Posição X")).toHaveValue(posX);
});
