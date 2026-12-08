// F3.2 (ADR-0018): página pública da proposta em navegador real, com a API simulada por page.route.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";

function visao(status = "enviado") {
  return {
    projeto: "Cozinha Silva", cliente: "Maria Silva", versao: 3, status,
    emitidoEmMs: Date.now() - 86_400_000, validoAteMs: Date.now() + 14 * 86_400_000,
    modulos: [
      { id: "m1", nome: "Balcão pia", tipo: "balcao", w: 800, h: 720, d: 560, valor: 185_050 },
      { id: "m2", nome: "Gaveteiro", tipo: "gaveteiro", w: 600, h: 720, d: 560, valor: 142_000 },
    ],
    total: 1_234_567, vista: 1_172_839, parcela: 123_457, parcelas: 10,
    descontoVista: 5, prazoDias: 30, garantiaMeses: 12,
    cena: {
      ambiente: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" },
      modulos: [
        { id: "m1", type: "balcao", nome: "Balcão pia", x: 0, y: 0, z: 0, rot: 0, w: 800, h: 720, d: 560, t: 18, doors: 2, drawers: 0, shelves: 1, div: 0,
          drawerPos: "topo", feet: true, panel: false, top: true, mat: "MDF-BR", matF: "MDF-CARV", matB: "MDF-BR", hinge: "DOB-1", slide: "COR-1", handle: "PUX-1", ov: {} },
      ],
      materiais: { "MDF-BR": { cor: "#f2f2f0", tex: "liso" }, "MDF-CARV": { cor: "#a07040", tex: "madeira" } },
    },
  };
}

/** API simulada: GET devolve a visão; POST registra a decisão. */
async function simularApi(page: Page, opts: { status?: number; corpo?: unknown } = {}) {
  const decisoes: unknown[] = [];
  let atual = visao();
  await page.route("**/v1/publico/propostas/**", async (route: Route) => {
    const req = route.request();
    if (opts.status) return route.fulfill({ status: opts.status, json: opts.corpo });
    if (req.method() === "POST" && req.url().endsWith("/decisao")) {
      const corpo = req.postDataJSON() as { decisao: string };
      decisoes.push(corpo);
      atual = visao(corpo.decisao === "aprovar" ? "aprovado" : "ajuste_pedido");
      return route.fulfill({ status: 200, json: { status: atual.status } });
    }
    return route.fulfill({ status: 200, json: atual });
  });
  return decisoes;
}

test("cliente abre o link, vê o total, aprova pelo diálogo e vê o resultado (sem o editor)", async ({ page }) => {
  const decisoes = await simularApi(page);
  await page.goto(`/p/o/${TOKEN}`);
  await expect(page.getByRole("heading", { level: 1, name: "Cozinha Silva" })).toBeVisible();
  await expect(page.getByText("Proposta v3")).toBeVisible();
  await expect(page.getByTestId("total-proposta")).toHaveText(/R\$\s12\.345,67/);
  await expect(page.getByRole("list", { name: "Módulos da proposta" }).getByRole("listitem")).toHaveCount(2);
  // 3D em modo leitura: o WebGL do Chromium desenha a cena (sem o aviso de degradação).
  await expect(page.getByRole("region", { name: "Visualização 3D do projeto" }).locator("canvas")).toBeVisible();
  await expect(page.getByText(/Não foi possível (mostrar|carregar|desenhar) o 3D/)).toHaveCount(0);
  // Só a página pública: nada do editor.
  await expect(page.getByRole("button", { name: "Projeto", exact: true })).toHaveCount(0);

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);

  await page.getByRole("button", { name: "Aprovar proposta" }).click();
  const dlg = page.getByRole("dialog", { name: "Aprovar esta proposta?" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel(/Seu nome/)).toBeFocused();
  const axeDialogo = await new AxeBuilder({ page }).analyze();
  expect(axeDialogo.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await dlg.getByLabel(/Seu nome/).fill("Maria");
  await dlg.getByRole("button", { name: "Confirmar aprovação" }).click();

  await expect(page.getByRole("heading", { name: "Proposta aprovada" })).toBeVisible();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("button", { name: "Aprovar proposta" })).toHaveCount(0);
  expect(decisoes).toEqual([{ decisao: "aprovar", nome: "Maria" }]);
});

test("celular: a página cabe na tela e os botões ficam ao alcance", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await simularApi(page);
  await page.goto(`/p/o/${TOKEN}`);
  await expect(page.getByTestId("total-proposta")).toBeVisible();
  const larguraDoc = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(larguraDoc).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Pedir ajuste" }).click();
  await expect(page.getByRole("dialog").getByLabel(/O que você quer mudar/)).toBeVisible();
});

test("link desconhecido: mensagem de proposta não encontrada", async ({ page }) => {
  await simularApi(page, { status: 404, corpo: { codigo: "PROPOSTA_NAO_ENCONTRADA" } });
  await page.goto(`/p/o/${TOKEN}`);
  await expect(page.getByText("Proposta não encontrada. Confira o link recebido.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Projeto", exact: true })).toHaveCount(0);
});
