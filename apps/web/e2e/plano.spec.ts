// F3.5a (SPEC-007 R9–R11): faixa de aviso e painel Plano em navegador real, com sessão e API simuladas.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const PLANOS = [
  { id: "inicial", nome: "Inicial", mensal: 0, anual: null, usuarios: 1, projetosAtivos: 3, creditosIa: 5 },
  { id: "oficina", nome: "Oficina", mensal: 14900, anual: 149000, usuarios: 5, projetosAtivos: 50, creditosIa: 60 },
  { id: "industria", nome: "Indústria", mensal: 39900, anual: 399000, usuarios: 20, projetosAtivos: null, creditosIa: 250 },
];
const daqui = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString();

async function simular(page: Page, papeis: string[]) {
  const dono = papeis.includes("dono");
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "u", nome: "Ana" }, organizacao: "org", papeis } }));
  for (const p of ["**/v1/projetos**", "**/v1/catalogo**", "**/v1/empresa**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));   // F5.4: mapa de compatibilidade vazio
  await page.route("**/v1/assinatura", (r: Route) => r.fulfill({ json: {
    plano: "oficina", situacao: "teste", planoPago: null, fimTeste: daqui(2), fimPago: null, fimCarencia: null,
    limites: { usuarios: 5, projetosAtivos: 50 }, uso: { projetosAtivos: 7 },
    aviso: dono ? { tipo: "teste_acabando", ate: daqui(2) } : null,
    ...(dono ? { planos: PLANOS } : {}), cobrancaHabilitada: false,
  } }));
}

test("dono: faixa avisa o fim do teste e leva ao painel Plano, com a tabela de planos", async ({ page }) => {
  await simular(page, ["dono"]);
  await page.goto("/");
  const faixa = page.locator(".faixa-plano");
  await expect(faixa).toContainText("O período de teste termina em 2 dias");
  await faixa.getByRole("button", { name: "Ver plano" }).click();
  const painel = page.getByRole("region", { name: "Plano" });
  await expect(painel.getByText("Período de teste", { exact: true })).toBeVisible();
  await expect(painel.getByText("7 de 50 ativos")).toBeVisible();
  await expect(painel.getByRole("table")).toContainText("R$ 3.990,00");
  await expect(painel.getByText(/A assinatura pelo app abre em breve/)).toBeVisible();

  const axe = await new AxeBuilder({ page }).include("#plano").include(".faixa-plano").analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
});

test("projetista: sem faixa nem preços, mas vê o plano pela barra", async ({ page }) => {
  await simular(page, ["projetista"]);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Projetos" })).toBeVisible();
  await expect(page.locator(".faixa-plano")).toHaveCount(0);
  await page.getByRole("button", { name: "Plano", exact: true }).click();
  const painel = page.getByRole("region", { name: "Plano" });
  await expect(painel.getByText("7 de 50 ativos")).toBeVisible();
  await expect(painel.getByRole("table")).toHaveCount(0);
});
