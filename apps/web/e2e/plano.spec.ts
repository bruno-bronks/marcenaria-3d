// SPEC-007 R9–R11 (v1.5): faixa de aviso, situação expirada e painel Plano (Bronze, Prata e Ouro) em navegador real,
// com sessão e API simuladas.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const PLANOS = [
  { id: "bronze", nome: "Bronze", mensal: 29700, anual: 297000, usuarios: 1, projetosNoMes: 3, creditosIa: 1 },
  { id: "prata", nome: "Prata", mensal: 39700, anual: 397000, usuarios: 2, projetosNoMes: 5, creditosIa: 3 },
  { id: "ouro", nome: "Ouro", mensal: 54900, anual: 549000, usuarios: 3, projetosNoMes: 10, creditosIa: 5 },
];
const daqui = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString();

async function simular(page: Page, papeis: string[], expirada = false) {
  const dono = papeis.includes("dono");
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "u", nome: "Ana" }, organizacao: "org", papeis } }));
  for (const p of ["**/v1/projetos**", "**/v1/catalogo**", "**/v1/empresa**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));   // F5.4: mapa de compatibilidade vazio
  await page.route("**/v1/assinatura", (r: Route) => r.fulfill({ json: expirada
    ? {
      plano: null, situacao: "expirada", planoPago: null, fimTeste: daqui(-2), fimPago: null, fimCarencia: null,
      limites: { usuarios: 0, projetosNoMes: 0, consultasIa: 0 }, uso: { projetosNoMes: 3, consultasIa: 1, renovaEm: daqui(20) },
      aviso: null, ...(dono ? { planos: PLANOS } : {}), cobrancaHabilitada: false,
    }
    : {
      plano: "bronze", situacao: "teste", planoPago: null, fimTeste: daqui(2), fimPago: null, fimCarencia: null,
      limites: { usuarios: 1, projetosNoMes: 3, consultasIa: 1 }, uso: { projetosNoMes: 2, consultasIa: 0, renovaEm: daqui(20) },
      aviso: dono ? { tipo: "teste_acabando", ate: daqui(2) } : null,
      ...(dono ? { planos: PLANOS } : {}), cobrancaHabilitada: false,
    } }));
}

test("dono: faixa avisa o fim do teste e leva ao painel Plano, com os três planos, preços e limites", async ({ page }) => {
  await simular(page, ["dono"]);
  await page.goto("/");
  const faixa = page.locator(".faixa-plano");
  await expect(faixa).toContainText("O período de teste termina em 2 dias");
  await faixa.getByRole("button", { name: "Ver plano" }).click();
  const painel = page.getByRole("region", { name: "Plano" });
  await expect(painel.getByText("Período de teste", { exact: true })).toBeVisible();
  await expect(painel.getByText("2 de 3")).toBeVisible();
  const tabela = painel.getByRole("table");
  await expect(tabela).toContainText("Consultas de IA por mês");
  await expect(tabela).toContainText("Projetos novos por mês");
  await expect(tabela).toContainText("R$ 297,00");
  await expect(tabela).toContainText("R$ 5.490,00");
  await expect(painel.getByText(/A assinatura pelo app abre em breve/)).toBeVisible();

  const axe = await new AxeBuilder({ page }).include("#plano").include(".faixa-plano").analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
});

test("projetista: sem faixa nem preços, mas vê o plano e o uso do mês pela barra", async ({ page }) => {
  await simular(page, ["projetista"]);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Projetos" })).toBeVisible();
  await expect(page.locator(".faixa-plano")).toHaveCount(0);
  await page.getByRole("button", { name: "Plano", exact: true }).click();
  const painel = page.getByRole("region", { name: "Plano" });
  await expect(painel.getByText("2 de 3")).toBeVisible();
  await expect(painel.getByRole("table")).toHaveCount(0);
});

test("teste acabou: faixa fixa para o dono com o botão Assinar; outros papéis são orientados a pedir ao dono", async ({ page }) => {
  await simular(page, ["dono"], true);
  await page.goto("/");
  const faixa = page.locator(".faixa-plano");
  await expect(faixa).toContainText("Seu teste acabou. Assine um plano para continuar criando projetos.");
  await faixa.getByRole("button", { name: "Assinar" }).click();
  const painel = page.getByRole("region", { name: "Plano" });
  await expect(painel.getByText("Sem plano ativo", { exact: true })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include("#plano").include(".faixa-plano").analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
});

test("teste acabou, papel projetista: faixa pede para falar com o dono", async ({ page }) => {
  await simular(page, ["projetista"], true);
  await page.goto("/");
  await expect(page.locator(".faixa-plano")).toContainText("Peça ao dono da empresa para assinar um plano");
});
