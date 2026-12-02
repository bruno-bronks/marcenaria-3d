// F3.4d (SPEC-007 R23): painel Equipe em navegador real, com sessão e API simuladas por page.route.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

type Membro = { id: string; nome: string; email: string; papeis: string[]; situacao: string; voce: boolean };

async function simular(page: Page, papeis: string[]) {
  const pedidos: Array<{ metodo: string; url: string; corpo: unknown }> = [];
  let membros: Membro[] = [
    { id: "1001", nome: "Ana Lima", email: "ana@a.com.br", papeis: ["dono"], situacao: "ativo", voce: true },
    { id: "1002", nome: "Beto Reis", email: "beto@a.com.br", papeis: ["projetista"], situacao: "ativo", voce: false },
  ];
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "1001", nome: "Ana" }, organizacao: "org", papeis } }));
  for (const p of ["**/v1/projetos**", "**/v1/catalogo**", "**/v1/empresa**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));   // F5.4: mapa de compatibilidade vazio
  await page.route("**/v1/equipe**", async (r: Route) => {
    const req = r.request();
    const url = new URL(req.url()).pathname;
    const corpo = req.postData() ? req.postDataJSON() : null;
    pedidos.push({ metodo: req.method(), url, corpo });
    if (req.method() === "GET") return r.fulfill({ json: { membros } });
    if (url === "/v1/equipe/convites") {
      const m = { id: "1003", ...(corpo as { nome: string; email: string; papeis: string[] }), situacao: "pendente", voce: false };
      membros = [...membros, m];
      return r.fulfill({ status: 201, json: { membro: m, convite: "enviado" } });
    }
    if (url.endsWith("/papeis")) {
      const id = url.split("/")[3];
      membros = membros.map((m) => (m.id === id ? { ...m, papeis: (corpo as { papeis: string[] }).papeis } : m));
      return r.fulfill({ json: membros.find((m) => m.id === id) });
    }
    if (req.method() === "DELETE") { membros = membros.filter((m) => m.id !== url.split("/")[3]); return r.fulfill({ status: 204, body: "" }); }
    return r.fulfill({ status: 404, json: {} });
  });
  return pedidos;
}

test("equipe: o dono convida, muda o papel e remove", async ({ page }) => {
  const pedidos = await simular(page, ["dono"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Equipe" }).click();
  const painel = page.getByRole("region", { name: "Equipe" });
  await expect(painel.getByTestId("membro")).toHaveCount(2);

  const convite = painel.getByRole("form", { name: "Convidar pessoa" });
  await convite.getByLabel("Nome").fill("Davi Nunes");
  await convite.getByLabel("E-mail").fill("Davi@A.com.br");
  await convite.getByRole("checkbox", { name: /^Produção/ }).check();
  await painel.getByRole("button", { name: "Enviar convite" }).click();
  await expect(painel.getByText("Convite pendente")).toBeVisible();
  expect(pedidos.find((p) => p.url === "/v1/equipe/convites")!.corpo).toEqual({ nome: "Davi Nunes", email: "davi@a.com.br", papeis: ["projetista", "producao"] });

  const beto = painel.getByTestId("membro").filter({ hasText: "Beto Reis" });
  await beto.getByRole("checkbox", { name: "Leitura" }).check();
  await beto.getByRole("button", { name: "Salvar papéis" }).click();
  await expect(beto.getByRole("button", { name: "Salvar papéis" })).toHaveCount(0);
  expect(pedidos.find((p) => p.url === "/v1/equipe/1002/papeis")!.corpo).toEqual({ papeis: ["projetista", "leitura"] });

  page.once("dialog", (d) => void d.accept());
  await beto.getByRole("button", { name: "Remover" }).click();
  await expect(painel.getByTestId("membro")).toHaveCount(2);
  await expect(painel.getByText("Beto Reis")).toHaveCount(0);

  const axe = await new AxeBuilder({ page }).include("#equipe").analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
});

test("projetista não vê o botão Equipe", async ({ page }) => {
  await simular(page, ["projetista"]);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Projetos" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Equipe" })).toHaveCount(0);
});
