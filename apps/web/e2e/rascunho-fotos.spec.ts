// F5.7 (SPEC-006 R4, R12, R27; ADR-0028; Z44): rascunho por fotos e vídeo em navegador real. O canvas é o do Chromium: aqui se
// confere que a foto enviada é JPEG, sem EXIF e com até 1280 px. Sessão, IA e uma nuvem mínima de projetos e orçamentos são
// simuladas por page.route; a nuvem aplica as operações sincronizadas e recusa a emissão enquanto o ambiente tiver a marca.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
const estadoOk = { disponivel: true, motivo: null, creditos: { plano: "oficina", limite: 60, usados: 12, restantes: 48, renovaEm: "2027-01-01T03:00:00Z" } };
const rascunho = {
  execucaoId: "66666666-6666-4666-8666-666666666666",
  ambiente: { w: 3000, d: 2800, h: 2600, wallR: false, floor: "madeira", medidasEstimadas: true },
  modulos: [{ type: "balcao", nome: "Balcão da pia (foto)", x: 2000, z: 0, rot: 0, w: 800, h: 720, d: 560, doors: 2 }],
  aberturas: [
    { tipo: "janela", parede: "fundo", x: 1000, largura: 1200, altura: 1000, peitoril: 1100 },
    { tipo: "porta", parede: "esquerda", x: 300, largura: 800, altura: 2100 },
  ],
  pontos: [{ tipo: "agua", parede: "fundo", x: 1500, altura: 600 }, { tipo: "eletrica", parede: "fundo", x: 2400, altura: 1100 }],
  confianca: "media", observacoes: "A pia fica embaixo da janela.", avisos: ["A profundidade foi estimada pela porta."],
  validacao: { valido: true, violacoes: [], resumo: { modulos: 1, pecas: 12, chapas: 1, totalCentavos: 150000 } }, modelo: "claude-opus-5-5",
};
const fluxoFeliz = sse("progresso", { etapa: "analisando", tentativa: 1 }) + sse("progresso", { etapa: "gerando", tentativa: 1 })
  + sse("progresso", { etapa: "validando", tentativa: 1 }) + sse("rascunho", rascunho);

interface Opcoes { papeis?: string[]; rascunho?: (r: Route) => Promise<void> | void; orcamento422Sempre?: boolean }
interface Nuvem { pedidos: Record<string, unknown>[]; operacoes: { t: string; campos?: Record<string, unknown> }[]; room: () => Record<string, unknown> | null; emissoes: number }

async function simular(page: Page, o: Opcoes = {}): Promise<Nuvem> {
  const nuvem: Nuvem & { projeto: { room: Record<string, unknown> } | null; rev: number } = { pedidos: [], operacoes: [], projeto: null, rev: 0, room: () => nuvem.projeto?.room ?? null, emissoes: 0 };
  await page.route("**/auth/sessao", (r: Route) => r.fulfill({ json: { autenticado: true, usuario: { id: "1001", nome: "Ana" }, organizacao: "org", papeis: o.papeis ?? ["dono"] } }));
  for (const p of ["**/v1/catalogo**", "**/v1/empresa**", "**/v1/assinatura**"]) await page.route(p, (r: Route) => r.fulfill({ status: 404, json: {} }));
  await page.route("**/v1/catalogo/compatibilidade", (r: Route) => r.fulfill({ json: { arestas: [], limite: 2000 } }));
  // Nuvem mínima (contrato de projetos e orçamentos): guarda o documento e aplica `ambiente.alterar` das operações.
  await page.route("**/v1/projetos**", async (r: Route) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const reg = () => ({ id: (nuvem.projeto as { id?: string } | null)?.id, rev: nuvem.rev, projeto: nuvem.projeto, criadoEm: "2026-12-03T12:00:00Z", atualizadoEm: "2026-12-03T12:00:00Z" });
    if (m === "GET" && u.pathname === "/v1/projetos") return r.fulfill({ json: { itens: [] } });
    if (m === "POST" && u.pathname === "/v1/projetos") {
      nuvem.projeto = structuredClone((r.request().postDataJSON() as { projeto: { room: Record<string, unknown> } }).projeto);
      nuvem.rev = 1;
      return r.fulfill({ status: 201, json: reg() });
    }
    if (m === "POST" && u.pathname.endsWith("/operacoes")) {
      const { operacoes } = r.request().postDataJSON() as { operacoes: { comando: { t: string; campos?: Record<string, unknown> } }[] };
      for (const { comando } of operacoes) {
        nuvem.operacoes.push(comando);
        if (comando.t === "ambiente.alterar" && nuvem.projeto) nuvem.projeto.room = { ...nuvem.projeto.room, ...comando.campos };
      }
      nuvem.rev++;
      return r.fulfill({ json: { rev: nuvem.rev, aplicadas: operacoes.length, ignoradas: 0, rejeitadas: [] } });
    }
    if (m === "GET" && u.pathname.endsWith("/orcamentos")) return r.fulfill({ json: { itens: [] } });
    if (m === "GET" && nuvem.projeto) return r.fulfill({ json: reg() });
    return r.fulfill({ status: 404, json: {} });
  });
  await page.route("**/v1/orcamentos", async (r: Route) => {
    if (o.orcamento422Sempre || nuvem.projeto?.room.medidasEstimadas === true)
      return r.fulfill({ status: 422, headers: { "content-type": "application/problem+json" }, json: { type: "about:blank", title: "Medidas estimadas", status: 422, codigo: "PROJETO_MEDIDAS_ESTIMADAS" } });
    nuvem.emissoes++;
    const id = "00000000-0000-4000-8000-000000000001";
    return r.fulfill({ status: 201, json: { id, projetoId: "p", versao: 1, projetoRev: nuvem.rev, status: "emitido", total: 1234567, emitidoEm: "2026-12-03T12:00:00Z", validoAte: "2026-12-18T12:00:00Z" } });
  });
  await page.route("**/v1/creditos-ia", (r: Route) => r.fulfill({ json: estadoOk.creditos }));
  await page.route("**/v1/ia/estado", (r: Route) => r.fulfill({ json: estadoOk }));
  await page.route("**/v1/conhecimento/documentos", (r: Route) => r.fulfill({ json: { documentos: [], limite: 100 } }));
  await page.route("**/v1/ia/rascunho-fotos", async (r: Route) => {
    nuvem.pedidos.push(r.request().postDataJSON() as Record<string, unknown>);
    if (o.rascunho) return o.rascunho(r);
    await r.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: fluxoFeliz });
  });
  return nuvem;
}

/** EXIF mínimo (IFD0 com a orientação) e um texto que imita a posição GPS, inserido logo depois do SOI. */
const GPS = "GPS-SECRETO -23.5505,-46.6333";
function comExif(jpeg: Buffer): Buffer {
  const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0]);
  const corpo = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff, Buffer.from(GPS, "latin1")]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, ((corpo.length + 2) >> 8) & 0xff, (corpo.length + 2) & 0xff]), corpo]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}
/** Foto de teste desenhada pelo próprio Chromium (com ruído, para o JPEG não ficar trivial). */
async function fotoDeTeste(page: Page, largura: number, altura: number, tipo = "image/jpeg"): Promise<Buffer> {
  const b64 = await page.evaluate(async ([l, a, t]) => {
    const c = document.createElement("canvas");
    c.width = l as number; c.height = a as number;
    const ctx = c.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, l as number, a as number);
    g.addColorStop(0, "#c8b89a"); g.addColorStop(1, "#5b6b7a");
    ctx.fillStyle = g; ctx.fillRect(0, 0, l as number, a as number);
    for (let i = 0; i < 4000; i++) { ctx.fillStyle = `hsl(${(i * 37) % 360} 40% ${30 + (i % 50)}%)`; ctx.fillRect((i * 97) % (l as number), (i * 53) % (a as number), 6, 6); }
    const blob: Blob = await new Promise((ok) => c.toBlob((x) => ok(x!), t as string, 0.92));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }, [largura, altura, tipo]);
  return Buffer.from(b64, "base64");
}
/** Dimensões pelo SOF do JPEG. */
function dimensoes(b: Buffer): { largura: number; altura: number } | null {
  let i = 2;
  while (i + 8 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1]!;
    const tam = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { altura: b.readUInt16BE(i + 5), largura: b.readUInt16BE(i + 7) };
    i += 2 + tam;
  }
  return null;
}

async function abrirIa(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem")).toHaveCount(8);
  await page.getByRole("tab", { name: "Assistente IA" }).click();
  await expect(page.getByTestId("rascunho-fotos")).toBeVisible();
}
const lista = (page: Page) => page.getByRole("list", { name: "Módulos do projeto" }).getByRole("listitem");
const semViolacoes = async (page: Page, seletor: string) => {
  const r = await new AxeBuilder({ page }).include(seletor).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
};

test("2 fotos com EXIF → JPEG sem EXIF e ≤ 1280 px → conferência → aplicar → faixa e emissão bloqueada → conferir → emissão liberada", async ({ page }) => {
  const nuvem = await simular(page);
  await abrirIa(page);
  const painel = page.getByTestId("rascunho-fotos");
  await expect(painel.getByTestId("rf-lgpd")).toHaveText("As fotos são enviadas ao provedor de IA só para esta análise e não ficam guardadas. Não fotografe pessoas nem documentos.");
  await expect(painel.getByTestId("rf-custo")).toContainText("2 créditos");
  await expect(painel.getByRole("button", { name: "Gerar rascunho (2 créditos)" })).toBeDisabled();

  const grande = comExif(await fotoDeTeste(page, 2000, 1500));
  const pequena = comExif(await fotoDeTeste(page, 1000, 800));
  expect(grande.includes(Buffer.from("Exif\0\0", "latin1"))).toBe(true);   // a origem tem EXIF de verdade
  await painel.getByLabel("Escolher fotos").setInputFiles([
    { name: "IMG_casa-da-cliente-1.jpg", mimeType: "image/jpeg", buffer: grande },
    { name: "IMG_casa-da-cliente-2.jpg", mimeType: "image/jpeg", buffer: pequena },
  ]);
  await expect(painel.getByTestId("rf-imagem")).toHaveCount(2);
  await expect(painel.getByTestId("rf-imagem").first()).toContainText("1280×960 px");
  await expect(painel.getByTestId("rf-imagem").nth(1)).toContainText("1000×800 px");   // não amplia
  await painel.getByLabel("Legenda (opcional)").first().fill("parede da pia");
  await painel.getByLabel("O que foi medido").selectOption("largura-parede");
  await painel.getByLabel("Medida (mm)").fill("3000");
  await painel.getByLabel("Onde está essa medida? (opcional)").fill("parede da pia");
  await semViolacoes(page, "[data-testid=rascunho-fotos]");
  await painel.getByRole("button", { name: "Gerar rascunho (2 créditos)" }).click();

  const conferencia = page.getByTestId("rf-rascunho");
  await expect(conferencia).toBeVisible();
  await expect(conferencia.getByRole("heading", { name: "Rascunho do assistente" })).toBeFocused();

  // O que saiu do navegador: JPEG, sem EXIF nem o texto de GPS, até 1280 px, sem o nome dos arquivos.
  const corpo = nuvem.pedidos[0] as { imagens: { tipo: string; dados: string; legenda?: string }[]; referencia: unknown };
  expect(JSON.stringify(corpo)).not.toContain("IMG_casa-da-cliente");
  expect(corpo.referencia).toEqual({ tipo: "largura-parede", mm: 3000, descricao: "parede da pia" });
  expect(corpo.imagens).toHaveLength(2);
  expect(corpo.imagens[0]!.legenda).toBe("parede da pia");
  const enviados = corpo.imagens.map((i) => Buffer.from(i.dados, "base64"));
  for (const [k, b] of enviados.entries()) {
    expect(corpo.imagens[k]!.tipo).toBe("image/jpeg");
    expect([...b.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(b.includes(Buffer.from("Exif", "latin1"))).toBe(false);
    expect(b.includes(Buffer.from(GPS, "latin1"))).toBe(false);
    expect(corpo.imagens[k]!.dados.length).toBeLessThanOrEqual(700_000);
  }
  expect(dimensoes(enviados[0]!)).toEqual({ largura: 1280, altura: 960 });
  expect(dimensoes(enviados[1]!)).toEqual({ largura: 1000, altura: 800 });

  // Conferência: ambiente proposto × atual, módulos, aberturas e pontos estimados
  await expect(conferencia.getByTestId("rf-confianca")).toContainText("média");
  await expect(conferencia.getByTestId("rf-ambiente").first()).toContainText("3.400");
  await expect(conferencia.getByTestId("rf-ambiente").first()).toContainText("3.000");
  await expect(conferencia.getByTestId("rf-modulo")).toHaveCount(1);
  await expect(conferencia.getByTestId("rf-abertura")).toHaveCount(2);
  await expect(conferencia.getByTestId("rf-abertura").first()).toContainText("Janela");
  await expect(conferencia.getByTestId("rf-abertura").first()).toContainText("estimado");
  await expect(conferencia.getByTestId("rf-ponto")).toHaveCount(2);
  await expect(conferencia).toContainText("A profundidade foi estimada pela porta.");
  await expect(lista(page)).toHaveCount(8);   // R4: nada mudou
  await expect(page.getByTestId("faixa-medidas-estimadas")).toHaveCount(0);
  await semViolacoes(page, "[data-testid=rascunho-fotos]");

  await conferencia.getByRole("button", { name: "Aplicar rascunho" }).click();
  await expect(lista(page)).toHaveCount(9);
  const faixa = page.getByTestId("faixa-medidas-estimadas");
  await expect(faixa).toContainText("Medidas estimadas por fotos: confira na obra antes de orçar ou produzir");
  await semViolacoes(page, "[data-testid=faixa-medidas-estimadas]");

  // A marca chega à nuvem pelos comandos comuns; a emissão e os arquivos de produção ficam desabilitados.
  await expect.poll(() => nuvem.room()?.medidasEstimadas).toBe(true);
  await page.getByRole("tab", { name: "Orçamento" }).click();
  await expect(page.getByRole("button", { name: "Emitir orçamento" })).toBeDisabled();
  await expect(page.getByTestId("orc-medidas-estimadas")).toContainText("Conferi as medidas na obra");
  await page.getByRole("tab", { name: "Arquivos e etiquetas" }).click();
  await expect(page.getByRole("button", { name: "Baixar DXF" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Abrir proposta" })).toBeDisabled();   // SPEC-005 R1 v1.7: proposta leva preço
  await expect(page.getByRole("button", { name: "Copiar resumo" })).toBeDisabled();

  // Conferir: diálogo, confirmação, `ambiente.alterar` com false; emissão liberada e aceita pela nuvem.
  await faixa.getByRole("button", { name: "Conferi as medidas na obra" }).click();
  const dialogo = page.getByRole("dialog", { name: "Conferiu as medidas na obra?" });
  await expect(dialogo).toBeVisible();
  await semViolacoes(page, "dialog[open]");
  await dialogo.getByRole("button", { name: "Sim, conferi na obra" }).click();
  await expect(faixa).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Baixar DXF" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Abrir proposta" })).toBeEnabled();
  await page.getByRole("tab", { name: "Orçamento" }).click();
  const emitir = page.getByRole("button", { name: "Emitir orçamento" });
  await expect(emitir).toBeEnabled();
  await emitir.click();
  await expect.poll(() => nuvem.emissoes).toBe(1);
  expect(nuvem.room()?.medidasEstimadas).toBe(false);
  expect(nuvem.operacoes.filter((c) => c.t === "ambiente.alterar").at(-1)).toEqual({ t: "ambiente.alterar", campos: { medidasEstimadas: false } });
});

test("422 PROJETO_MEDIDAS_ESTIMADAS do servidor: a emissão mostra a mesma explicação", async ({ page }) => {
  await simular(page, { orcamento422Sempre: true });
  await page.goto("/");
  await expect(lista(page)).toHaveCount(8);
  const emitir = page.getByRole("button", { name: "Emitir orçamento" });
  await expect(emitir).toBeEnabled();
  await emitir.click();
  await expect(page.getByRole("alert").filter({ hasText: "estimadas por fotos" })).toContainText("Conferi as medidas na obra");
});

test("vídeo curto: o navegador extrai quadros e o vídeo não é enviado", async ({ page }) => {
  const nuvem = await simular(page);
  await abrirIa(page);
  // Vídeo WebM de ~2 s gravado pelo próprio Chromium (canvas → MediaRecorder).
  const b64 = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 640; c.height = 360;
    const ctx = c.getContext("2d")!;
    const fluxo = c.captureStream(15);
    const rec = new MediaRecorder(fluxo, { mimeType: "video/webm" });
    const partes: Blob[] = [];
    rec.ondataavailable = (e) => partes.push(e.data);
    let quadro = 0;
    const t = setInterval(() => { ctx.fillStyle = `hsl(${(quadro++ * 12) % 360} 50% 50%)`; ctx.fillRect(0, 0, 640, 360); ctx.fillStyle = "#fff"; ctx.fillRect(quadro * 8 % 600, 150, 40, 40); }, 66);
    rec.start(200);
    await new Promise((ok) => setTimeout(ok, 2200));
    rec.stop();
    await new Promise((ok) => (rec.onstop = ok));
    clearInterval(t);
    const bytes = new Uint8Array(await new Blob(partes, { type: "video/webm" }).arrayBuffer());
    let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  });
  const video = Buffer.from(b64, "base64");
  const painel = page.getByTestId("rascunho-fotos");
  await painel.getByLabel("Escolher um vídeo").setInputFiles({ name: "obra.webm", mimeType: "video/webm", buffer: video });
  await expect(painel.getByTestId("rf-info")).toContainText(/\d quadros? extraídos? do vídeo/, { timeout: 30_000 });
  const n = await painel.getByTestId("rf-imagem").count();
  expect(n).toBeGreaterThanOrEqual(1);
  expect(n).toBeLessThanOrEqual(6);
  await expect(painel.getByTestId("rf-imagem").first()).toContainText("Quadro em");
  await painel.getByRole("button", { name: "Gerar rascunho (2 créditos)" }).click();
  await expect(page.getByTestId("rf-rascunho")).toBeVisible();
  const corpo = nuvem.pedidos[0] as { imagens: { tipo: string; dados: string }[] };
  expect(corpo.imagens).toHaveLength(n);
  for (const i of corpo.imagens) {
    const b = Buffer.from(i.dados, "base64");
    expect([...b.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(dimensoes(b)).toEqual({ largura: 640, altura: 360 });
  }
  expect(JSON.stringify(corpo)).not.toContain(b64.slice(0, 200));   // nenhum pedaço do vídeo foi junto
});

test("vídeo acima de 60 s: recusado com mensagem, sem enviar nada", async ({ page }) => {
  const nuvem = await simular(page);
  await abrirIa(page);
  // Simula só a duração: o elemento <video> informa 75 s.
  await page.evaluate(() => {
    Object.defineProperty(HTMLMediaElement.prototype, "duration", { configurable: true, get: () => 75 });
  });
  const b64 = await page.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 160; c.height = 90;
    const ctx = c.getContext("2d")!;
    const rec = new MediaRecorder(c.captureStream(10), { mimeType: "video/webm" });
    const partes: Blob[] = [];
    rec.ondataavailable = (e) => partes.push(e.data);
    const t = setInterval(() => { ctx.fillStyle = `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}`; ctx.fillRect(0, 0, 160, 90); }, 100);
    rec.start(100);
    await new Promise((ok) => setTimeout(ok, 700));
    rec.stop(); await new Promise((ok) => (rec.onstop = ok)); clearInterval(t);
    const bytes = new Uint8Array(await new Blob(partes).arrayBuffer());
    let s = ""; for (const x of bytes) s += String.fromCharCode(x);
    return btoa(s);
  });
  const painel = page.getByTestId("rascunho-fotos");
  await painel.getByLabel("Escolher um vídeo").setInputFiles({ name: "longo.webm", mimeType: "video/webm", buffer: Buffer.from(b64, "base64") });
  await expect(painel.getByTestId("rf-problemas")).toContainText("1:15; o limite é de 60 segundos");
  await expect(painel.getByTestId("rf-imagem")).toHaveCount(0);
  expect(nuvem.pedidos).toHaveLength(0);
});

test("erro do servidor (413) e cancelamento não alteram o projeto", async ({ page }) => {
  await simular(page, { rascunho: (r) => r.fulfill({ status: 413, headers: { "content-type": "application/problem+json" }, json: { type: "about:blank", title: "Grande", status: 413, codigo: "CORPO_GRANDE_DEMAIS" } }) });
  await abrirIa(page);
  const painel = page.getByTestId("rascunho-fotos");
  await painel.getByLabel("Escolher fotos").setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await fotoDeTeste(page, 800, 600) });
  await painel.getByRole("button", { name: "Gerar rascunho (2 créditos)" }).click();
  await expect(painel.getByTestId("rf-erro")).toContainText("fotos ficaram grandes demais");
  await expect(lista(page)).toHaveCount(8);
  await expect(page.getByTestId("faixa-medidas-estimadas")).toHaveCount(0);
});

test("produção: sem o painel de rascunho; IA indisponível: botão desabilitado com a dica", async ({ page }) => {
  await simular(page, { papeis: ["producao"] });
  await page.goto("/");
  await page.getByRole("tab", { name: "Assistente IA" }).click();
  await expect(page.getByLabel("Sua pergunta")).toBeVisible();
  await expect(page.getByTestId("rascunho-fotos")).toHaveCount(0);

  const outra = await page.context().newPage();
  await simular(outra);
  await outra.route("**/v1/ia/estado", (r: Route) => r.fulfill({ json: { disponivel: false, motivo: "provedor-indisponivel", creditos: null } }));
  await outra.goto("/");
  await outra.getByRole("tab", { name: "Assistente IA" }).click();
  await expect(outra.getByTestId("rf-dica")).toContainText("indisponível");
  await expect(outra.getByRole("button", { name: /Gerar rascunho/ })).toBeDisabled();
  await outra.close();
});
