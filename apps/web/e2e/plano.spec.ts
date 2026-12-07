// SPEC-007 R9–R11a (v1.5, F8.2): faixa de aviso, situação expirada, conta de teste que será apagada e painel Plano
// (Bronze, Prata e Ouro) em navegador real, com sessão e API simuladas.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const PLANOS = [
  { id: "bronze", nome: "Bronze", mensal: 29700, anual: 297000, usuarios: 1, projetosNoMes: 3, creditosIa: 1 },
  { id: "prata", nome: "Prata", mensal: 39700, anual: 397000, usuarios: 2, projetosNoMes: 5, creditosIa: 3 },
  { id: "ouro", nome: "Ouro", mensal: 54900, anual: 549000, usuarios: 3, projetosNoMes: 10, creditosIa: 5 },
];
const daqui = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString();

type Modo = "teste" | "expirada" | "teste_exclusao" | "exclusao";
// Exclusão às 14:30 de Brasília (17:30 UTC) daqui a algumas horas ou dias, para o texto ter data e hora conhecidas.
const NO_DIA = (dias: number) => { const d = new Date(Date.now() + dias * 86_400_000); d.setUTCHours(17, 30, 0, 0); return d; };
const dataBr = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()} às 14:30`;

async function simular(page: Page, papeis: string[], modo: Modo | boolean = "teste") {
  if (typeof modo === "boolean") modo = modo ? "expirada" : "teste";
  const expirada = modo === "expirada" || modo === "exclusao";
  const dono = papeis.includes("dono");
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "u", nome: "Ana" }, organizacao: "org", papeis } }));
  for (const p of ["**/v1/projetos**", "**/v1/catalogo**", "**/v1/empresa**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));   // F5.4: mapa de compatibilidade vazio
  // F8.2: exclusaoEm vem para todos os papéis; o aviso do 5º dia, só para o dono.
  const fimTeste = modo === "exclusao" ? NO_DIA(0) : modo === "teste_exclusao" ? NO_DIA(2) : null;
  const exclusaoEm = modo === "exclusao" ? NO_DIA(1).toISOString() : modo === "teste_exclusao" ? NO_DIA(3).toISOString() : null;
  await page.route("**/v1/assinatura", (r: Route) => r.fulfill({ json: expirada
    ? {
      plano: null, situacao: "expirada", planoPago: null, fimTeste: fimTeste?.toISOString() ?? daqui(-2), fimPago: null, fimCarencia: null,
      limites: { usuarios: 0, projetosNoMes: 0, consultasIa: 0 }, uso: { projetosNoMes: 3, consultasIa: 1, renovaEm: daqui(20) },
      aviso: null, exclusaoEm, ...(dono ? { planos: PLANOS } : {}), cobrancaHabilitada: false,
    }
    : {
      plano: "bronze", situacao: "teste", planoPago: null, fimTeste: fimTeste?.toISOString() ?? daqui(2), fimPago: null, fimCarencia: null,
      limites: { usuarios: 1, projetosNoMes: 3, consultasIa: 1 }, uso: { projetosNoMes: 2, consultasIa: 0, renovaEm: daqui(20) },
      aviso: dono ? { tipo: "teste_acabando", ate: fimTeste?.toISOString() ?? daqui(2) } : null, exclusaoEm,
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

test.describe("conta de teste que será apagada (R11a, F8.2)", () => {
  test("5º dia do teste: o dono vê quando o teste termina e o pedido para assinar", async ({ page }) => {
    await simular(page, ["dono"], "teste_exclusao");
    await page.goto("/");
    const faixa = page.locator(".faixa-plano");
    await expect(faixa).toContainText(`Seu teste termina em ${dataBr(NO_DIA(2))} (horário de Brasília). Assine um plano para manter seus projetos.`);
    await expect(faixa).not.toContainText("nada é apagado");
  });

  test("últimas 24 h, dono: faixa fixa com a data e hora da exclusão e o botão Assinar, que abre o painel Plano", async ({ page }) => {
    await simular(page, ["dono"], "exclusao");
    await page.goto("/");
    const faixa = page.locator(".faixa-plano");
    await expect(faixa).toContainText(`Sua conta e todos os dados serão apagados em ${dataBr(NO_DIA(1))} (horário de Brasília). Assine agora para mantê-los.`);
    await expect(faixa).toHaveCSS("position", "sticky");
    await faixa.getByRole("button", { name: "Assinar" }).click();
    await expect(page.getByRole("region", { name: "Plano" }).getByText("Sem plano ativo", { exact: true })).toBeVisible();
    const axe = await new AxeBuilder({ page }).include(".faixa-plano").analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  });

  test("últimas 24 h, outros papéis: a mesma faixa, sem botão, pedindo para falar com o dono", async ({ page }) => {
    await simular(page, ["projetista"], "exclusao");
    await page.goto("/");
    const faixa = page.locator(".faixa-plano");
    await expect(faixa).toContainText(`A conta da empresa e todos os dados serão apagados em ${dataBr(NO_DIA(1))} (horário de Brasília). Fale com o dono da empresa para assinar um plano e mantê-los.`);
    await expect(faixa.getByRole("button")).toHaveCount(0);
  });
});
