// F6.2: páginas de ajuda (/ajuda e /ajuda/<tema>) em navegador real, sob a mesma CSP que o nginx aplica a elas
// (lida de nginx.conf: pega script/estilo inline e origem não prevista) e com axe sem violações graves.
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { abrirMenuConta } from "./menus";

/** CSP que o nginx envia em `location ~ ^/ajuda/([a-z0-9-]+)(\.html)?$` (fonte única: o próprio arquivo). */
function cspDaAjuda(): string {
  const conf = readFileSync(fileURLToPath(new URL("../nginx.conf", import.meta.url)), "utf8");
  const i = conf.indexOf("location ~ ^/ajuda/(");
  if (i < 0) throw new Error("location de /ajuda/<tema> não encontrada em nginx.conf");
  const csp = /add_header Content-Security-Policy "([^"]*)"/.exec(conf.slice(i, conf.indexOf("}", i)))?.[1];
  if (!csp) throw new Error("CSP de /ajuda não encontrada em nginx.conf");
  return csp;
}

const graves = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);

async function preparar(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const csp = cspDaAjuda();
  await page.route((u) => u.pathname === "/ajuda" || u.pathname.startsWith("/ajuda/"), async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, headers: { ...r.headers(), "content-security-policy": csp } });
  });
}
const violacoesCsp = (page: Page) => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

test("/ajuda abre o índice com o menu de temas, sob a CSP do nginx, sem violação de acessibilidade grave", async ({ page }) => {
  await preparar(page);
  const resposta = await page.goto("/ajuda");
  expect(resposta?.headers()["content-security-policy"]).toBe(cspDaAjuda());
  await expect(page).toHaveTitle("Ajuda do Esquadro 3D");
  await expect(page.getByRole("heading", { level: 1, name: "Ajuda do Esquadro 3D" })).toBeVisible();
  const menu = page.getByRole("navigation", { name: "Temas da ajuda" });
  await expect(menu.getByRole("link")).toHaveCount(13);
  await expect(menu.getByRole("link", { name: "Início" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Abrir o editor" }).first()).toHaveAttribute("href", "/");
  expect(await graves(page)).toEqual([]);
  expect(await violacoesCsp(page)).toEqual([]);
});

test("navega do índice para um tema, daí para o próximo e volta pelo menu; links entre temas funcionam", async ({ page }) => {
  await preparar(page);
  await page.goto("/ajuda");
  await page.getByRole("navigation", { name: "Temas da ajuda" }).getByRole("link", { name: "Primeiros passos" }).click();
  await expect(page).toHaveURL(/\/ajuda\/primeiros-passos$/);
  await expect(page).toHaveTitle("Primeiros passos — Ajuda do Esquadro 3D");
  await expect(page.getByRole("heading", { level: 1, name: "Primeiros passos" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Temas da ajuda" }).getByRole("link", { name: "Primeiros passos" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2, name: "Criar a conta da marcenaria" })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // "Próximo" leva ao tema seguinte da lista
  await page.getByRole("navigation", { name: "Navegação entre temas" }).getByRole("link", { name: /Próximo/ }).click();
  await expect(page).toHaveURL(/\/ajuda\/ambiente-e-modulos$/);
  await expect(page.getByRole("heading", { level: 1, name: "Ambiente e módulos" })).toBeVisible();

  // link dentro do texto (era "catalogo.md" no Markdown)
  await page.locator("article").getByRole("link", { name: "Catálogo" }).first().click();
  await expect(page).toHaveURL(/\/ajuda\/catalogo$/);
  await expect(page.getByRole("heading", { level: 1, name: "Catálogo" })).toBeVisible();

  await page.getByRole("navigation", { name: "Temas da ajuda" }).getByRole("link", { name: "Início" }).click();
  await expect(page).toHaveURL(/\/ajuda$/);
  expect(await violacoesCsp(page)).toEqual([]);
});

test("páginas com tabela (Móvel na foto e Perguntas frequentes) também passam no axe", async ({ page }) => {
  await preparar(page);
  await page.goto("/ajuda/movel-na-foto");
  await expect(page.getByRole("region", { name: /Tabela: Mensagens e o que fazer/ })).toBeVisible();
  expect(await graves(page)).toEqual([]);
  await page.goto("/ajuda/perguntas-frequentes");
  await expect(page.getByRole("heading", { level: 1, name: "Perguntas frequentes" })).toBeVisible();
  expect(await graves(page)).toEqual([]);
  expect(await violacoesCsp(page)).toEqual([]);
});

test("o editor tem o link Ajuda na barra do topo, que abre /ajuda em nova aba", async ({ page, context }) => {
  await page.goto("/");
  await abrirMenuConta(page);
  const link = page.getByRole("banner").getByRole("link", { name: /^Ajuda/ });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "/ajuda");
  await expect(link).toHaveAttribute("target", "_blank");
  expect(await link.getAttribute("rel")).toContain("noopener");
  const [nova] = await Promise.all([context.waitForEvent("page"), link.click()]);
  await nova.waitForLoadState();
  await expect(nova).toHaveURL(/\/ajuda$/);
  await expect(nova.getByRole("heading", { level: 1, name: "Ajuda do Esquadro 3D" })).toBeVisible();
  await nova.close();
});
