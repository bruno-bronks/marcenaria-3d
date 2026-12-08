// Caminho até as ações da barra do topo (SPEC-009 R5), igual para as três faixas: menus suspensos na ampla, gaveta nas outras.
import { expect, type Page } from "@playwright/test";

const GRUPO: Record<string, string> = {
  "Novo projeto": "Projeto", "Projetos": "Projeto", "Exportar projeto": "Projeto", "Importar projeto": "Projeto",
  "Produção": "Empresa", "Dados da empresa": "Empresa", "Equipe": "Empresa", "Plano": "Empresa",
};
const ampla = (page: Page) => (page.viewportSize()?.width ?? 1440) >= 1200;
const barra = (page: Page) => page.getByRole("banner");
/** O gatilho do menu da conta: "Conta de …" com login; "Ajuda e tema" sem. */
const gatilhoConta = (page: Page) => barra(page).getByRole("button", { name: /^(Conta de |Ajuda e tema)/ });

/** O editor abriu. */
export const editorPronto = (page: Page) => expect(page.getByLabel("Nome do projeto")).toBeVisible();

/** Abre o menu onde está o item e devolve o item (botão). */
export async function acharNoMenu(page: Page, item: string) {
  if (!ampla(page)) {
    await barra(page).getByRole("button", { name: "Menu", exact: true }).click();
    return page.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: item, exact: true });
  }
  const grupo = GRUPO[item];
  const gatilho = grupo ? barra(page).getByRole("button", { name: grupo, exact: true }) : gatilhoConta(page);
  await gatilho.click();
  return barra(page).getByRole("button", { name: item, exact: true });
}
export async function escolherNoMenu(page: Page, item: string) { await (await acharNoMenu(page, item)).click(); }

export async function abrirMenuConta(page: Page) {
  if (ampla(page)) await gatilhoConta(page).click();
  else await barra(page).getByRole("button", { name: "Menu", exact: true }).click();
}

/** Todos os itens de todos os menus, para conferir o que cada papel vê. Deixa os menus fechados. */
export async function itensDoMenu(page: Page): Promise<string[]> {
  const textos = async (raiz: ReturnType<Page["locator"]>) => (await raiz.locator(".item-menu").allTextContents()).map((t) => t.trim());
  if (!ampla(page)) {
    await barra(page).getByRole("button", { name: "Menu", exact: true }).click();
    const t = await textos(page.getByRole("dialog", { name: "Menu" }));
    await page.keyboard.press("Escape");
    return t;
  }
  await expect(gatilhoConta(page)).toBeVisible();   // a sessão já foi lida: os grupos do papel estão na barra
  const todos: string[] = [];
  for (const g of [barra(page).getByRole("button", { name: "Projeto", exact: true }), barra(page).getByRole("button", { name: "Empresa", exact: true }), gatilhoConta(page)]) {
    if (!(await g.count())) continue;
    await g.click();
    todos.push(...await textos(barra(page)));
    await page.keyboard.press("Escape");
  }
  return todos;
}
