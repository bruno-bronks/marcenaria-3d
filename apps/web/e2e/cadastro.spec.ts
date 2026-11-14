// F3.4c (ADR-0020 itens 9–10, SPEC-007 R18–R21): cadastro público, Termos e Privacidade em navegador real.
// A API e o Turnstile são simulados (page.route): o widget real da Cloudflare não é chamado. A página é servida
// sob a MESMA CSP que o nginx aplica a /cadastro (lida de nginx.conf), o que pega script/estilo inline e origem não prevista.
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page, type Route } from "@playwright/test";

const VERSAO = "2026-11-14";
const MENSAGEM = "Se o e-mail puder ser usado, você vai receber um convite para definir a senha.";

/** CSP que o nginx envia em `location = /cadastro` (fonte única: o próprio arquivo). */
function cspDoCadastro(): string {
  const conf = readFileSync(fileURLToPath(new URL("../nginx.conf", import.meta.url)), "utf8");
  const i = conf.search(/location\s+=\s+\/cadastro\s*\{/);
  const bloco = conf.slice(i, conf.indexOf("}", i));
  const csp = /add_header Content-Security-Policy "([^"]*)"/.exec(bloco)?.[1];
  if (!csp) throw new Error("CSP de /cadastro não encontrada em nginx.conf");
  return csp;
}

/** Script que ocupa o lugar de https://challenges.cloudflare.com/turnstile/v0/api.js: entrega um token pelo callback. */
const TURNSTILE_FALSO = `
  window.__ts = { n: 0, chamadas: [], opcoes: null };
  window.turnstile = {
    render(el, opcoes) {
      window.__ts.opcoes = opcoes; window.__ts.chamadas.push("render");
      el.setAttribute("data-turnstile-falso", "1");
      setTimeout(() => opcoes.callback("token-falso-" + (++window.__ts.n)), 0);
      return "widget-1";
    },
    reset() { window.__ts.chamadas.push("reset"); setTimeout(() => window.__ts.opcoes.callback("token-falso-" + (++window.__ts.n)), 0); },
    remove() { window.__ts.chamadas.push("remove"); },
  };`;

interface Pedido { corpo: Record<string, unknown>; headers: Record<string, string> }

async function abrir(page: Page, responder: (n: number) => Parameters<Route["fulfill"]>[0] = () => ({ status: 202, json: { mensagem: MENSAGEM } })) {
  const pedidos: Pedido[] = [];
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.route((u) => u.pathname === "/cadastro", async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, headers: { ...r.headers(), "content-security-policy": cspDoCadastro() } });
  });
  await page.route("https://challenges.cloudflare.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: TURNSTILE_FALSO }));
  await page.route("**/v1/cadastro", async (route) => {
    const req = route.request();
    pedidos.push({ corpo: req.postDataJSON() as Record<string, unknown>, headers: req.headers() });
    await route.fulfill(responder(pedidos.length));
  });
  const resposta = await page.goto("/cadastro");
  expect(resposta?.headers()["content-security-policy"]).toContain("script-src 'self' https://challenges.cloudflare.com");
  await expect(page.locator("[data-turnstile-falso]")).toHaveCount(1);
  return pedidos;
}

async function preencher(page: Page, over: { empresa?: string; nome?: string; email?: string; aceitar?: boolean } = {}) {
  await page.getByLabel("Nome da marcenaria").fill(over.empresa ?? "Marcenaria Silva");
  await page.getByLabel("Seu nome").fill(over.nome ?? "João Silva");
  await page.getByLabel("E-mail").fill(over.email ?? "joao@silva.com.br");
  if (over.aceitar !== false) await page.getByLabel(/Li e aceito os/).check();
}

const graves = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);

const violacoesCsp = (page: Page) => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

test("campos obrigatórios: envio vazio mostra os erros, foca o primeiro e não chama a API", async ({ page }) => {
  const pedidos = await abrir(page);
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.locator("#cd-empresa-erro")).toContainText("Informe o nome da marcenaria");
  await expect(page.locator("#cd-nome-erro")).toContainText("Informe o seu nome");
  await expect(page.locator("#cd-email-erro")).toHaveText("Informe o seu e-mail.");
  await expect(page.locator("#cd-aceite-erro")).toContainText("aceite os Termos de Uso");
  await expect(page.getByLabel("Nome da marcenaria")).toBeFocused();
  await expect(page.getByLabel("Nome da marcenaria")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Nome da marcenaria")).toHaveAttribute("aria-describedby", "cd-empresa-erro");
  expect(await graves(page)).toEqual([]);
  expect(pedidos).toEqual([]);

  await page.getByLabel("Nome da marcenaria").fill("Marcenaria Silva");
  await expect(page.locator("#cd-empresa-erro")).toHaveCount(0);
  expect(await violacoesCsp(page)).toEqual([]);
});

test("e-mail inválido: erro no campo e foco nele", async ({ page }) => {
  const pedidos = await abrir(page);
  await preencher(page, { email: "joao@silva" });
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.locator("#cd-email-erro")).toContainText("e-mail válido");
  await expect(page.getByLabel("E-mail")).toBeFocused();
  expect(pedidos).toEqual([]);
});

test("aceite obrigatório: sem marcar a caixa não envia e o foco vai para ela", async ({ page }) => {
  const pedidos = await abrir(page);
  await preencher(page, { aceitar: false });
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.locator("#cd-aceite-erro")).toContainText("aceite os Termos de Uso e a Política de Privacidade");
  await expect(page.getByLabel(/Li e aceito os/)).toBeFocused();
  expect(pedidos).toEqual([]);
});

test("202: envia o corpo do contrato (campo-isca vazio), mostra a mensagem do servidor e o aviso de spam", async ({ page }) => {
  const pedidos = await abrir(page);
  await expect(page.getByText("Você vai receber um e-mail para confirmar o endereço e criar sua senha.")).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await preencher(page);
  expect(await graves(page)).toEqual([]);

  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.getByRole("heading", { name: "Confira o seu e-mail" })).toBeFocused();
  await expect(page.getByText(MENSAGEM, { exact: true })).toBeVisible();
  await expect(page.getByText("Verifique também a caixa de spam.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Criar conta" })).toHaveCount(0);

  expect(pedidos).toHaveLength(1);
  expect(pedidos[0]!.corpo).toEqual({
    empresa: "Marcenaria Silva", nome: "João Silva", email: "joao@silva.com.br",
    aceite: { termos: true, privacidade: true, versao: VERSAO }, turnstile: "token-falso-1", site: "",
  });
  expect(pedidos[0]!.headers["content-type"]).toContain("application/json");
  expect(await graves(page)).toEqual([]);
  expect(await violacoesCsp(page)).toEqual([]);
});

test("429: mostra o tempo de espera pelo Retry-After e permite tentar de novo com outro token", async ({ page }) => {
  const pedidos = await abrir(page, (n) => n === 1
    ? { status: 429, headers: { "retry-after": "180" }, contentType: "application/problem+json", json: { type: "about:blank", title: "Muitas requisições", status: 429, codigo: "LIMITE_EXCEDIDO" } }
    : { status: 202, json: { mensagem: MENSAGEM } });
  await preencher(page);
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.getByRole("alert")).toHaveText("Muitas tentativas; tente de novo em 3 minutos.");
  await expect(page.getByLabel("E-mail")).toHaveValue("joao@silva.com.br");   // nada digitado se perde
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ts: { chamadas: string[] } }).__ts.chamadas)).toContain("reset");

  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.getByRole("heading", { name: "Confira o seu e-mail" })).toBeVisible();
  expect(pedidos.map((p) => p.corpo.turnstile)).toEqual(["token-falso-1", "token-falso-2"]);   // o token usado não é reaproveitado
});

test("400 de verificação, 403 e 503: cada um mostra a sua mensagem", async ({ page }) => {
  const respostas = [
    { status: 400, contentType: "application/problem+json", json: { type: "about:blank", title: "x", status: 400, codigo: "CADASTRO_VERIFICACAO_FALHOU" } },
    { status: 403, contentType: "application/problem+json", json: { type: "about:blank", title: "x", status: 403, codigo: "ORIGEM_RECUSADA" } },
    { status: 503, contentType: "application/problem+json", json: { type: "about:blank", title: "x", status: 503, codigo: "INDISPONIVEL" } },
  ];
  await abrir(page, (n) => respostas[n - 1]!);
  await preencher(page);
  const esperado = [/Tente de novo/, /endereço oficial/, /indisponível no momento/];
  for (const texto of esperado) {
    await page.getByRole("button", { name: "Criar conta" }).click();
    await expect(page.getByRole("alert")).toContainText(texto);
    await expect(page.getByRole("button", { name: "Criar conta" })).toBeEnabled();
  }
});

test("422: o problema do campo aparece ligado a ele", async ({ page }) => {
  await abrir(page, () => ({ status: 422, contentType: "application/problem+json", json: { type: "about:blank", title: "Dados inválidos", status: 422, codigo: "VALIDACAO", erros: [{ campo: "email", mensagem: "Este endereço de e-mail não é aceito." }] } }));
  await preencher(page);
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.locator("#cd-email-erro")).toHaveText("Este endereço de e-mail não é aceito.");
  await expect(page.getByLabel("E-mail")).toBeFocused();
  await expect(page.getByLabel("E-mail")).toHaveAttribute("aria-describedby", "cd-email-dica cd-email-erro");
});

test("campo-isca: fora da tela e do teclado; se um robô o preencher, o texto segue no corpo", async ({ page }) => {
  const pedidos = await abrir(page, () => ({ status: 400, contentType: "application/problem+json", json: { type: "about:blank", title: "x", status: 400, codigo: "CADASTRO_VERIFICACAO_FALHOU" } }));
  const isca = page.locator("#cd-site");
  await expect(isca).toHaveAttribute("tabindex", "-1");
  expect(await isca.evaluate((el) => !!el.closest('[aria-hidden="true"]'))).toBe(true);
  expect((await isca.boundingBox())!.x).toBeLessThan(-5000);
  // a navegação por teclado nunca para nele
  await page.getByLabel("Nome da marcenaria").focus();
  const visitados: string[] = [];
  for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); visitados.push(await page.evaluate(() => document.activeElement?.id ?? "")); }
  expect(visitados).not.toContain("cd-site");
  expect(visitados).toContain("cd-email");

  await preencher(page);
  await isca.fill("http://spam.exemplo");
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(pedidos[0]!.corpo.site).toBe("http://spam.exemplo");
});

test("celular e tema escuro: sem rolagem horizontal e sem violações sérias de acessibilidade", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  await abrir(page);
  await page.getByRole("button", { name: "Criar conta" }).click();   // com os erros visíveis
  await expect(page.locator("#cd-empresa-erro")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await graves(page)).toEqual([]);
  await expect(page.getByRole("button", { name: "Criar conta" })).toBeVisible();
});

test("os links dos Termos e da Política abrem as páginas; \"Entrar\" segue o login do app", async ({ page, context }) => {
  await abrir(page);
  const [termos] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: /^Termos de Uso/ }).first().click()]);
  await termos.waitForLoadState();
  await expect(termos).toHaveURL(/\/termos$/);
  await expect(termos.getByRole("heading", { level: 1, name: "Termos de Uso do Esquadro" })).toBeVisible();
  await termos.close();

  await page.route("**/auth/login**", (r) => r.fulfill({ contentType: "text/html", body: "<title>login</title><p>Entrar</p>" }));
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/auth\/login\?retorno=%2F$/);
});

test("o editor (demonstração) oferece \"Criar conta da marcenaria\" e leva a /cadastro", async ({ page }) => {
  await page.route("**/auth/sessao", (r) => r.fulfill({ json: { autenticado: false } }));
  await page.route("https://challenges.cloudflare.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: TURNSTILE_FALSO }));
  await page.goto("/");
  const link = page.getByRole("region", { name: "Modo demonstração" }).getByRole("link", { name: "Criar conta da marcenaria" });
  await expect(link).toHaveAttribute("href", "/cadastro");
  await link.click();
  await expect(page).toHaveURL(/\/cadastro$/);
  await expect(page.getByRole("heading", { level: 1, name: "Criar conta da marcenaria" })).toBeVisible();
});

test("/termos e /privacidade renderizam, sem o rascunho, com vigência, tabelas e links entre si", async ({ page }) => {
  await page.goto("/termos");
  await expect(page.getByRole("heading", { level: 1, name: "Termos de Uso do Esquadro" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "1. O serviço" })).toBeVisible();
  await expect(page.getByText("Versão de 14 de novembro de 2026")).toBeVisible();
  await expect(page.getByText(/em vigor desde/)).toContainText("14 de novembro de 2026");
  await expect(page.getByText("RASCUNHO TÉCNICO")).toHaveCount(0);
  await expect(page).toHaveTitle("Termos de Uso do Esquadro");
  expect(await graves(page)).toEqual([]);

  await page.locator("main").getByRole("link", { name: "Política de Privacidade" }).click();
  await expect(page).toHaveURL(/\/privacidade$/);
  await expect(page.getByRole("heading", { level: 1, name: "Política de Privacidade do Esquadro" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Base legal (LGPD, art. 7º)" })).toBeVisible();
  await expect(page.getByRole("link", { name: "privacidade@marcenaria.bronks.ia.br" }).first()).toHaveAttribute("href", "mailto:privacidade@marcenaria.bronks.ia.br");
  expect(await graves(page)).toEqual([]);

  await page.getByRole("navigation", { name: "Documentos legais" }).getByRole("link", { name: "Termos de Uso" }).click();
  await expect(page).toHaveURL(/\/termos$/);
});

test("/privacidade no celular e em tema escuro: tabelas rolam dentro da própria região, sem rolagem horizontal da página", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/privacidade");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await graves(page)).toEqual([]);
});
