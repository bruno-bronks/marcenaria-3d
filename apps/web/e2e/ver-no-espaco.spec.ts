// F7.2 (SPEC-008 R11–R16, ADR-0029): "Ver no meu espaço" em navegador real. O Chromium do Playwright não tem realidade
// aumentada, então o diálogo mostra o 3D do <model-viewer> e a mensagem de aparelho sem suporte (R14).
import { expect, test, type Page } from "@playwright/test";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
const SEM_AR = "Este aparelho não abre a realidade aumentada pelo navegador. No celular, use o Chrome no Android ou o Safari no iPhone.";

async function confereDialogo(page: Page) {
  const dlg = page.getByTestId("dialogo-ver-no-espaco");
  await expect(dlg).toBeVisible();
  const mv = dlg.locator("model-viewer");
  await expect(mv).toHaveCount(1, { timeout: 15_000 });
  await expect(mv).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => mv.evaluate((e) => (e as HTMLElement & { loaded: boolean }).loaded), { timeout: 15_000 }).toBe(true);
  await expect(mv).toHaveAttribute("ios-src", /^blob:/);
  await expect(mv).toHaveAttribute("ar-modes", "webxr quick-look");
  await expect(dlg.getByTestId("sem-suporte-ar")).toHaveText(SEM_AR, { timeout: 15_000 });
  await expect(dlg.getByRole("alert")).toHaveCount(0);
  await dlg.getByRole("button", { name: "Fechar" }).click();
  await expect(dlg).toBeHidden();
}

test("editor: o visualizador só carrega no clique e abre o projeto inteiro", async ({ page }) => {
  const pedidos: string[] = [];
  page.on("request", (r) => pedidos.push(r.url()));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Projetos" })).toBeVisible();
  expect(pedidos.some((u) => u.includes("model-viewer"))).toBe(false);

  await page.getByRole("button", { name: "Ver no meu espaço" }).first().click();
  await confereDialogo(page);
  expect(pedidos.some((u) => u.includes("model-viewer"))).toBe(true);
  // Nada sai para fora da origem (sem CDN).
  const origem = new URL(page.url()).origin;
  expect(pedidos.filter((u) => !u.startsWith(origem) && !u.startsWith("blob:") && !u.startsWith("data:"))).toEqual([]);
});

test("proposta pública: botão acima do 3D abre o modelo da versão emitida", async ({ page }) => {
  await page.route("**/v1/publico/propostas/**", (route) => route.fulfill({ status: 200, json: {
    projeto: "Cozinha Silva", cliente: "Maria Silva", versao: 3, status: "enviado",
    emitidoEmMs: Date.now() - 86_400_000, validoAteMs: Date.now() + 14 * 86_400_000,
    modulos: [{ id: "m1", nome: "Balcão pia", tipo: "balcao", w: 800, h: 720, d: 560, valor: 185_050 }],
    total: 185_050, vista: 175_798, parcela: 18_505, parcelas: 10, descontoVista: 5, prazoDias: 30, garantiaMeses: 12,
    cena: {
      ambiente: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" },
      modulos: [
        { id: "m1", type: "balcao", nome: "Balcão pia", x: 0, y: 0, z: 0, rot: 0, w: 800, h: 720, d: 560, t: 18, doors: 2, drawers: 0, shelves: 1, div: 0,
          drawerPos: "topo", feet: true, panel: false, top: true, mat: "MDF-BR", matF: "MDF-CARV", matB: "MDF-BR", hinge: "DOB-1", slide: "COR-1", handle: "PUX-1", ov: {} },
      ],
      materiais: { "MDF-BR": { cor: "#f2f2f0", tex: "liso" }, "MDF-CARV": { cor: "#a07040", tex: "madeira" } },
    },
  } }));
  await page.goto(`/p/o/${TOKEN}`);
  await expect(page.getByRole("heading", { level: 1, name: "Cozinha Silva" })).toBeVisible();
  await page.getByRole("button", { name: "Ver no meu espaço" }).click();
  await confereDialogo(page);
});
