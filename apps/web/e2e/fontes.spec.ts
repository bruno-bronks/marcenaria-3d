// F5.3 (SPEC-006 R7, R12, R20, R21; Z40): "Perguntar" com fontes e fichas técnicas da empresa em navegador real. Sessão, IA e
// projeto-svc são simulados por page.route (nenhum serviço real); o pdf.js, porém, é o de verdade, lendo PDFs gerados no teste.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";
import { pdfMinimo } from "./pdf-minimo";

const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
const estadoOk = { disponivel: true, motivo: null, creditos: { plano: "prata", limite: 60, usados: 12.5, restantes: 47.5, renovaEm: "2026-12-01T03:00:00Z" } };
const DOC_A = "44444444-4444-4444-8444-444444444444";
const DOC_NOVO = "55555555-5555-4555-8555-555555555555";
const doc = (o: Record<string, unknown> = {}) => ({
  id: DOC_A, titulo: "Corrediça telescópica 450", nomeArquivo: "corredica-450.pdf", paginas: 3, trechos: 7, caracteres: 5400, criadoEm: "2026-11-30T15:00:00Z", criadoPor: "Ana", ...o,
});
const resposta = {
  execucaoId: "33333333-3333-4333-8333-333333333333", modelo: "claude-opus-5-5", encontrou: true,
  texto: "A corrediça de 450 mm suporta 30 kg por par [1]. Prateleiras longas pedem reforço a partir de 800 mm [2].",
  citacoes: [
    { n: 1, tipo: "ficha-tecnica", titulo: "Corrediça telescópica 450", documentoId: DOC_A, pagina: 3, trecho: "Carga máxima de 30 kg por par, com a gaveta aberta." },
    { n: 2, tipo: "boas-praticas", titulo: "Prateleiras", trecho: "Vão de até 800 mm sem reforço; acima disso, use reforço ou divisória." },
  ],
};
const naoAchou = { execucaoId: null, texto: "Não encontrei isso nas fontes.", encontrou: false, citacoes: [] };
const fluxo = (r: unknown) => sse("progresso", { etapa: "buscando", tentativa: 1 }) + sse("progresso", { etapa: "respondendo", tentativa: 1 }) + sse("resposta", r);

interface Opcoes { papeis?: string[]; estado?: unknown; docs?: Record<string, unknown>[]; perguntar?: (r: Route) => Promise<void> | void; enviar?: (r: Route) => Promise<void> | void }

async function simular(page: Page, o: Opcoes = {}) {
  const docs = [...(o.docs ?? [])];
  const perguntas: unknown[] = [];
  const envios: { corpo: Record<string, unknown>; bytes: number }[] = [];
  const remocoes: string[] = [];
  const pedidos: string[] = [];
  page.on("request", (q) => pedidos.push(new URL(q.url()).pathname));
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "1001", nome: "Ana" }, organizacao: "org", papeis: o.papeis ?? ["dono"] } }));
  for (const p of ["**/v1/projetos**", "**/v1/catalogo**", "**/v1/empresa**", "**/v1/assinatura**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));   // F5.4: mapa de compatibilidade vazio
  await page.route("**/v1/creditos-ia", (r: Route) => r.fulfill({ json: estadoOk.creditos }));
  await page.route("**/v1/ia/estado", (r: Route) => r.fulfill({ json: o.estado ?? estadoOk }));
  await page.route("**/v1/ia/perguntar", async (r: Route) => {
    perguntas.push(r.request().postDataJSON());
    if (o.perguntar) return o.perguntar(r);
    await r.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: fluxo(resposta) });
  });
  await page.route("**/v1/conhecimento/documentos", async (r: Route) => {
    if (r.request().method() === "POST") {
      const corpo = r.request().postDataJSON() as Record<string, unknown>;
      envios.push({ corpo, bytes: r.request().postDataBuffer()?.length ?? 0 });
      if (o.enviar) return o.enviar(r);
      const novo = doc({ id: DOC_NOVO, titulo: corpo.titulo, nomeArquivo: corpo.nomeArquivo, paginas: (corpo.paginas as unknown[]).length, trechos: 2, criadoEm: "2026-12-01T12:00:00Z" });
      docs.unshift(novo);
      return r.fulfill({ status: 201, json: novo });
    }
    return r.fulfill({ json: { documentos: docs, limite: 100 } });
  });
  await page.route("**/v1/conhecimento/documentos/*", async (r: Route) => {
    const id = r.request().url().split("/").pop()!;
    remocoes.push(id);
    const i = docs.findIndex((d) => d.id === id);
    if (i >= 0) docs.splice(i, 1);
    await r.fulfill({ status: 204 });
  });
  return { perguntas, envios, remocoes, pedidos };
}

async function abrirIa(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem")).toHaveCount(8);
  await page.getByRole("tab", { name: "Assistente IA" }).click();
}
const botaoPerguntar = (page: Page) => page.getByRole("button", { name: "Perguntar (1 consulta)" });
async function perguntar(page: Page, texto = "Qual a carga da corrediça de 450 mm?") {
  await page.getByLabel("Sua pergunta").fill(texto);
  await botaoPerguntar(page).click();
}
const semViolacoes = async (page: Page, seletor: string) => {
  const r = await new AxeBuilder({ page }).include(seletor).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
};

test("perguntar: progresso, resposta com chips [1] e [2], fontes com tipo e local; clicar no chip destaca a fonte", async ({ page }) => {
  const s = await simular(page);
  await abrirIa(page);
  await expect(page.getByTestId("perg-creditos")).toContainText("1 consulta");
  await expect(botaoPerguntar(page)).toBeDisabled();
  await page.getByLabel("Sua pergunta").fill("Qual a carga da corrediça de 450 mm?");
  await expect(page.getByText("36 / 1.000")).toBeVisible();
  await botaoPerguntar(page).click();

  const painel = page.getByTestId("perg-resposta");
  await expect(painel).toBeVisible();
  await expect(painel.getByRole("heading", { name: "Resposta" })).toBeFocused();
  expect(s.perguntas[0]).toEqual({ pergunta: "Qual a carga da corrediça de 450 mm?" });

  await expect(page.getByTestId("perg-texto")).toContainText("suporta 30 kg por par [1]");
  const chips = painel.getByTestId("perg-chip");
  await expect(chips).toHaveText(["[1]", "[2]"]);
  const fontes = painel.getByTestId("perg-fonte");
  await expect(fontes).toHaveCount(2);
  await expect(fontes.nth(0).getByTestId("perg-fonte-tipo")).toHaveText("Ficha técnica");
  await expect(fontes.nth(0)).toContainText("Corrediça telescópica 450");
  await expect(fontes.nth(0)).toContainText("pág. 3");
  await expect(fontes.nth(0)).toContainText("Carga máxima de 30 kg por par");
  await expect(fontes.nth(1).getByTestId("perg-fonte-tipo")).toHaveText("Boas práticas");

  await chips.nth(1).click();
  await expect(fontes.nth(1)).toHaveAttribute("aria-current", "true");
  await expect(fontes.nth(1)).toBeFocused();
  await chips.nth(0).click();
  await expect(fontes.nth(0)).toHaveAttribute("aria-current", "true");
  await expect(fontes.nth(1)).not.toHaveAttribute("aria-current", "true");

  await expect(page.getByTestId("perg-rodape")).toContainText("Usou 1 consulta");
  await semViolacoes(page, "[data-testid='perguntar']");
});

test("perguntar: 'Não encontrei isso nas fontes.' sem execução mostra 'Nenhuma consulta usada'", async ({ page }) => {
  await simular(page, { perguntar: (r) => r.fulfill({ headers: { "content-type": "text/event-stream" }, body: fluxo(naoAchou) }) });
  await abrirIa(page);
  await perguntar(page, "Qual o prazo de entrega do fornecedor?");
  await expect(page.getByTestId("perg-nao-encontrei")).toHaveText("Não encontrei isso nas fontes.");
  await expect(page.getByTestId("perg-rodape")).toContainText("Nenhuma consulta usada");
  await expect(page.getByTestId("perg-chip")).toHaveCount(0);
  await expect(page.getByTestId("perg-fontes")).toHaveCount(0);
});

test("o texto do modelo é só texto: HTML na resposta não vira elemento", async ({ page }) => {
  const ataque = { ...resposta, texto: 'Veja <img src=x onerror="window.__xss=1"> a ficha [1] <b>negrito</b>', citacoes: [resposta.citacoes[0]] };
  await simular(page, { perguntar: (r) => r.fulfill({ headers: { "content-type": "text/event-stream" }, body: fluxo(ataque) }) });
  await abrirIa(page);
  await perguntar(page);
  await expect(page.getByTestId("perg-texto")).toContainText('<img src=x onerror="window.__xss=1">');
  await expect(page.getByTestId("perg-resposta").locator("img, b")).toHaveCount(1);   // só o <b> do título da fonte
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
});

test("perguntar com erro: a consulta volta e a mensagem é clara", async ({ page }) => {
  await simular(page, { perguntar: (r) => r.fulfill({ headers: { "content-type": "text/event-stream" }, body: sse("progresso", { etapa: "respondendo", tentativa: 1 }) + sse("erro", { type: "about:blank", title: "x", status: 422, codigo: "IA_SAIDA_INVALIDA" }) }) });
  await abrirIa(page);
  await perguntar(page);
  await expect(page.getByTestId("perg-erro")).toContainText("consulta foi devolvida");
  await expect(page.getByTestId("perg-resposta")).toHaveCount(0);
  await expect(botaoPerguntar(page)).toBeEnabled();
});

test("IA indisponível (R12): perguntar desabilitado com a mensagem, e as fichas continuam funcionando", async ({ page }) => {
  await simular(page, { estado: { disponivel: false, motivo: "provedor-indisponivel", creditos: null }, docs: [doc()] });
  await abrirIa(page);
  await expect(page.getByTestId("perg-dica")).toContainText("Assistente indisponível no momento");
  await expect(page.getByLabel("Sua pergunta")).toBeDisabled();
  await expect(botaoPerguntar(page)).toBeDisabled();
  await expect(page.getByTestId("ficha")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Enviar PDF" })).toBeEnabled();
});

test("produção pergunta e consulta as fichas, mas não envia nem remove", async ({ page }) => {
  await simular(page, { papeis: ["producao"], docs: [doc()] });
  await abrirIa(page);
  await expect(page.getByLabel("Sua pergunta")).toBeEnabled();
  await expect(page.getByTestId("ficha")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Enviar PDF" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Remover a ficha/ })).toHaveCount(0);
  await expect(page.getByTestId("fichas-so-leitura")).toBeVisible();
});

test("fichas: enviar um PDF lê o texto no navegador, deixa editar o título e envia só o texto; depois remover com confirmação", async ({ page }) => {
  const s = await simular(page, { docs: [doc()] });
  await abrirIa(page);
  await expect(page.getByTestId("fichas-contador")).toHaveText("1 de 100 fichas");
  // o pdf.js não é baixado antes de o usuário escolher um arquivo
  expect(s.pedidos.filter((p) => /pdf/i.test(p))).toEqual([]);

  const pdf = pdfMinimo(["Dobradiça de caneco 110 graus\nCarga máxima: 8 kg por folha", null, "Instalação: 3 parafusos por dobradiça"]);
  await page.getByTestId("fichas-arquivo").setInputFiles({ name: "Dobradiça_Blum 110.pdf", mimeType: "application/pdf", buffer: pdf });

  const campo = page.getByLabel("Título da ficha");
  await expect(campo).toHaveValue("Dobradiça Blum 110");
  await expect(page.getByTestId("fichas-resumo-leitura")).toContainText("2 páginas com texto");
  expect(s.pedidos.some((p) => /pdf.*\.js$/i.test(p))).toBe(true);        // o chunk do pdf.js chegou sob demanda
  expect(s.pedidos.some((p) => /pdf\.worker.*\.mjs$/i.test(p))).toBe(true);  // e o worker, do próprio build (sem CDN)
  expect(s.envios).toHaveLength(0);

  await campo.fill("Dobradiça Blum 110°");
  await page.getByRole("button", { name: "Guardar na base" }).click();
  await expect(page.getByTestId("fichas-info")).toContainText('Ficha "Dobradiça Blum 110°" guardada');
  await expect(page.getByTestId("ficha")).toHaveCount(2);
  await expect(page.getByTestId("ficha-titulo").first()).toHaveText("Dobradiça Blum 110°");
  await expect(page.getByTestId("fichas-contador")).toHaveText("2 de 100 fichas");

  // o servidor recebe só texto por página: a página 2 (sem texto) fica de fora e a 3 mantém o número
  expect(s.envios).toHaveLength(1);
  const corpo = s.envios[0]!.corpo as { titulo: string; nomeArquivo: string; paginas: { numero: number; texto: string }[] };
  expect(Object.keys(corpo).sort()).toEqual(["nomeArquivo", "paginas", "titulo"]);
  expect(corpo.titulo).toBe("Dobradiça Blum 110°");
  expect(corpo.nomeArquivo).toBe("Dobradiça_Blum 110.pdf");
  expect(corpo.paginas.map((p) => p.numero)).toEqual([1, 3]);
  expect(corpo.paginas[0]!.texto).toContain("Dobradiça de caneco 110 graus");
  expect(corpo.paginas[0]!.texto).toContain("Carga máxima: 8 kg por folha");
  expect(corpo.paginas[1]!.texto).toContain("Instalação: 3 parafusos por dobradiça");
  expect(s.envios[0]!.bytes).toBeLessThan(pdf.length);

  await semViolacoes(page, "[data-testid='fichas']");

  // remover: pede confirmação; Cancelar mantém; "Sim, apagar" apaga
  await page.getByRole("button", { name: "Remover a ficha Dobradiça Blum 110°" }).click();
  await expect(page.getByTestId("ficha-confirma")).toContainText("Apagar de vez? Os trechos saem da base");
  await page.getByTestId("ficha-confirma").getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByTestId("ficha")).toHaveCount(2);
  expect(s.remocoes).toEqual([]);
  await page.getByRole("button", { name: "Remover a ficha Dobradiça Blum 110°" }).click();
  await page.getByRole("button", { name: "Sim, apagar" }).click();
  await expect(page.getByTestId("ficha")).toHaveCount(1);
  expect(s.remocoes).toEqual([DOC_NOVO]);
  await expect(page.getByTestId("fichas-info")).toContainText("apagada");
  await expect(page.getByTestId("fichas-contador")).toHaveText("1 de 100 fichas");
});

test("fichas: PDF digitalizado (sem texto) é recusado no navegador, sem enviar nada", async ({ page }) => {
  const s = await simular(page);
  await abrirIa(page);
  await page.getByTestId("fichas-arquivo").setInputFiles({ name: "escaneado.pdf", mimeType: "application/pdf", buffer: pdfMinimo([null, null]) });
  await expect(page.getByTestId("fichas-erro")).toContainText("Este PDF não tem texto selecionável");
  await expect(page.getByTestId("fichas-novo")).toHaveCount(0);
  expect(s.envios).toHaveLength(0);
});

test("fichas: arquivo que não é PDF é recusado antes de baixar o pdf.js", async ({ page }) => {
  const s = await simular(page);
  await abrirIa(page);
  await page.getByTestId("fichas-arquivo").setInputFiles({ name: "lista.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") });
  await expect(page.getByTestId("fichas-erro")).toContainText("não é um PDF");
  expect(s.pedidos.filter((p) => /pdf/i.test(p))).toEqual([]);
  expect(s.envios).toHaveLength(0);
});

test("fichas: o servidor recusa o envio (limite de 100) e a mensagem é amigável", async ({ page }) => {
  await simular(page, { enviar: (r) => r.fulfill({ status: 409, headers: { "content-type": "application/problem+json" }, json: { type: "about:blank", title: "Limite", status: 409, codigo: "CONHECIMENTO_LIMITE" } }) });
  await abrirIa(page);
  await page.getByTestId("fichas-arquivo").setInputFiles({ name: "ficha.pdf", mimeType: "application/pdf", buffer: pdfMinimo(["Texto da ficha"]) });
  await page.getByRole("button", { name: "Guardar na base" }).click();
  await expect(page.getByTestId("fichas-erro")).toContainText("100 fichas");
  await expect(page.getByTestId("fichas-novo")).toBeVisible();
});

test("celular: perguntar e fichas numa tela de 390 px, sem rolagem lateral na página", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await simular(page, { docs: [doc({ titulo: "Ficha com um título bem comprido para testar a quebra de linha no celular", nomeArquivo: "nome-de-arquivo-muito-comprido-para-testar-a-quebra.pdf" })] });
  await page.goto("/");
  await page.getByRole("button", { name: "Documentos", exact: true }).click();   // barra inferior (SPEC-009 R8)
  await page.getByRole("tab", { name: "Assistente IA" }).click();
  await perguntar(page);
  await expect(page.getByTestId("perg-resposta")).toBeVisible();
  await expect(page.getByTestId("ficha")).toHaveCount(1);
  const largura = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, janela: window.innerWidth }));
  expect(largura.doc).toBeLessThanOrEqual(largura.janela);
});

test("sem login (modo local): perguntar e fichas pedem para entrar na conta", async ({ page }) => {
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: false } }));
  await page.goto("/");
  await page.getByRole("tab", { name: "Assistente IA" }).click();
  await expect(page.getByTestId("perg-dica")).toContainText("Entre na sua conta");
  await expect(page.getByTestId("fichas-dica")).toContainText("Entre na sua conta");
  await expect(page.getByLabel("Sua pergunta")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Enviar PDF" })).toHaveCount(0);
});
