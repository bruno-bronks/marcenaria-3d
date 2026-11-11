// E2E da validação estrutural de prateleiras (RF-014, SPEC-001 R20–R25) no editor em modo demonstração.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("estante com prateleira longa: aviso crítico na lista e no detalhe; trocar o uso para Decoração faz o aviso sumir", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("total")).toContainText("R$");

  await page.getByRole("heading", { name: "Adicionar módulo" }).locator("..").getByRole("button", { name: /Estante/ }).click();
  const props = page.getByRole("complementary", { name: "Propriedades" });
  await expect(page.getByLabel("Nome do módulo")).toHaveValue("Estante 1");
  const largura = props.getByLabel("Largura");
  await largura.fill("1500"); await largura.press("Enter");

  // Lista de avisos do projeto: nível por texto (e ícone), mensagem sem jargão, números com vírgula.
  const lista = page.getByRole("list", { name: "Avisos de estrutura do projeto" });
  const daEstante = lista.getByRole("listitem").filter({ hasText: "do Estante 1" });
  await expect(daEstante.first()).toContainText("Crítico");
  await expect(daEstante.first()).toContainText(/deve envergar \d+(,\d)? mm com livros \(50 kg\/m\) — limite \d+,\d mm\./);
  await expect(daEstante.first().locator("svg[aria-hidden='true']")).toBeVisible();

  // Detalhe no módulo selecionado: vão, espessura, material, E com a origem, envergamento a longo prazo e sugestão.
  const detalhe = props.getByRole("group", { name: "Avisos de estrutura do módulo" });
  await expect(detalhe).toContainText("padrão do MDF");
  await expect(detalhe).toContainText(/com o tempo, até \d+(,\d)? mm/);
  await expect(detalhe).toContainText(/Sugestão: .*(Use chapa de \d+ mm|Divida o vão para até \d+ mm|divida o vão para até \d+ mm)/);

  // axe com o aviso na tela
  const r = await new AxeBuilder({ page }).exclude("section.stage canvas").analyze();
  const graves = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(graves.map((v) => `${v.id}: ${v.nodes.length} nó(s) — ${v.help}`)).toEqual([]);

  // Decoração (10 kg/m): a estante deixa de ter aviso; as demais prateleiras do exemplo não mudam.
  await props.getByLabel("Uso das prateleiras").selectOption({ label: "Decoração (10 kg/m)" });
  await expect(page.getByRole("list", { name: "Avisos de estrutura do projeto" }).getByRole("listitem").filter({ hasText: "do Estante 1" })).toHaveCount(0);
  await expect(detalhe).toHaveCount(0);

  // Desfazer devolve o uso padrão e o aviso volta.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect(props.getByLabel("Uso das prateleiras")).toHaveValue("");
  await expect(daEstante.first()).toContainText("Crítico");
});
