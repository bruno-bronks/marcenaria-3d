// O app aberto durante um 502 passageiro (troca de pods num deploy) não fica preso em "Offline": tenta de novo sozinho.
import { expect, test } from "@playwright/test";

test("sessão com 502 na abertura: mostra Offline e, quando o servidor volta, troca para Entrar sem recarregar", async ({ page }) => {
  let chamadas = 0;
  await page.route("**/auth/sessao", (rota) => {
    chamadas++;
    return chamadas === 1
      ? rota.fulfill({ status: 502, body: "Bad Gateway" })
      : rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ autenticado: false }) });
  });
  await page.goto("/");
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Entrar" }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Offline", { exact: true })).toHaveCount(0);
  expect(chamadas).toBe(2);
});
