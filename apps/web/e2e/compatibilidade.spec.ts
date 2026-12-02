// F5.4 (SPEC-006 R8, R22, R23; Z41): mapa de compatibilidade em navegador real. Sessão e projeto-svc são simulados por page.route
// (um servidor falso em memória para as arestas); o core roda de verdade no Web Worker, com as arestas e o catálogo efetivo.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const DOB_BLUM = "BLM-71B3550";
const NOME_DOB_BLUM = "Dobradiça Clip top Blumotion 110° reta";

interface Aresta { id: string; tipo: string; de: string; para?: string; requisito?: unknown; nota?: string; criadoEm: string; criadoPor: string }
interface Opcoes { papeis?: string[]; arestas?: Aresta[]; autenticado?: boolean; criar?: (r: Route) => Promise<void> | void }

async function simular(page: Page, o: Opcoes = {}) {
  const arestas = [...(o.arestas ?? [])];
  const corpos: Record<string, unknown>[] = [];
  const removidas: string[] = [];
  const pedidos: string[] = [];
  page.on("request", (q) => pedidos.push(`${q.method()} ${new URL(q.url()).pathname}`));
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({
    json: o.autenticado === false ? { autenticado: false } : { autenticado: true, usuario: { id: "1001", nome: "Ana" }, organizacao: "org", papeis: o.papeis ?? ["dono"] },
  }));
  for (const p of ["**/v1/projetos**", "**/v1/catalogo**", "**/v1/empresa**", "**/v1/assinatura**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/creditos-ia", (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/ia/estado", (r: Route) => r.fulfill({ json: { disponivel: false, motivo: "provedor-indisponivel", creditos: null } }));
  await page.route("**/v1/conhecimento/documentos", (r: Route) => r.fulfill({ json: { documentos: [], limite: 100 } }));
  await page.route("**/v1/catalogo/compatibilidade", async (r: Route) => {
    if (r.request().method() === "POST") {
      const corpo = r.request().postDataJSON() as Record<string, unknown>;
      corpos.push(corpo);
      if (o.criar) return o.criar(r);
      const nova = { ...corpo, id: `00000000-0000-4000-8000-${String(arestas.length + 1).padStart(12, "0")}`, criadoEm: "2026-12-02T12:00:00Z", criadoPor: "Ana" } as Aresta;
      arestas.push(nova);
      return r.fulfill({ status: 201, json: nova });
    }
    return r.fulfill({ json: { arestas, limite: 2000 } });
  });
  await page.route("**/v1/catalogo/compatibilidade/*", async (r: Route) => {
    const id = r.request().url().split("/").pop()!;
    removidas.push(id);
    const i = arestas.findIndex((a) => a.id === id);
    if (i < 0) return r.fulfill({ status: 404, headers: { "content-type": "application/problem+json" }, json: { type: "about:blank", title: "Não encontrada", status: 404, codigo: "COMPAT_NAO_ENCONTRADA" } });
    arestas.splice(i, 1);
    await r.fulfill({ status: 204 });
  });
  return { arestas, corpos, removidas, pedidos };
}

const lista = (page: Page) => page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem");
async function abrir(page: Page) {
  await page.goto("/");
  await expect(lista(page)).toHaveCount(8);
}
const abrirCompatibilidade = async (page: Page, nome = NOME_DOB_BLUM) => {
  await page.getByRole("tab", { name: "Catálogo" }).click();
  await page.getByRole("button", { name: `Compatibilidade de ${nome}` }).click();
};
const achadosFerragem = (page: Page) => page.locator("[data-testid='achado'][data-codigo='REV_REQUISITO_FERRAGEM']");

test("cadastrar a exigência da dobradiça: porta de 18 mm sem alerta; 25 mm gera o alerta com Trocar por; trocar tira o alerta e desfazer o devolve", async ({ page }) => {
  const s = await simular(page);
  await abrir(page);
  await expect(page.getByTestId("revisao-selo")).toHaveText("4 alertas (4 baixas)");

  // Catálogo → dobradiça → Compatibilidade → exige espessura de porta de 16 a 19 mm
  await abrirCompatibilidade(page);
  const secao = page.getByTestId("compat");
  await expect(secao.getByTestId("compat-furacao")).toContainText("caneco Ø35");
  await expect(secao.getByTestId("compat-vazio")).toBeVisible();
  await expect(secao.getByTestId("compat-contador")).toHaveText("0 de 2000 regras da empresa");
  await secao.getByLabel("Tipo da regra").selectOption("exige");
  await secao.getByLabel("Espessura mínima da porta (mm)").fill("16");
  await secao.getByLabel("Espessura máxima da porta (mm)").fill("19");
  await secao.getByLabel(/^Nota/).fill("Só serve em porta fina.");
  await secao.getByRole("button", { name: "Adicionar regra" }).click();
  await expect(secao.getByTestId("compat-aresta")).toHaveCount(1);
  await expect(secao.getByTestId("compat-aresta")).toContainText("Exige porta de 16 a 19 mm");
  await expect(secao.getByTestId("compat-aresta")).toContainText("Só serve em porta fina.");
  await expect(secao.getByTestId("compat-contador")).toHaveText("1 de 2000 regras da empresa");
  expect(s.corpos[0]).toEqual({ tipo: "exige", de: DOB_BLUM, requisito: { tipo: "espessura_porta", min: 16, max: 19 }, nota: "Só serve em porta fina." });

  const r = await new AxeBuilder({ page }).include("[data-testid='compat']").withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);

  // Módulos: o balcão tem porta de 18 mm → continua sem alerta de ferragem
  await page.getByRole("tab", { name: "Módulos" }).click();
  await page.getByRole("button", { name: /Balcão pia/ }).first().click();
  await expect(page.getByTestId("revisao-selo")).toHaveText("4 alertas (4 baixas)");

  // espessura 25 mm → REV_REQUISITO_FERRAGEM (alta) com os substitutos
  await page.locator("#esp").selectOption("25");
  await expect(page.getByTestId("revisao-selo")).toContainText("1 alta");
  await page.getByTestId("revisao-selo").click();
  await expect(achadosFerragem(page)).toHaveCount(1);
  const achado = achadosFerragem(page);
  await expect(achado).toContainText("aceita porta de 16 a 19 mm");
  await expect(achado.getByTestId("achado-troca")).toContainText("Substitutos");
  await expect(achado.getByTestId("substituto").first()).toContainText("mesmo tipo");
  const trocar = achado.getByRole("button", { name: /^Trocar por / });
  const nomeNovo = ((await achado.getByTestId("substituto").first().locator(".snome").textContent()) ?? "").trim();
  expect(nomeNovo).not.toBe("");
  await expect(page.locator("#dob")).toHaveValue(DOB_BLUM);

  // trocar: a dobradiça do módulo muda e o alerta some
  await trocar.first().click();
  await expect(achadosFerragem(page)).toHaveCount(0);
  await expect(page.locator("#dob")).not.toHaveValue(DOB_BLUM);
  await expect(page.locator("#dob option:checked")).toContainText(nomeNovo.slice(0, 20));

  // desfazer: volta a dobradiça e o alerta
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(page.locator("#dob")).toHaveValue(DOB_BLUM);
  await expect(achadosFerragem(page)).toHaveCount(1);
});

test("remover pede confirmação; a regra some do mapa e do servidor, e o alerta junto", async ({ page }) => {
  const s = await simular(page, {
    arestas: [{ id: "00000000-0000-4000-8000-0000000000aa", tipo: "exige", de: DOB_BLUM, requisito: { tipo: "espessura_porta", min: 16, max: 19 }, criadoEm: "2026-12-01T10:00:00Z", criadoPor: "Ana" }],
  });
  await abrir(page);
  await page.getByRole("button", { name: /Balcão pia/ }).first().click();
  await page.locator("#esp").selectOption("25");
  await expect(page.getByTestId("revisao-selo")).toContainText("1 alta");   // a regra vinda do servidor já vale

  await abrirCompatibilidade(page);
  await expect(page.getByTestId("compat-aresta")).toHaveCount(1);
  await page.getByRole("button", { name: /^Remover a regra: Exige/ }).click();
  expect(s.removidas).toEqual([]);   // ainda só a confirmação
  await page.getByRole("button", { name: "Sim, remover" }).click();
  await expect(page.getByTestId("compat-aresta")).toHaveCount(0);
  expect(s.removidas).toEqual(["00000000-0000-4000-8000-0000000000aa"]);
  await page.getByRole("tab", { name: "Módulos" }).click();
  await expect(page.getByTestId("revisao-selo")).not.toContainText("alta");
});

test("o formulário valida no navegador e mostra o erro do servidor (409 duplicada)", async ({ page }) => {
  const s = await simular(page, {
    criar: (r) => r.fulfill({ status: 409, headers: { "content-type": "application/problem+json" }, json: { type: "about:blank", title: "Duplicada", status: 409, codigo: "COMPAT_DUPLICADA" } }),
  });
  await abrir(page);
  await abrirCompatibilidade(page);
  const secao = page.getByTestId("compat");
  await secao.getByLabel("Tipo da regra").selectOption("exige");
  await secao.getByLabel("Espessura mínima da porta (mm)").fill("20");
  await secao.getByLabel("Espessura máxima da porta (mm)").fill("19");
  await secao.getByRole("button", { name: "Adicionar regra" }).click();
  await expect(secao.getByTestId("compat-erro")).toContainText("não pode passar da máxima");
  expect(s.corpos).toHaveLength(0);   // recusado antes de enviar
  await secao.getByLabel("Espessura mínima da porta (mm)").fill("16");
  await secao.getByRole("button", { name: "Adicionar regra" }).click();
  await expect(secao.getByTestId("compat-erro")).toHaveText("Essa regra de compatibilidade já está cadastrada.");
  expect(s.corpos).toHaveLength(1);
});

test("quem só consulta (produção) vê as regras sem formulário; sem login não há pedido ao mapa", async ({ page, context }) => {
  await simular(page, {
    papeis: ["producao"],
    arestas: [{ id: "00000000-0000-4000-8000-0000000000bb", tipo: "substitui", de: DOB_BLUM, para: "HTT-8645I", criadoEm: "2026-12-01T10:00:00Z", criadoPor: "Ana" }],
  });
  await abrir(page);
  await abrirCompatibilidade(page);
  await expect(page.getByTestId("compat-aresta")).toContainText("Substituído por Dobradiça Sensys 8645i 110° com amortecedor");
  await expect(page.getByTestId("compat-form")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Remover a regra/ })).toHaveCount(0);

  const outra = await context.newPage();
  const s2 = await simular(outra, { autenticado: false });
  await abrir(outra);
  await expect(outra.getByTestId("revisao-selo")).toHaveText("4 alertas (4 baixas)");
  expect(s2.pedidos.filter((p) => p.includes("/v1/catalogo/compatibilidade"))).toEqual([]);
});
