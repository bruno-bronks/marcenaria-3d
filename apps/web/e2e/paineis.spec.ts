// SPEC-009 (F9.2): T-SPEC-009-06 — painéis da empresa sobre o editor e documentos nas três faixas, com sessão e API simuladas.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { acharNoMenu, editorPronto, escolherNoMenu } from "./menus";

const TELAS = { compacta: { width: 360, height: 740 }, media: { width: 900, height: 800 }, ampla: { width: 1440, height: 900 } } as const;
const PAINEIS = [["Produção", "Ordens de produção"], ["Dados da empresa", "Dados da empresa"], ["Equipe", "Equipe"], ["Plano", "Plano"]] as const;
const CONFIG = {
  sheetL: 2750, sheetW: 1850, kerf: 4, trim: 10, chargeMode: "inteira", perdaFita: 10, moM2: 135, instalacao: 450, frete: 180,
  margem: 35, impostos: 6, descontoVista: 5, parcelas: 10, prazo: 30, validade: 15, garantia: 12,
};
const daqui = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString();
const PLANOS = [
  { id: "bronze", nome: "Bronze", mensal: 29700, anual: 297000, usuarios: 1, projetosNoMes: 3, creditosIa: 1 },
  { id: "prata", nome: "Prata", mensal: 39700, anual: 397000, usuarios: 2, projetosNoMes: 5, creditosIa: 3 },
  { id: "ouro", nome: "Ouro", mensal: 54900, anual: 549000, usuarios: 3, projetosNoMes: 10, creditosIa: 5 },
];

async function abrir(page: Page, o: { tela?: { width: number; height: number }; exclusao?: boolean; caminho?: string } = {}) {
  await page.setViewportSize(o.tela ?? TELAS.compacta);
  const salvos: unknown[] = [];
  let perfil: Record<string, unknown> = { nome: "Marcenaria Silva", razaoSocial: null, documento: null, telefone: "(11) 99999-0000", email: null, endereco: null, cor: "#1f4e79" };
  await page.route("**/v1/**", (r) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/auth/sessao", (r) => r.fulfill({ json: { autenticado: true, usuario: { id: "u", nome: "Ana Souza" }, organizacao: "org", papeis: ["dono"] } }));
  await page.route("**/v1/assinatura/cobrancas/*/confirmar", (r) => r.fulfill({ json: { resultado: "creditada" } }));
  await page.route("**/v1/empresa", (r) => {
    if (r.request().method() === "PUT") { perfil = r.request().postDataJSON() as typeof perfil; salvos.push(perfil); }
    return r.fulfill({ json: { perfil, configComercial: CONFIG, logo: null, atualizadaEm: daqui(0) } });
  });
  await page.route("**/v1/equipe", (r) => r.fulfill({ json: { membros: [
    { id: "1", nome: "Ana Souza", email: "ana@a.com.br", papeis: ["dono"], situacao: "ativo", voce: true },
    { id: "2", nome: "Beto Reis", email: "beto@a.com.br", papeis: ["projetista"], situacao: "pendente", voce: false },
  ] } }));
  await page.route("**/v1/ordens**", (r) => r.fulfill({ json: { itens: [1, 2].map((n) => ({
    id: `00000000-0000-4000-8000-00000000000${n}`, numero: n, codigo: `OP-000${n}`, status: "a_fazer", projetoId: "p1", projeto: `Cozinha planejada da família ${n}`,
    versao: 2, projetoRev: 5, criadaEm: daqui(-3), atualizadaEm: daqui(-1),
  })) } }));
  await page.route("**/v1/projetos/*/orcamentos**", (r) => r.fulfill({ json: { itens: [["enviado", 2], ["substituido", 1]].map(([status, v]) => ({
    id: `o${v}`, projetoId: "p", versao: v, status, total: 1_234_567, emitidoEm: daqui(-1), validoAte: daqui(14), projetoRev: v,
  })) } }));
  await page.route("**/v1/ia/estado", (r) => r.fulfill({ json: { disponivel: true, motivo: null, creditos: { plano: "prata", limite: 60, usados: 12, restantes: 48, renovaEm: daqui(20) } } }));
  await page.route("**/v1/assinatura", (r) => r.fulfill({ json: {
    plano: o.exclusao ? null : "bronze", situacao: o.exclusao ? "expirada" : "ativa", planoPago: o.exclusao ? null : "bronze", fimTeste: daqui(-1), fimPago: o.exclusao ? null : daqui(20), fimCarencia: null,
    limites: { usuarios: 1, projetosNoMes: 3, consultasIa: 1 }, uso: { projetosNoMes: 2, consultasIa: 0, renovaEm: daqui(20) },
    aviso: null, exclusaoEm: o.exclusao ? daqui(0.9) : null, planos: PLANOS, cobrancaHabilitada: true,
  } }));
  await page.goto(o.caminho ?? "/");
  await editorPronto(page);
  return salvos;
}
const painel = (page: Page, nome: string) => page.getByRole("region", { name: nome, exact: true });
const descarte = (page: Page) => page.getByRole("dialog", { name: "Sair sem salvar?" });
const abridor = (page: Page, faixa: string) => page.getByRole("banner").getByRole("button", { name: faixa === "ampla" ? "Empresa" : "Menu", exact: true });
const modulos = (page: Page) => page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem");
const aba = (page: Page, nome: string) => page.getByRole("tab", { name: nome });

for (const [faixa, tela] of Object.entries(TELAS)) {
  test.describe(`T-SPEC-009-06, ${faixa}`, () => {
    test("abre sobre o editor, do tamanho da faixa; Esc e Fechar devolvem o foco; o 3D é o mesmo", async ({ page }) => {
      await abrir(page, { tela });
      const canvas = page.locator("section.stage canvas");
      await expect(canvas).toBeVisible();
      await canvas.evaluate((c) => { (c as HTMLCanvasElement & { marca?: string }).marca = "o mesmo"; });
      const antes = await canvas.evaluate((c) => [c.clientWidth, c.clientHeight]);
      for (const [item, nome] of PAINEIS) {
        await escolherNoMenu(page, item);
        const p = painel(page, nome);
        await expect(p).toBeFocused();
        await page.waitForTimeout(250);   // fim da entrada
        const c = (await p.boundingBox())!;
        if (faixa === "compacta") expect(c).toEqual({ x: 0, y: 0, width: tela.width, height: tela.height });
        else {
          const barra = (await page.getByRole("banner").boundingBox())!;
          expect(c.y).toBeGreaterThanOrEqual(barra.y + barra.height - 1);
          expect(Math.round(c.x + c.width)).toBe(tela.width);
          expect(c.width).toBeLessThan(tela.width);
        }
        expect(await p.evaluate((s) => [...s.querySelectorAll("*")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "auto" && !e.matches(".dtabs")).map((e) => e.className))).toEqual([]);
        if (item === "Equipe") await p.getByRole("button", { name: "Fechar painel" }).click(); else await page.keyboard.press("Escape");
        await expect(p).toHaveCount(0);
        await expect(abridor(page, faixa)).toBeFocused();
      }
      expect(await canvas.evaluate((c) => (c as HTMLCanvasElement & { marca?: string }).marca)).toBe("o mesmo");
      expect(await canvas.evaluate((c) => [c.clientWidth, c.clientHeight])).toEqual(antes);
    });

    test("alteração não salva: pede confirmação, não se perde ao mudar de faixa e, salva, deixa fechar", async ({ page }) => {
      const salvos = await abrir(page, { tela });
      await escolherNoMenu(page, "Dados da empresa");
      const p = painel(page, "Dados da empresa");
      const telefone = p.getByLabel("Telefone");
      await telefone.fill("(11) 4444-0000");
      await page.keyboard.press("Escape");
      await expect(descarte(page).getByRole("button", { name: "Continuar editando" })).toBeFocused();
      await page.keyboard.press("Escape");              // Esc na pergunta = continuar editando
      await expect(descarte(page)).toBeHidden();
      await expect(telefone).toBeFocused();
      for (const t of [...Object.values(TELAS), { width: 740, height: 360 }, tela]) await page.setViewportSize(t);
      await expect(telefone).toHaveValue("(11) 4444-0000");
      await p.getByRole("button", { name: "Fechar painel" }).click();
      await descarte(page).getByRole("button", { name: "Descartar mudanças" }).click();
      await expect(p).toHaveCount(0);
      expect(salvos).toEqual([]);

      await escolherNoMenu(page, "Dados da empresa");
      await expect(telefone).toHaveValue("(11) 99999-0000");
      await telefone.fill("(11) 5555-0000");
      const salvar = p.getByRole("button", { name: "Salvar identidade" });
      await expect(salvar).toBeInViewport({ ratio: 1 });   // com mudança, o Salvar fica à mão sem rolar o formulário
      await salvar.click();
      await expect(page.getByRole("status").filter({ hasText: "Perfil da empresa salvo." })).toBeVisible();
      expect(salvos).toHaveLength(1);
      await page.keyboard.press("Escape");
      await expect(p).toHaveCount(0);
      await expect(descarte(page)).toBeHidden();
    });

    test("trocar de painel com alteração também pergunta; convite digitado conta", async ({ page }) => {
      await abrir(page, { tela, exclusao: true });        // na compacta, o outro caminho com o painel aberto é o Assinar do aviso
      await escolherNoMenu(page, "Equipe");
      const equipe = painel(page, "Equipe");
      await equipe.getByLabel("Nome").fill("Davi");
      const trocar = () => (faixa === "compacta" ? page.locator(".faixa-plano").getByRole("button", { name: "Assinar" }).click() : escolherNoMenu(page, "Plano"));
      await trocar();
      await descarte(page).getByRole("button", { name: "Continuar editando" }).click();
      await expect(equipe.getByLabel("Nome")).toHaveValue("Davi");
      await expect(page.locator(".painel-lateral")).toHaveCount(1);
      await trocar();
      await descarte(page).getByRole("button", { name: "Descartar mudanças" }).click();
      await expect(painel(page, "Plano")).toBeFocused();
      await expect(page.locator(".painel-lateral")).toHaveCount(1);
      await page.keyboard.press("Escape");                // sem alteração: fecha direto
      await expect(page.locator(".painel-lateral")).toHaveCount(0);
    });

    test("os atalhos do editor não agem por trás do painel", async ({ page }) => {
      await abrir(page, { tela });
      if (faixa === "compacta") await page.locator("#area-montar").click();
      await page.getByRole("button", { name: /Balcão pia/ }).first().click();
      await expect(modulos(page)).toHaveCount(8);
      await escolherNoMenu(page, "Plano");
      await expect(painel(page, "Plano")).toBeFocused();
      for (const tecla of ["Delete", "Control+z", "Control+y"]) await page.keyboard.press(tecla);
      await page.keyboard.press("Escape");
      await expect(painel(page, "Plano")).toHaveCount(0);
      await expect(modulos(page)).toHaveCount(8);
      await expect(page.locator(faixa === "ampla" ? "#nada" : ".atalho-editar")).toHaveCount(faixa === "ampla" ? 0 : 1);   // a seleção continua
      if (faixa === "ampla") await expect(page.getByLabel("Nome do módulo")).toHaveValue("Balcão pia");
    });

    test("o aviso de exclusão da conta nunca fica coberto, e o Assinar age com o painel ou o menu aberto", async ({ page }) => {
      test.setTimeout(120_000);
      await abrir(page, { tela, exclusao: true });
      const aviso = page.locator(".faixa-plano.exclusao");
      await expect(aviso).toBeVisible();
      /** Nada desenhado sobre o aviso: nem painel, nem diálogo, nem o fundo escurecido do diálogo. */
      const livre = async (onde: string) => {
        await page.waitForTimeout(250);
        expect(await aviso.evaluate((f) => {
          const c = f.getBoundingClientRect();
          const sobre = [...document.querySelectorAll("dialog[open], .painel-lateral, .veu")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().top < c.bottom - 1).map((e) => e.className || e.tagName);
          const fundos = [...document.querySelectorAll("dialog[open]")].filter((d) => { const b = getComputedStyle(d, "::backdrop"); return b.backgroundColor !== "rgba(0, 0, 0, 0)" && parseFloat(b.top) < c.bottom - 1; }).map((e) => `fundo ${e.className}`);
          return [...sobre, ...fundos, ...(c.top < 0 || c.bottom > innerHeight ? ["fora da tela"] : [])];
        }), onde).toEqual([]);
      };
      for (const [item, nome] of PAINEIS) {
        await escolherNoMenu(page, item);
        await expect(painel(page, nome)).toBeVisible();
        await livre(nome);
        await page.locator(".faixa-plano").getByRole("button", { name: "Assinar" }).click();   // sem inércia: o clique chega
        await expect(painel(page, "Plano")).toBeFocused();
        await page.keyboard.press("Escape");
      }
      if (faixa !== "ampla") {
        const b = (await aviso.getByRole("button", { name: "Assinar" }).boundingBox())!;
        await acharNoMenu(page, "Plano");
        await livre("gaveta");
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await expect(painel(page, "Plano")).toBeFocused();
        await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
        await page.keyboard.press("Escape");
      }
      await escolherNoMenu(page, "Projetos");
      await livre("diálogo Projetos");
      await page.keyboard.press("Escape");
      for (const [botao, dlg] of [["Ver no meu espaço", "dialogo-ver-no-espaco"], ["Móvel na foto", "dialogo-movel-na-foto"]] as const) {
        const b = page.getByRole("button", { name: botao });
        if (!(await b.isVisible())) await page.getByRole("button", { name: "Ferramentas" }).click();
        await b.click();
        await expect(page.getByTestId(dlg)).toBeVisible();
        await livre(botao);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId(dlg)).toBeHidden();
      }
      if (faixa === "compacta") await page.locator("#area-documentos").click();
      await aba(page, "Plano de corte").click();
      await page.getByRole("button", { name: /^Ampliar e ver peças/ }).first().click();
      await livre("chapa ampliada");
    });

    for (const tema of ["light", "dark"] as const) test(`axe sem violações, tema ${tema === "light" ? "claro" : "escuro"}: painéis, pergunta, documentos e chapa ampliada`, async ({ page }) => {
      test.setTimeout(150_000);
      await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
      await abrir(page, { tela });
      const semViolacoes = async (onde: string) => {
        await page.waitForTimeout(300);
        const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), onde).toEqual([]);
      };
      for (const [item, nome] of PAINEIS) {
        await escolherNoMenu(page, item);
        await expect(painel(page, nome)).toBeFocused();
        if (nome === "Dados da empresa") await painel(page, nome).getByLabel("Telefone").fill("1");
        await semViolacoes(nome);
        await page.keyboard.press("Escape");
        if (nome !== "Dados da empresa") continue;
        await expect(descarte(page)).toBeVisible();
        await semViolacoes("pergunta");
        await descarte(page).getByRole("button", { name: "Descartar mudanças" }).click();
      }
      if (faixa === "compacta") await page.locator("#area-documentos").click();
      for (const nome of ["Orçamento", "Lista de material", "Arquivos e etiquetas", "Assistente IA", "Plano de corte"]) { await aba(page, nome).click(); await semViolacoes(nome); }
      await page.getByRole("button", { name: /^Ampliar e ver peças/ }).first().click();
      await semViolacoes("chapa ampliada");
    });
  });
}

test("média e ampla: tocar fora fecha; Documentos fecha o painel e leva até eles", async ({ page }) => {
  for (const tela of [TELAS.media, TELAS.ampla]) {
    await abrir(page, { tela });
    await escolherNoMenu(page, "Plano");
    await page.mouse.click(40, tela.height - 120);
    await expect(painel(page, "Plano")).toHaveCount(0);
    await escolherNoMenu(page, "Equipe");
    await painel(page, "Equipe").getByLabel("Nome").fill("Davi");
    await page.getByRole("banner").getByRole("button", { name: "Documentos" }).click();
    await descarte(page).getByRole("button", { name: "Descartar mudanças" }).click();
    await expect(page.getByRole("region", { name: "Documentos do projeto" })).toBeFocused();
    await expect(page.locator(".painel-lateral")).toHaveCount(0);
  }
});

test("volta do pagamento abre o painel Plano no celular", async ({ page }) => {
  const id = "00000000-0000-4000-8000-0000000000aa";
  await abrir(page, { caminho: `/?retorno=pagamento&cobranca=${id}&slug=abc&transaction_nsu=T1` });
  await expect(painel(page, "Plano")).toBeFocused();
  await expect(page.locator(".toast")).toContainText("Pagamento confirmado");
  await page.keyboard.press("Escape");
  await expect(abridor(page, "compacta")).toBeFocused();   // ninguém abriu o painel: o foco vai para o menu
});

test("sair da página com alteração: o navegador pergunta", async ({ page }) => {
  await abrir(page, { tela: TELAS.ampla });
  await escolherNoMenu(page, "Dados da empresa");
  await painel(page, "Dados da empresa").getByLabel("Telefone").fill("1");
  const pergunta = page.waitForEvent("dialog");
  void page.evaluate(() => location.reload()).catch(() => {});
  const d = await pergunta;
  expect(d.type()).toBe("beforeunload");
  await d.dismiss();
  await expect(painel(page, "Dados da empresa").getByLabel("Telefone")).toHaveValue("1");
});

test("falha ao carregar: diz o que houve e oferece tentar de novo (R17)", async ({ page }) => {
  await abrir(page);
  await page.route("**/v1/ordens**", (r) => r.abort());
  await escolherNoMenu(page, "Produção");
  const p = painel(page, "Ordens de produção");
  await expect(p.getByRole("alert")).toContainText("Sem conexão");
  await page.unroute("**/v1/ordens**");
  await page.route("**/v1/ordens**", (r) => r.fulfill({ json: { itens: [] } }));
  await p.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(p.getByText(/nasce sozinha quando o cliente aprova/)).toBeVisible();
  await expect(p.getByRole("alert")).toHaveCount(0);
});

test.describe("documentos no celular (R14, R16)", () => {
  for (const width of [320, 360]) test(`${width} px: nada rola de lado e todo alvo tem 44 px`, async ({ page }) => {
    test.setTimeout(120_000);
    await abrir(page, { tela: { width, height: 740 } });
    await page.locator("#area-documentos").click();
    const conferir = async (onde: string, raiz: string) => {
      const r = await page.locator(raiz).evaluate((el) => {
        const toque = [...el.querySelectorAll<HTMLElement>("button, select, textarea, a[href], summary, input")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 1);
        return {
          lateral: Math.max(el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth),
          pequenos: toque.filter((e) => {
            const marca = e.matches("input[type=checkbox]");
            const c = (marca ? e.closest("label") ?? e : e).getBoundingClientRect();
            return c.height < 43.5 || (!marca && !e.matches("input, select, textarea") && c.width < 35.5);
          }).map((e) => e.getAttribute("aria-label") || e.textContent?.trim() || e.id),
          letra: toque.filter((e) => e.matches("input:not([type=checkbox]), select, textarea") && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id),
        };
      });
      expect(r, onde).toEqual({ lateral: 0, pequenos: [], letra: [] });
    };
    for (const nome of ["Orçamento", "Lista de material", "Plano de corte", "Arquivos e etiquetas", "Assistente IA"]) {
      await aba(page, nome).click();
      await page.waitForTimeout(200);
      await conferir(nome, ".paginas");
    }
    await page.locator("#area-3d").click();
    for (const [item, nome] of PAINEIS) {
      await escolherNoMenu(page, item);
      await expect(painel(page, nome)).toBeFocused();
      await page.waitForTimeout(250);
      await conferir(nome, ".painel-lateral");
      await conferir(nome, ".pl-corpo");
      await page.keyboard.press("Escape");
    }
  });

  test("o total fica à vista em qualquer ponto do orçamento", async ({ page }) => {
    await abrir(page);
    await page.locator("#area-documentos").click();
    await expect(page.getByTestId("total")).toBeInViewport();
    await expect(page.getByRole("button", { name: "Emitir orçamento" })).toBeInViewport();
    const valor = (await page.getByTestId("total").textContent())!;
    const margem = page.getByLabel("Margem de lucro");
    await margem.scrollIntoViewIfNeeded();
    await expect(page.locator(".total-fixo")).toContainText(valor);
    await margem.fill("60");
    await margem.press("Enter");
    await expect(page.locator(".total-fixo")).not.toContainText(valor);
    await expect(page.locator(".total-fixo")).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Ver resumo" }).click();
    await expect(page.getByTestId("total")).toBeInViewport();
  });

  test("abas: a seta mostra que há mais, e as setas do teclado andam", async ({ page }) => {
    await abrir(page);
    await page.locator("#area-documentos").click();
    const depois = page.locator("#documentos .seta.depois"), antes = page.locator("#documentos .seta.antes");
    await expect(depois).toBeVisible();
    await expect(antes).toBeHidden();
    await depois.click();
    await expect(antes).toBeVisible();
    await aba(page, "Orçamento").focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
    await expect(aba(page, "Assistente IA")).toBeFocused();
    await expect(aba(page, "Assistente IA")).toHaveAttribute("aria-selected", "true");
    await expect(depois).toBeHidden();
  });

  test("plano de corte: a chapa amplia, passa para a próxima e lista as peças", async ({ page }) => {
    await abrir(page);
    await page.locator("#area-documentos").click();
    await aba(page, "Plano de corte").click();
    const botao = page.getByRole("button", { name: /^Ampliar e ver peças/ }).first();
    await botao.click();
    const visor = page.getByRole("dialog", { name: /chapa 1 de/ });
    const desenho = visor.getByRole("img", { name: /^Chapa 1 de/ });
    const largura = async () => (await desenho.boundingBox())!.width;
    expect(await largura()).toBeGreaterThan(600);                 // já abre maior que a tela, para as medidas se lerem
    // R14: toda peça da chapa tem o código escrito e está na lista, com a medida
    const codigos = await visor.locator("tbody b").allTextContents();
    expect(codigos.length).toBeGreaterThan(0);
    for (const c of codigos) await expect(desenho.getByText(c, { exact: true })).toHaveCount(1);
    const antes = await largura();
    await visor.getByRole("button", { name: "Aumentar" }).click();
    expect(await largura()).toBeGreaterThan(antes);
    await page.getByRole("button", { name: "Próxima chapa" }).click();
    await expect(page.getByRole("dialog")).toContainText(/2 de \d+/);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(botao).toBeFocused();
  });

  test("lista de material: as peças vêm agrupadas e recolhidas por módulo; abrir um mostra só as dele", async ({ page }) => {
    await abrir(page);
    await page.locator("#area-documentos").click();
    await aba(page, "Lista de material").click();
    const pecas = page.locator(".pecas tbody tr:not(.grupo)");
    const grupo = page.getByRole("button", { name: /^Balcão pia \d+ peças$/ });
    await expect(grupo).toHaveAttribute("aria-expanded", "false");
    await expect(pecas).toHaveCount(0);
    expect(await page.locator(".paginas").evaluate((e) => e.scrollHeight)).toBeLessThan(2600);   // eram 7.757 px com as 107 peças
    await grupo.click();
    await expect(grupo).toHaveAttribute("aria-expanded", "true");
    await expect(pecas).toHaveCount(Number(/(\d+) peças/.exec((await grupo.textContent())!)![1]));
    await page.setViewportSize(TELAS.ampla);                 // na ampla, a tabela corrida de sempre
    await expect(pecas).toHaveCount(107);
    await page.setViewportSize(TELAS.compacta);
    await expect(grupo).toHaveAttribute("aria-expanded", "true");
  });

  test("lista de material: o filtro mostra só as peças do módulo", async ({ page }) => {
    await abrir(page);
    await page.locator("#area-documentos").click();
    await aba(page, "Lista de material").click();
    await page.getByRole("button", { name: "Abrir todos os módulos" }).click();
    const linhas = page.locator(".pecas tbody tr:not(.grupo)");
    await expect(linhas).toHaveCount(107);
    const todas = await linhas.count();
    await page.getByLabel("Módulo", { exact: true }).selectOption("Balcão pia");
    await expect.poll(() => linhas.count()).toBeLessThan(todas);
    for (const t of await linhas.locator(".mod").allTextContents()) expect(t).toBe("Balcão pia");
  });
});
