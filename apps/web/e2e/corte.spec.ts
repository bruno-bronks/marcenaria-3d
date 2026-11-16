// F4.1 — corte otimizado no navegador (SPEC-002 R14, R16; Z33 / T-SPEC-002-11; ADR-0022).
import { expect, test } from "@playwright/test";
import { consolidar } from "@esquadro/core";
import { projetoExemplo } from "../src/lib/exemplo";

/** Retângulos das peças desenhadas, chapa a chapa, em coordenadas da chapa (com refilo). */
const pecasDesenhadas = (page: import("@playwright/test").Page) =>
  page.locator("figure.sheet svg").evaluateAll((svgs) => svgs.map((s) =>
    [...s.querySelectorAll("g:not(.retalho) > rect")].map((r) => ["x", "y", "width", "height"].map((a) => Number(r.getAttribute(a)))).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!)));

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Nome do projeto")).toHaveValue("Cozinha — exemplo");
  await page.getByRole("tab", { name: "Plano de corte" }).click();
  await expect(page.getByTestId("total-chapas")).toContainText("chapas no total");
});

test("projeto novo usa o corte otimizado e mostra a comparação com o rápido", async ({ page }) => {
  await expect(page.getByLabel("Otimização do corte")).toHaveValue("otimizada-v1");
  await expect(page.getByTestId("ganho-corte")).toContainText("corte rápido usaria");
});

test("T-SPEC-002-11: o plano do Web Worker é idêntico ao calculado no Node (Z33)", async ({ page }) => {
  let n = 0;
  const R = consolidar(projetoExemplo(() => `e${++n}`));
  const S = R.config;
  const esperado = R.cut.flatMap((g) => g.resultado.sheets.map((s) =>
    s.used.map((u) => [u.x + S.trim, u.y + S.trim, u.w, u.h]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!)));
  await expect.poll(() => pecasDesenhadas(page)).toEqual(esperado);
});

test("R12: retalhos desenhados na última chapa de cada material, iguais aos do Node", async ({ page }) => {
  let n = 0;
  const R = consolidar(projetoExemplo(() => `e${++n}`));
  const total = R.cut.reduce((a, g) => a + g.retalhos.length, 0);
  expect(total).toBeGreaterThan(0);
  await expect(page.getByTestId("retalho")).toHaveCount(total);
  await expect(page.getByTestId("retalhos")).toContainText(`${total} retalho`);
  const r = R.cut.find((g) => g.retalhos.length)!.retalhos[0]!;
  await expect(page.getByTestId("retalho").filter({ hasText: `Retalho ${r.w}×${r.h}` }).first()).toBeVisible();
});

test("trocar para o rápido: entra no desfazer e nunca usa menos chapas que o otimizado", async ({ page }) => {
  const chapas = async () => Number((await page.getByTestId("total-chapas").textContent())!.match(/^(\d+)/)![1]);
  const otimizada = await chapas();
  await page.getByLabel("Otimização do corte").selectOption("rapida");
  await expect(page.getByTestId("ganho-corte")).toHaveCount(0);
  expect(await chapas()).toBeGreaterThanOrEqual(otimizada);
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect(page.getByLabel("Otimização do corte")).toHaveValue("otimizada-v1");
});
