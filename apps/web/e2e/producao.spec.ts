// F3.3 (ADR-0019): painel Produção em navegador real, com sessão e API simuladas por page.route.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const ordem = (n: number, status: string) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, numero: n, codigo: `OP-000${n}`, status, projetoId: "p1", projeto: `Cozinha ${n}`,
  versao: 2, projetoRev: 5, criadaEm: "2026-11-09T15:00:00Z", atualizadaEm: "2026-11-09T15:00:00Z",
});

async function simular(page: Page, papeis: string[]) {
  const mudancas: unknown[] = [];
  let ordens = [ordem(1, "a_fazer"), ordem(2, "pronta")];
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "u", nome: "Oficina" }, organizacao: "org", papeis } }));
  await page.route("**/v1/projetos**", (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo**", (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));   // F5.4: mapa de compatibilidade vazio
  await page.route("**/v1/ordens**", async (r: Route) => {
    const req = r.request();
    if (req.method() === "POST") {
      const corpo = req.postDataJSON() as { status: string };
      mudancas.push(corpo);
      ordens = ordens.map((o) => (o.id === req.url().split("/").at(-2) ? { ...o, status: corpo.status } : o));
      return r.fulfill({ json: ordens.find((o) => o.id === req.url().split("/").at(-2)) });
    }
    return r.fulfill({ json: { itens: ordens } });
  });
  return mudancas;
}

test("produção: abre o painel pela barra, vê a fila e inicia a produção", async ({ page }) => {
  const mudancas = await simular(page, ["producao"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Produção" }).click();
  const painel = page.getByRole("region", { name: "Produção" });
  await expect(painel.getByText("OP-0001")).toBeVisible();
  await expect(painel.getByRole("tab", { name: /A fazer\s*1/ })).toHaveAttribute("aria-selected", "true");
  await painel.getByRole("button", { name: "Iniciar produção" }).click();
  await expect.poll(() => mudancas).toEqual([{ status: "em_producao" }]);
  await expect(painel.getByText("OP-0001")).toHaveCount(0);
  await painel.getByRole("tab", { name: /Em produção/ }).click();
  await expect(painel.getByRole("button", { name: "Marcar pronta" })).toBeVisible();

  const axe = await new AxeBuilder({ page }).include("#producao").analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
});

test("projetista vê a fila sem botões de mudança de status", async ({ page }) => {
  await simular(page, ["projetista"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Produção" }).click();
  await expect(page.getByText("OP-0001")).toBeVisible();
  await expect(page.getByRole("button", { name: "Iniciar produção" })).toHaveCount(0);
});

test("modo demonstração: sem botão Produção", async ({ page }) => {
  await page.route("**/auth/sessao", (r) => r.fulfill({ json: { autenticado: false } }));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Projetos" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Produção" })).toHaveCount(0);
});
