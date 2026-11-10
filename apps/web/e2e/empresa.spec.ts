// F3.4b (SPEC-007 R24–R26): painel Empresa e identidade na página pública, em navegador real, com sessão e API simuladas por page.route.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
const HASH = "c".repeat(64);
/** PNG 1×1 válido. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const CONFIG = {
  sheetL: 2750, sheetW: 1850, kerf: 4, trim: 10, chargeMode: "inteira", perdaFita: 10, moM2: 135, instalacao: 450, frete: 180,
  margem: 35, impostos: 6, descontoVista: 5, parcelas: 10, prazo: 30, validade: 15, garantia: 12,
};
const PERFIL = { nome: "Marcenaria Silva", razaoSocial: null, documento: null, telefone: null, email: null, endereco: null, cor: null };

const semAxeGrave = async (page: Page, alvo?: string) => {
  const b = new AxeBuilder({ page });
  const r = await (alvo ? b.include(alvo) : b).analyze();
  expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
};

async function simular(page: Page, papeis: string[], inicial: Record<string, unknown> = {}) {
  let empresa = { perfil: { ...PERFIL }, configComercial: { ...CONFIG }, logo: null as unknown, atualizadaEm: "2026-11-10T12:00:00Z", ...inicial };
  const pedidos: { metodo: string; caminho: string; corpo?: unknown; tipo?: string }[] = [];
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "u", nome: "Silva" }, organizacao: "org", papeis } }));
  await page.route("**/v1/projetos**", (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo**", (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/empresa**", async (r: Route) => {
    const req = r.request();
    const caminho = new URL(req.url()).pathname;
    const metodo = req.method();
    if (metodo !== "GET") pedidos.push({ metodo, caminho, tipo: req.headers()["content-type"], corpo: caminho === "/v1/empresa/logo" ? undefined : req.postDataJSON() });
    if (caminho === "/v1/empresa/logo") {
      if (metodo === "GET") return r.fulfill({ status: 200, contentType: "image/png", body: PNG });
      if (metodo === "DELETE") { empresa = { ...empresa, logo: null }; return r.fulfill({ status: 204 }); }
      empresa = { ...empresa, logo: { tipo: "image/png", bytes: PNG.length, largura: 1, altura: 1, hash: HASH } };
      return r.fulfill({ json: empresa });
    }
    if (metodo === "PUT" && caminho === "/v1/empresa") {
      const corpo = req.postDataJSON() as Record<string, unknown>;
      if (corpo.documento === "11222333000199") return r.fulfill({ status: 422, contentType: "application/problem+json", json: { type: "about:blank", title: "Documento inválido", status: 422, codigo: "EMPRESA_DOCUMENTO_INVALIDO" } });
      empresa = { ...empresa, perfil: corpo as typeof PERFIL };
    }
    if (metodo === "PUT" && caminho === "/v1/empresa/config-comercial") empresa = { ...empresa, configComercial: req.postDataJSON() };
    return r.fulfill({ json: empresa });
  });
  return pedidos;
}

const abrirPainel = async (page: Page) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Empresa", exact: true }).click();
  const painel = page.getByRole("region", { name: "Empresa", exact: true });
  await expect(painel.getByLabel("Nome da empresa (obrigatório)")).toHaveValue("Marcenaria Silva");
  return painel;
};

test("dono edita e salva o perfil, o padrão comercial e a logo", async ({ page }) => {
  const pedidos = await simular(page, ["dono"]);
  const painel = await abrirPainel(page);

  await painel.getByLabel("Nome da empresa (obrigatório)").fill("Silva Móveis Planejados");
  await painel.getByLabel("CPF ou CNPJ").fill("11222333000181");
  await expect(painel.getByLabel("CPF ou CNPJ")).toHaveValue("11.222.333/0001-81");
  await painel.getByLabel("Telefone").fill("(11) 99999-0000");
  await painel.getByLabel("E-mail comercial").fill("contato@silva.com.br");

  // Contraste ao vivo: o amarelo do lápis não serve para texto branco; o azul sim.
  const cor = painel.getByLabel("Cor principal", { exact: true });
  await cor.fill("#f2b705");
  await expect(painel.locator("#emp-cor-msg")).toContainText("Contraste insuficiente");
  await expect(cor).toHaveAttribute("aria-invalid", "true");
  await cor.fill("#1f4e79");
  await expect(painel.locator("#emp-cor-msg")).toContainText("Contraste com texto branco");

  await painel.getByRole("button", { name: "Salvar identidade" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Perfil da empresa salvo." })).toBeVisible();
  expect(pedidos.find((p) => p.metodo === "PUT" && p.caminho === "/v1/empresa")?.corpo).toEqual({
    nome: "Silva Móveis Planejados", razaoSocial: null, documento: "11222333000181", telefone: "(11) 99999-0000", email: "contato@silva.com.br", endereco: null, cor: "#1f4e79",
  });

  // Padrão comercial
  await expect(painel.getByText("Vale para projetos novos; projetos existentes não mudam.")).toBeVisible();
  await painel.getByLabel("Margem de lucro").fill("42");
  await painel.getByLabel("Parcelas").fill("6");
  await painel.getByLabel("Cobrança da chapa").selectOption("area");
  await painel.getByRole("button", { name: "Salvar padrão" }).click();
  await expect.poll(() => pedidos.find((p) => p.caminho === "/v1/empresa/config-comercial")?.corpo).toEqual({ ...CONFIG, margem: 42, parcelas: 6, chargeMode: "area" });

  // Logo: envia, vê a prévia e remove
  await painel.getByTestId("empresa-logo-arquivo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
  const previa = painel.getByRole("img", { name: "Logo atual da empresa" });
  await expect(previa).toBeVisible();
  await expect(previa).toHaveAttribute("src", `/v1/empresa/logo?v=${HASH}`);
  expect(await previa.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  const envio = pedidos.find((p) => p.metodo === "PUT" && p.caminho === "/v1/empresa/logo");
  expect(envio?.tipo).toBe("image/png");
  await expect(painel.getByRole("button", { name: "Trocar logo" })).toBeVisible();

  await semAxeGrave(page, "#empresa");

  page.once("dialog", (d) => void d.accept());
  await painel.getByRole("button", { name: "Remover logo" }).click();
  await expect(previa).toHaveCount(0);
  expect(pedidos.some((p) => p.metodo === "DELETE" && p.caminho === "/v1/empresa/logo")).toBe(true);
});

test("SVG é recusado no cliente, sem enviar; erro do servidor aparece no campo", async ({ page }) => {
  const pedidos = await simular(page, ["dono"]);
  const painel = await abrirPainel(page);
  await painel.getByTestId("empresa-logo-arquivo").setInputFiles({ name: "marca.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") });
  await expect(painel.getByRole("alert")).toContainText("SVG não é aceito");
  expect(pedidos).toHaveLength(0);

  await painel.getByLabel("CPF ou CNPJ").fill("11222333000199");   // dígito verificador errado: o servidor simulado também recusa
  await painel.getByRole("button", { name: "Salvar identidade" }).click();
  const doc = painel.getByLabel("CPF ou CNPJ");
  await expect(doc).toHaveAttribute("aria-invalid", "true");
  await expect(doc).toBeFocused();
  await expect(painel.locator("#emp-documento-erro")).toContainText("inválido");
  await semAxeGrave(page, "#empresa");
});

test("projetista vê os dados da empresa sem poder editar", async ({ page }) => {
  await simular(page, ["projetista"], { logo: { tipo: "image/png", bytes: PNG.length, largura: 1, altura: 1, hash: HASH } });
  const painel = await abrirPainel(page);
  await expect(painel.getByText(/Só o dono altera/)).toBeVisible();
  await expect(painel.getByLabel("Nome da empresa (obrigatório)")).not.toBeEditable();
  await expect(painel.getByLabel("Margem de lucro")).not.toBeEditable();
  await expect(painel.getByRole("img", { name: "Logo atual da empresa" })).toBeVisible();
  for (const nome of ["Salvar identidade", "Salvar padrão", "Trocar logo", "Remover logo"]) await expect(painel.getByRole("button", { name: nome })).toHaveCount(0);
  await semAxeGrave(page, "#empresa");
});

test("modo demonstração: sem botão Empresa", async ({ page }) => {
  await page.route("**/auth/sessao", (r) => r.fulfill({ json: { autenticado: false } }));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Projetos" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Empresa", exact: true })).toHaveCount(0);
});

test("projeto novo nasce com o padrão da empresa e o orçamento copia o padrão para o projeto atual", async ({ page }) => {
  await simular(page, ["dono"], { configComercial: { ...CONFIG, margem: 50, prazo: 45 } });
  // O padrão chega depois do login; a criação de projeto só o usa depois de carregado.
  const carga = page.waitForResponse((r) => new URL(r.url()).pathname === "/v1/empresa");
  await page.goto("/");
  await carga;
  await expect(page.getByRole("button", { name: "Empresa", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Novo", exact: true }).click();
  await page.getByRole("dialog", { name: "Novo projeto" }).getByRole("button", { name: "Criar projeto" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Projeto criado com o padrão da empresa" })).toBeVisible();
  const documentos = page.getByRole("region", { name: "Documentos do projeto" });
  await expect(documentos.getByLabel("Margem de lucro")).toHaveValue("50");
  await expect(documentos.getByLabel("Prazo de entrega")).toHaveValue("45");

  // Em um projeto com outra margem, "Usar o padrão da empresa" copia (com confirmação) e entra no desfazer.
  await documentos.getByLabel("Margem de lucro").fill("20");
  await documentos.getByLabel("Margem de lucro").blur();
  await expect(documentos.getByLabel("Margem de lucro")).toHaveValue("20");
  page.once("dialog", (d) => void d.accept());
  await documentos.getByRole("button", { name: "Usar o padrão da empresa" }).click();
  await expect(documentos.getByLabel("Margem de lucro")).toHaveValue("50");
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(documentos.getByLabel("Margem de lucro")).toHaveValue("20");
});

// ---------- página pública ----------

const visao = (empresa: Record<string, unknown> | null) => ({
  empresa, projeto: "Cozinha Silva", cliente: "Maria Silva", versao: 3, status: "enviado",
  emitidoEmMs: Date.now() - 86_400_000, validoAteMs: Date.now() + 14 * 86_400_000,
  modulos: [{ id: "m1", nome: "Balcão pia", tipo: "balcao", w: 800, h: 720, d: 560, valor: 185_050 }],
  total: 1_234_567, vista: 1_172_839, parcela: 123_457, parcelas: 10, descontoVista: 5, prazoDias: 30, garantiaMeses: 12,
  cena: {
    ambiente: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" },
    modulos: [{ id: "m1", type: "balcao", nome: "Balcão pia", x: 0, y: 0, z: 0, rot: 0, w: 800, h: 720, d: 560, t: 18, doors: 2, drawers: 0, shelves: 1, div: 0,
      drawerPos: "topo", feet: true, panel: false, top: true, mat: "MDF-BR", matF: "MDF-BR", matB: "MDF-BR", hinge: "DOB-1", slide: "COR-1", handle: "PUX-1", ov: {} }],
    materiais: { "MDF-BR": { cor: "#f2f2f0", tex: "liso" } },
  },
});
const EMPRESA_PUBLICA = { nome: "Marcenaria Silva", telefone: "(11) 99999-0000", email: "contato@silva.com.br", documento: "11222333000181", cor: "#1f4e79", logo: true };

async function simularPublica(page: Page, empresa: Record<string, unknown> | null) {
  let pediuLogo = 0;
  await page.route(`**/v1/publico/propostas/${TOKEN}/logo`, (r: Route) => { pediuLogo++; return r.fulfill({ status: 200, contentType: "image/png", body: PNG }); });
  await page.route(`**/v1/publico/propostas/${TOKEN}`, (r: Route) => r.fulfill({ json: visao(empresa) }));
  return () => pediuLogo;
}

test("página pública mostra logo, nome, contatos e a cor da empresa", async ({ page }) => {
  const logos = await simularPublica(page, EMPRESA_PUBLICA);
  await page.goto(`/p/o/${TOKEN}`);
  await expect(page.getByRole("heading", { level: 1, name: "Cozinha Silva" })).toBeVisible();
  const logo = page.locator("img.pp-logo");
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("src", `/v1/publico/propostas/${TOKEN}/logo`);
  expect(await logo.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  expect(logos()).toBeGreaterThan(0);
  await expect(page.locator(".pp-top")).toContainText("Marcenaria Silva");
  const contato = page.getByRole("contentinfo", { name: "Contato da empresa" });
  await expect(contato).toContainText("11.222.333/0001-81");
  await expect(contato).toContainText("(11) 99999-0000");
  await expect(contato).toContainText("contato@silva.com.br");
  // A cor entra como custom property do elemento raiz e aparece nos elementos de destaque.
  expect((await page.locator(".pp").evaluate((e) => getComputedStyle(e).getPropertyValue("--pp-destaque"))).trim()).toBe("#1f4e79");
  await expect(page.getByRole("button", { name: "Aprovar proposta" })).toHaveCSS("background-color", "rgb(31, 78, 121)");
  await semAxeGrave(page);
});

test("página pública: cor inválida ou sem empresa mantém a aparência atual", async ({ page }) => {
  await simularPublica(page, { ...EMPRESA_PUBLICA, cor: "azul; background:red", logo: false });
  await page.goto(`/p/o/${TOKEN}`);
  await expect(page.getByRole("heading", { level: 1, name: "Cozinha Silva" })).toBeVisible();
  await expect(page.locator(".pp")).not.toHaveAttribute("style", /.+/);
  await expect(page.locator("img.pp-logo")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Aprovar proposta" })).toHaveCSS("background-color", "rgb(46, 125, 79)");   // --ok

  await page.unroute(`**/v1/publico/propostas/${TOKEN}`);
  await page.route(`**/v1/publico/propostas/${TOKEN}`, (r: Route) => r.fulfill({ json: visao(null) }));
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Cozinha Silva" })).toBeVisible();
  await expect(page.locator(".pp-empresa")).toHaveCount(0);
  await expect(page.getByRole("contentinfo")).toHaveCount(0);
  await semAxeGrave(page);
});
