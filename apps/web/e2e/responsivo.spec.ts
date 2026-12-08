// SPEC-009 (F9.1): menus e editor nas três faixas, com sessão e API simuladas. T-SPEC-009-01 a 05.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { acharNoMenu, editorPronto, escolherNoMenu, itensDoMenu } from "./menus";

const TELAS = { compacta: { width: 360, height: 740 }, media: { width: 900, height: 800 }, ampla: { width: 1440, height: 900 } } as const;

async function abrir(page: Page, o: { tela?: { width: number; height: number }; papel?: string | null; exclusao?: boolean } = {}) {
  const papel = o.papel === undefined ? "dono" : o.papel;
  await page.setViewportSize(o.tela ?? TELAS.compacta);
  await page.route("**/v1/**", (r) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/auth/sessao", (r) => r.fulfill({ json: papel ? { autenticado: true, usuario: { id: "u", nome: "Ana Souza" }, organizacao: "org", papeis: [papel] } : { autenticado: false } }));
  if (o.exclusao) await page.route("**/v1/assinatura", (r) => r.fulfill({ json: {
    plano: null, situacao: "expirada", planoPago: null, fimTeste: new Date().toISOString(), fimPago: null, fimCarencia: null,
    limites: { usuarios: 0, projetosNoMes: 0, consultasIa: 0 }, uso: { projetosNoMes: 0, consultasIa: 0, renovaEm: new Date(Date.now() + 8e8).toISOString() },
    aviso: null, exclusaoEm: new Date(Date.now() + 8e7).toISOString(), cobrancaHabilitada: false,
  } }));
  await page.goto("/");
  await editorPronto(page);
  if (papel === null) await expect(page.getByRole("region", { name: "Modo demonstração" })).toBeVisible();
}
const areas = (page: Page) => page.getByRole("navigation", { name: "Áreas do editor" });
const area = (page: Page, nome: string) => areas(page).getByRole("button", { name: nome, exact: true });
const montagem = (page: Page) => page.getByRole("complementary", { name: "Montagem do projeto" });
const props = (page: Page) => page.getByRole("complementary", { name: "Propriedades" });
const modulo = (page: Page, nome: string | RegExp) => page.getByRole("list", { name: "Módulos do projeto" }).getByRole("button", { name: nome });
const sobraLateral = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("T-SPEC-009-01: cabe na tela", () => {
  for (const width of [320, 360, 768, 1024, 1280, 1440]) {
    test(`${width} px: sem rolagem lateral, barra de uma linha com até 64 px`, async ({ page }) => {
      for (const papel of ["dono", null]) {
        await abrir(page, { tela: { width, height: 720 }, papel });
        expect(await sobraLateral(page)).toBeLessThanOrEqual(0);
        const barra = await page.getByRole("banner").evaluate((h) => ({
          altura: h.getBoundingClientRect().height, largura: h.scrollWidth - h.clientWidth,
          fora: [...h.querySelectorAll("button, input, a")].filter((e) => { const c = e.getBoundingClientRect(); return c.width > 0 && (c.right > innerWidth + 0.5 || c.bottom > h.getBoundingClientRect().bottom + 0.5); }).length,
        }));
        expect(barra.altura).toBeLessThanOrEqual(64);
        expect(barra.largura).toBeLessThanOrEqual(0);
        expect(barra.fora).toBe(0);
        const palco = (await page.getByRole("region", { name: "Visualização 3D" }).boundingBox())!;
        expect(palco.height).toBeGreaterThan(300);
        // R11: as ferramentas à vista ficam dentro do palco; na compacta, em uma linha só
        const ferr = await page.locator(".stage .tools").evaluate((t) => { const c = t.getBoundingClientRect(); return { h: c.height, sobra: t.scrollWidth - t.clientWidth }; });
        expect(ferr.sobra).toBeLessThanOrEqual(0);
        if (width < 768) expect(ferr.h).toBeLessThanOrEqual(48);
      }
      if (width < 768) for (const nome of ["Montar", "Propriedades", "Documentos"]) {
        await area(page, nome).click();
        expect(await sobraLateral(page), nome).toBeLessThanOrEqual(0);
      }
    });
  }

  test("compacta: alvos de 44 px e campos de 16 px nas áreas do editor (R16)", async ({ page }) => {
    await abrir(page);
    await area(page, "Montar").click();
    await modulo(page, /Balcão pia/).click();
    for (const nome of ["Montar", "Propriedades", "3D"]) {
      if ((await area(page, nome).getAttribute("aria-current")) !== "true") await area(page, nome).click();
      const ruins = await page.evaluate(() => {
        const visiveis = [...document.querySelectorAll<HTMLElement>("button, select, input, a[href], summary")].filter((e) => e.checkVisibility({ visibilityProperty: true }));
        // caixas de seleção valem pelo rótulo, que ocupa a linha (conferido pelo .field)
        return visiveis.filter((e) => {
          const c = e.getBoundingClientRect();
          if (e.matches("input[type=checkbox]")) return (e.closest(".field")?.getBoundingClientRect().height ?? 0) < 44;
          const campo = e.matches("input:not([type=range]), select") && parseFloat(getComputedStyle(e).fontSize) < 16;
          return campo || c.height < 43.5 || (!e.matches("select, input") && c.width < 43.5);
        }).map((e) => e.getAttribute("aria-label") || e.textContent?.trim() || e.id);
      });
      expect(ruins, nome).toEqual([]);
    }
  });

  test("a faixa da exclusão da conta nunca fica coberta (menus, gaveta, folha e documentos)", async ({ page }) => {
    const descoberta = () => page.locator(".faixa-plano.exclusao").evaluate((f) => {
      const c = f.getBoundingClientRect();
      return c.top >= 0 && c.bottom <= innerHeight && [0.05, 0.5, 0.95].every((k) => {
        // com a gaveta modal aberta, o fundo inerte não responde ao ponto: basta que a gaveta não esteja desenhada ali
        const alvo = document.elementFromPoint(c.left + c.width * k, c.top + c.height / 2);
        const gaveta = document.querySelector("dialog[open]")?.getBoundingClientRect();
        return (!!alvo && f.contains(alvo)) || (!!gaveta && gaveta.top >= c.bottom - 1);
      });
    });
    for (const tela of Object.values(TELAS)) {
      await abrir(page, { tela, exclusao: true });
      await expect(page.locator(".faixa-plano.exclusao")).toBeVisible();
      expect(await descoberta()).toBe(true);
      await expect(await acharNoMenu(page, "Plano")).toBeVisible();
      expect(await descoberta(), "menu aberto").toBe(true);
      await page.keyboard.press("Escape");
      if (tela.width < 768) for (const nome of ["Montar", "Propriedades", "Documentos"]) {
        await area(page, nome).click();
        expect(await descoberta(), nome).toBe(true);
      }
    }
    // e o botão dela abre o painel Plano também no celular
    await page.setViewportSize(TELAS.compacta);
    await page.locator(".faixa-plano.exclusao").getByRole("button", { name: "Assinar" }).click();
    await expect(page.getByRole("region", { name: "Plano" })).toBeInViewport();
  });
});

test.describe("T-SPEC-009-02: menus", () => {
  const PROJETO = ["Novo projeto", "Projetos", "Exportar projeto", "Importar projeto"];
  const CONTA = ["Ajuda (abre em nova aba)", "Usar tema escuro"];
  const EMPRESA: Record<string, string[]> = {
    dono: ["Produção", "Dados da empresa", "Equipe", "Plano"], projetista: ["Produção", "Dados da empresa", "Plano"],
    producao: ["Produção", "Dados da empresa", "Plano"], leitura: ["Dados da empresa", "Plano"],
  };
  for (const [faixa, tela] of Object.entries(TELAS)) {
    test(`${faixa}: cada papel vê as suas ações, e só elas`, async ({ page }) => {
      for (const [papel, empresa] of Object.entries(EMPRESA)) {
        await abrir(page, { tela, papel });
        await expect.poll(() => itensDoMenu(page), papel).toEqual([...PROJETO, ...empresa, ...CONTA, "Sair"]);
      }
      await abrir(page, { tela, papel: null });
      expect(await itensDoMenu(page)).toEqual([...PROJETO, ...(faixa === "ampla" ? [] : ["Criar conta"]), ...CONTA]);
      // R7: entrar sem abrir menu
      await expect(page.getByRole("banner").getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
      if (faixa === "ampla") await expect(page.getByRole("banner").getByRole("link", { name: "Criar conta" })).toHaveAttribute("href", "/cadastro");
    });

    test(`${faixa}: Produção, Empresa, Equipe e Plano abrem à vista, com foco, e fecham`, async ({ page }) => {
      await abrir(page, { tela });
      for (const [item, regiao] of [["Produção", "Ordens de produção"], ["Dados da empresa", "Dados da empresa"], ["Equipe", "Equipe"], ["Plano", "Plano"]] as const) {
        await escolherNoMenu(page, item);
        const painel = page.getByRole("region", { name: regiao, exact: true });
        await expect(painel.getByRole("heading", { name: regiao, exact: true })).toBeInViewport();
        await expect(painel).toBeFocused();
        await expect(page.locator(".painel-lateral")).toHaveCount(1);   // um por vez (R13)
        // Na compacta o painel toma a tela, inclusive a barra: fecha-se um para abrir o outro. Nas demais, troca-se pelo menu.
        if (faixa !== "compacta" && regiao !== "Plano") continue;
        await painel.getByRole("button", { name: "Fechar painel" }).click();
        await expect(painel).toHaveCount(0);
        await expect(page.getByRole("banner").getByRole("button", { name: faixa === "ampla" ? "Empresa" : "Menu", exact: true })).toBeFocused();
      }
      if (faixa === "compacta") {
        await expect(area(page, "3D")).toHaveAttribute("aria-current", "true");
        await expect(page.getByRole("region", { name: "Visualização 3D" })).toBeVisible();
      }
    });

    test(`${faixa}: exportar sem login pede para entrar; importar funciona pelo teclado`, async ({ page }) => {
      await abrir(page, { tela, papel: null });
      await (await acharNoMenu(page, "Exportar projeto")).press("Enter");
      const dlg = page.getByRole("dialog", { name: "Entre para exportar" });
      await expect(dlg).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
      await expect(page.getByRole("banner").getByRole("button", { name: faixa === "ampla" ? "Projeto" : "Menu", exact: true })).toBeFocused();
      const item = await acharNoMenu(page, "Importar projeto");
      const [seletor] = await Promise.all([page.waitForEvent("filechooser"), item.press("Enter")]);
      await seletor.setFiles({ name: "ruim.json", mimeType: "application/json", buffer: Buffer.from("{}") });
      await expect(page.locator(".toast")).not.toBeEmpty();
    });
  }

  test("ampla: teclado, Esc, toque fora e Delete não mexem na seleção", async ({ page }) => {
    await abrir(page, { tela: TELAS.ampla });
    await modulo(page, /Balcão pia/).click();
    const gatilho = page.getByRole("banner").getByRole("button", { name: "Projeto", exact: true });
    const item = page.getByRole("banner").getByRole("button", { name: "Novo projeto" });
    await gatilho.focus();
    await page.keyboard.press("Enter");
    await expect(gatilho).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Tab");
    await expect(item).toBeFocused();
    await page.keyboard.press("Delete");
    await page.keyboard.press("Escape");
    await expect(item).toHaveCount(0);
    await expect(gatilho).toBeFocused();
    await page.keyboard.press("Delete");
    await expect(props(page).getByLabel("Nome do módulo")).toHaveValue("Balcão pia");   // nem apagou nem soltou
    await expect(page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem")).toHaveCount(8);
    await page.keyboard.press("ArrowDown");
    await expect(item).toBeFocused();
    await page.getByRole("heading", { name: "Propriedades" }).click();   // toque fora
    await expect(item).toHaveCount(0);
    // um menu por vez: abrir outro fecha o primeiro
    await gatilho.click();
    await page.getByRole("banner").getByRole("button", { name: "Empresa", exact: true }).click();
    await expect(item).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");   // sem menu aberto, o Esc volta a limpar a seleção
    await expect(page.getByText("Nenhum módulo selecionado")).toBeVisible();
  });

  test("compacta: a gaveta fecha com Esc e com toque fora, devolve o foco e não mexe no projeto", async ({ page }) => {
    await abrir(page);
    await area(page, "Montar").click();
    await modulo(page, /Balcão pia/).click();
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    const gaveta = page.getByRole("dialog", { name: "Menu" });
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Delete");
    await page.keyboard.press("Escape");
    await expect(gaveta).toBeHidden();
    await expect(menu).toBeFocused();
    await expect(montagem(page)).toBeVisible();      // o Esc da gaveta não fecha também a folha
    await menu.click();
    await page.mouse.click(8, 400);
    await expect(gaveta).toBeHidden();
    await expect(page.getByRole("button", { name: "Editar Balcão pia" })).toBeVisible();   // ainda selecionado
    await page.keyboard.press("Escape");             // agora a folha
    await expect(montagem(page)).toBeHidden();
    await expect(area(page, "Montar")).toBeFocused();
    await expect(page.getByRole("button", { name: "Editar Balcão pia" })).toBeVisible();
    await page.keyboard.press("Escape");             // e só então a seleção
    await expect(page.getByRole("button", { name: "Editar Balcão pia" })).toHaveCount(0);
  });

  test("trocar o tema e a Ajuda pela gaveta", async ({ page }) => {
    await abrir(page);
    await escolherNoMenu(page, "Usar tema escuro");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Menu" }).getByRole("link", { name: /^Ajuda/ })).toHaveAttribute("href", "/ajuda");
  });
});

test.describe("T-SPEC-009-03: celular, só com a barra inferior", () => {
  test.use({ hasTouch: true });

  test("montar, selecionar, editar a medida e ver o orçamento", async ({ page }) => {
    await abrir(page);
    await area(page, "Montar").tap();
    await expect(page.getByRole("region", { name: "Visualização 3D" })).toBeVisible();   // o 3D continua à vista
    await montagem(page).getByRole("button", { name: /^Nicho/ }).first().tap();
    const atalho = page.getByRole("button", { name: "Editar Nicho 1" });
    await expect(atalho).toBeInViewport();
    await atalho.tap();
    await expect(montagem(page)).toBeHidden();
    const largura = props(page).getByLabel("Largura");
    await largura.fill("750");
    await largura.press("Enter");
    await props(page).getByRole("button", { name: "Fechar e voltar ao 3D" }).tap();
    await expect(props(page)).toBeHidden();
    await area(page, "Documentos").tap();
    await expect(page.getByRole("cell", { name: /^750×/ })).toBeVisible();
    await expect(page.getByTestId("total")).toContainText("R$");
    await page.getByTestId("total").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("total")).toBeInViewport();
    await expect(areas(page)).toBeInViewport();       // sempre dá para voltar
    await area(page, "3D").tap();
    await expect(page.getByRole("region", { name: "Documentos do projeto" })).toBeHidden();
  });

  test("tocar num módulo do 3D não cobre a cena: aparece o atalho Editar (R9)", async ({ page }) => {
    await abrir(page);
    const canvas = page.locator("section.stage canvas");
    const caixa = (await canvas.boundingBox())!;
    const atalho = page.getByRole("button", { name: /^Editar / });
    await expect.poll(async () => {
      for (const k of [0.45, 0.5, 0.55, 0.6]) { await page.touchscreen.tap(caixa.x + caixa.width * 0.5, caixa.y + caixa.height * k); if (await atalho.count()) return true; }
      return false;
    }, { timeout: 20_000 }).toBe(true);
    await expect(props(page)).toBeHidden();
    expect((await canvas.boundingBox())!.height).toBe(caixa.height);
    await atalho.tap();
    await expect(props(page).getByLabel("Nome do módulo")).toBeVisible();
  });

  test("projeto vazio: o botão da cena leva à montagem", async ({ page }) => {
    await abrir(page);
    await escolherNoMenu(page, "Novo projeto");
    await page.getByRole("dialog", { name: "Novo projeto" }).getByRole("button", { name: "Criar projeto" }).tap();
    await page.getByRole("region", { name: "Visualização 3D" }).getByRole("button", { name: "Adicionar módulo" }).tap();
    await expect(montagem(page)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Adicionar módulo" })).toBeInViewport();
  });

  test("Ver no meu espaço e Móvel na foto em dois toques; Esc fecha as ferramentas sem soltar a seleção (R11)", async ({ page }) => {
    await abrir(page);
    const ferramentas = page.getByRole("button", { name: "Ferramentas" });
    await ferramentas.tap();
    await expect(page.getByRole("button", { name: "Móvel na foto" })).toBeVisible();
    await page.getByRole("button", { name: "Ver no meu espaço" }).tap();
    const dlg = page.getByTestId("dialogo-ver-no-espaco");
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Fechar" }).tap();
    await expect(ferramentas).toBeFocused();
    await area(page, "Montar").tap();
    await modulo(page, /Balcão pia/).tap();
    await ferramentas.tap();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Móvel na foto" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Editar Balcão pia" })).toBeVisible();
  });
});

test("média: abas Montar e Propriedades; tocar no 3D mostra as propriedades (R10)", async ({ page }) => {
  await abrir(page, { tela: TELAS.media });
  await expect(montagem(page)).toBeVisible();
  await expect(props(page)).toBeHidden();
  await area(page, "Propriedades").click();
  await expect(props(page)).toBeVisible();
  await expect(montagem(page)).toBeHidden();
  await area(page, "Montar").click();
  await modulo(page, /Balcão pia/).click();
  await page.getByRole("button", { name: "Editar Balcão pia" }).click();
  await expect(props(page).getByLabel("Nome do módulo")).toHaveValue("Balcão pia");
  const palco = (await page.getByRole("region", { name: "Visualização 3D" }).boundingBox())!, lado = (await props(page).boundingBox())!;
  expect(palco.x + palco.width).toBeLessThanOrEqual(lado.x + 1);
  expect(palco.width).toBeGreaterThan(lado.width);
});

test("T-SPEC-009-04: mudar de faixa e abrir painéis preserva canvas, câmera, seleção e texto digitado", async ({ page }) => {
  test.setTimeout(120_000);
  await abrir(page, { tela: TELAS.ampla });
  const canvas = page.locator("section.stage canvas");
  /** Miniatura da cena em cinza: a mesma câmera e a mesma seleção dão o mesmo desenho. */
  const miniatura = () => canvas.evaluate(async (c: HTMLCanvasElement) => {
    const t = document.createElement("canvas"); t.width = 80; t.height = 60;
    const g = t.getContext("2d")!;
    await new Promise(requestAnimationFrame);
    g.drawImage(c, 0, 0, 80, 60);
    const d = g.getImageData(0, 0, 80, 60).data;
    return Array.from({ length: d.length / 4 }, (_, i) => Math.round((d[i * 4]! + d[i * 4 + 1]! + d[i * 4 + 2]!) / 3));
  });
  const diferenca = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length;
  const estavel = async () => { let atual = await miniatura(); await expect.poll(async () => { const n = await miniatura(); const d = diferenca(atual, n); atual = n; return new Set(n).size > 20 ? d : 99; }, { timeout: 30_000, intervals: [300] }).toBeLessThan(0.02); return atual; };
  /** O desenho acompanha o palco: sem esticar (tamanho interno na mesma proporção da caixa). */
  const proporcao = () => canvas.evaluate((c: HTMLCanvasElement) => { const r = c.getBoundingClientRect(), p = c.parentElement!.getBoundingClientRect(); return Math.abs(c.width / c.height - r.width / r.height) + Math.abs(r.height - p.height); });

  const inicial = await estavel();
  await canvas.evaluate((c) => { (c as HTMLCanvasElement & { marca?: string }).marca = "o mesmo"; });
  await modulo(page, /Balcão pia/).click();
  const caixa = (await canvas.boundingBox())!;
  await page.mouse.move(caixa.x + 30, caixa.y + caixa.height - 120);
  await page.mouse.down();
  await page.mouse.move(caixa.x + 230, caixa.y + caixa.height - 100, { steps: 6 });
  await page.mouse.up();
  const girada = await estavel();
  expect(diferenca(inicial, girada)).toBeGreaterThan(4);        // a câmera saiu mesmo da posição inicial
  await page.getByRole("tab", { name: "Catálogo" }).click();
  await page.getByLabel("Referência, nome ou fabricante").fill("freijo");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(proporcao).toBeLessThan(1.1);
  for (const nome of ["Montar", "Propriedades", "Documentos", "3D"]) { await area(page, nome).click(); await expect.poll(proporcao).toBeLessThan(1.1); }
  await page.setViewportSize({ width: 844, height: 390 });      // aparelho deitado
  await page.setViewportSize({ width: 700, height: 360 });
  await area(page, "Propriedades").click();
  await expect(props(page).getByLabel("Nome do módulo")).toHaveValue("Balcão pia");
  await page.setViewportSize(TELAS.media);
  await area(page, "Montar").click();
  await expect(page.getByLabel("Referência, nome ou fabricante")).toHaveValue("freijo");
  await page.setViewportSize(TELAS.ampla);

  await expect.poll(proporcao).toBeLessThan(1.1);
  expect(await canvas.evaluate((c) => (c as HTMLCanvasElement & { marca?: string }).marca)).toBe("o mesmo");
  await expect(props(page).getByLabel("Nome do módulo")).toHaveValue("Balcão pia");
  expect(diferenca(girada, await estavel())).toBeLessThan(1);
});

test.describe("T-SPEC-009-05: acessibilidade (axe)", () => {
  async function semViolacoes(page: Page, onde: string) {
    await page.waitForTimeout(300);   // fim das animações de entrada (≤ 200 ms): o axe mede a opacidade do momento
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), onde).toEqual([]);
  }
  for (const tema of ["light", "dark"] as const) for (const [faixa, tela] of Object.entries(TELAS)) {
    test(`${faixa}, tema ${tema === "light" ? "claro" : "escuro"}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.emulateMedia({ colorScheme: tema });
      await abrir(page, { tela });
      await expect(page.getByTestId("total")).toContainText("R$");
      await semViolacoes(page, "fechado");
      if (faixa === "ampla") {
        for (const nome of ["Projeto", "Empresa", "Conta de Ana Souza"]) { await page.getByRole("banner").getByRole("button", { name: nome, exact: true }).click(); await semViolacoes(page, nome); await page.keyboard.press("Escape"); }
        await modulo(page, /Balcão pia/).click();
      } else {
        await page.getByRole("button", { name: "Menu", exact: true }).click();
        await semViolacoes(page, "gaveta");
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Ferramentas" }).click();
        await semViolacoes(page, "ferramentas");
        await page.keyboard.press("Escape");
        if (faixa === "compacta") await area(page, "Montar").click();
        await modulo(page, /Balcão pia/).click();
        await semViolacoes(page, "montar");
        await page.getByRole("button", { name: "Editar Balcão pia" }).click();
      }
      await semViolacoes(page, "propriedades");
      if (faixa === "compacta") { await area(page, "Documentos").click(); await semViolacoes(page, "documentos"); }
      await abrir(page, { tela, papel: null });
      await semViolacoes(page, "demonstração");
    });
  }
});
