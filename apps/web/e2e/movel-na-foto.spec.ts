// F7.3b (SPEC-008 R17–R25, T-SPEC-008-10; ADR-0030): "Móvel na foto" em navegador real. A foto é sintética e determinística: o
// teste a gera em PNG (um piso de ladrilhos com um tapete retangular de 3000 × 2000 mm), a partir de uma câmera conhecida
// (1600 × 1200 px, focal de 1300 px, 1,7 m de altura, inclinada 30°). Os 4 cantos do tapete são marcados por cliques nas posições
// que essa câmera produz; o diálogo estima a câmera, o three.js desenha o móvel no WebGL do Chromium, e "Salvar imagem" baixa o PNG.
import { deflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { editorPronto } from "./menus";

const LARGURA = 1600;
const ALTURA = 1200;
const F = 1300;
const INCLINACAO = (30 * Math.PI) / 180;
const CAMERA = [1500, 1700, 3500] as const;   // posição (mm); olha para −Z, inclinada 30° para baixo; Y para cima
// Linhas de R (direita, baixo, frente) no mundo.
const DIREITA = [1, 0, 0] as const;
const BAIXO = [0, -Math.cos(INCLINACAO), Math.sin(INCLINACAO)] as const;
const FRENTE = [0, -Math.sin(INCLINACAO), -Math.cos(INCLINACAO)] as const;
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/** Pixel da foto onde aparece o ponto do chão (X, 0, Z). */
function projetar(x: number, z: number): [number, number] {
  const d = [x - CAMERA[0], 0 - CAMERA[1], z - CAMERA[2]];
  const zc = dot(FRENTE, d);
  return [LARGURA / 2 + (F * dot(DIREITA, d)) / zc, ALTURA / 2 + (F * dot(BAIXO, d)) / zc];
}

/** Ponto do chão (X, Z) que aparece no pixel (u, v). */
function paraChao(u: number, v: number): [number, number] {
  const dc = [(u - LARGURA / 2) / F, (v - ALTURA / 2) / F, 1];
  const dir = [0, 1, 2].map((i) => DIREITA[i]! * dc[0]! + BAIXO[i]! * dc[1]! + FRENTE[i]! * dc[2]!);
  const s = -CAMERA[1] / dir[1]!;
  return [CAMERA[0] + s * dir[0]!, CAMERA[2] + s * dir[2]!];
}

// Tapete de 3000 (X) × 2000 (Z) mm, centrado em Z = 0. Marcado no sentido horário da foto: perto-esquerda, longe-esquerda,
// longe-direita, perto-direita. Largura (1→2) = 2000 mm; profundidade (2→3) = 3000 mm.
const CANTOS: [number, number][] = [[0, 1000], [0, -1000], [3000, -1000], [3000, 1000]].map(([x, z]) => projetar(x!, z!));

// ---------- PNG determinístico, sem canvas e sem dependências ----------

const TABELA_CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = TABELA_CRC[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function bloco(tipo: string, dados: Buffer): Buffer {
  const cab = Buffer.alloc(8);
  cab.writeUInt32BE(dados.length, 0);
  cab.write(tipo, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([cab.subarray(4), dados])), 0);
  return Buffer.concat([cab, dados, crc]);
}

/** Piso de ladrilhos de 500 mm (dois tons de madeira, rejunte escuro) com o tapete azul-petróleo. */
function fotoDoPiso(): Buffer {
  const linhas = Buffer.alloc((LARGURA * 3 + 1) * ALTURA);
  for (let v = 0; v < ALTURA; v++) {
    linhas[v * (LARGURA * 3 + 1)] = 0;   // filtro "nenhum"
    for (let u = 0; u < LARGURA; u++) {
      const [x, z] = paraChao(u + 0.5, v + 0.5);
      let rgb: [number, number, number];
      const tx = Math.floor(x / 500), tz = Math.floor(z / 500);
      const fx = x - tx * 500, fz = z - tz * 500;
      if (x >= 0 && x <= 3000 && z >= -1000 && z <= 1000) rgb = [24, 120, 130];
      else if (fx < 6 || fz < 6) rgb = [70, 52, 38];
      else rgb = (tx + tz) % 2 === 0 ? [196, 160, 118] : [178, 142, 102];
      const i = v * (LARGURA * 3 + 1) + 1 + u * 3;
      linhas[i] = rgb[0]; linhas[i + 1] = rgb[1]; linhas[i + 2] = rgb[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(LARGURA, 0); ihdr.writeUInt32BE(ALTURA, 4); ihdr[8] = 8; ihdr[9] = 2;   // 8 bits, RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco("IHDR", ihdr), bloco("IDAT", deflateSync(linhas)), bloco("IEND", Buffer.alloc(0))]);
}

// ---------- ações ----------

/** Clica no ponto (u, v) da foto, que está desenhada na caixa `alvo`. */
async function clicarNaFoto(alvo: Locator, u: number, v: number) {
  const caixa = (await alvo.boundingBox())!;
  await alvo.click({ position: { x: (u / LARGURA) * caixa.width, y: (v / ALTURA) * caixa.height } });
}

async function arrastarNaFoto(page: Page, alvo: Locator, de: [number, number], para: [number, number]) {
  const caixa = (await alvo.boundingBox())!;
  const ponto = ([u, v]: [number, number]) => ({ x: caixa.x + (u / LARGURA) * caixa.width, y: caixa.y + (v / ALTURA) * caixa.height });
  const a = ponto(de), b = ponto(para);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

/** Caixa (em pixels do canvas) dos pixels pintados pelo WebGL (alfa > 0), ou null se não há nada. */
async function pegadaDoDesenho(canvas: Locator) {
  return canvas.evaluate(async (el) => {
    const origem = el as HTMLCanvasElement;
    const copia = document.createElement("canvas");
    copia.width = origem.width;
    copia.height = origem.height;
    const ctx = copia.getContext("2d")!;
    ctx.drawImage(origem, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, copia.width, copia.height);
    let minX = width, minY = height, maxX = -1, maxY = -1, n = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3]! > 8) { n++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
    return n === 0 ? null : { minX, minY, maxX, maxY, n };
  });
}

async function abrirDialogo(page: Page) {
  await page.goto("/");
  await editorPronto(page);
}

test("editor: marca os 4 cantos, calcula, desenha o móvel no WebGL e baixa movel-na-foto.png", async ({ page }) => {
  const pedidos: string[] = [];
  page.on("request", (r) => pedidos.push(r.url()));
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));

  await abrirDialogo(page);
  // O diálogo (e o three.js dele) só vem no clique.
  expect(pedidos.some((u) => /MovelNaFoto/i.test(u))).toBe(false);
  await page.getByRole("button", { name: "Móvel na foto" }).click();
  const dlg = page.getByTestId("dialogo-movel-na-foto");
  await expect(dlg).toBeVisible();
  expect(pedidos.some((u) => /MovelNaFoto/i.test(u))).toBe(true);
  await expect(dlg.getByRole("heading", { level: 2, name: "Móvel na foto" })).toBeVisible();

  // 1. a foto
  await dlg.getByTestId("entrada-foto-movel").setInputFiles({ name: "casa.png", mimeType: "image/png", buffer: fotoDoPiso() });
  await expect(dlg.getByRole("heading", { name: /2\. Marque os 4 cantos no chão/ })).toBeVisible();
  await expect(dlg.getByText(/Toque nos 4 cantos de um retângulo no chão, em volta:/)).toBeVisible();
  const moldura = dlg.getByTestId("foto-marcacao");
  const foto = moldura.locator("img");
  await expect(foto).toBeVisible();
  // A foto preparada mantém os 1600 × 1200 px (abaixo do limite de 2048).
  expect(await foto.evaluate((e) => [(e as HTMLImageElement).naturalWidth, (e as HTMLImageElement).naturalHeight])).toEqual([LARGURA, ALTURA]);

  // 2. os 4 cantos
  for (const [u, v] of CANTOS) await clicarNaFoto(moldura, u, v);
  const cantos = dlg.getByRole("button", { name: /^Canto \d\./ });
  await expect(cantos).toHaveCount(4);
  for (const botao of await cantos.all()) {
    const caixa = (await botao.boundingBox())!;
    expect(caixa.width).toBeGreaterThanOrEqual(44);
    expect(caixa.height).toBeGreaterThanOrEqual(44);
  }
  // Um canto arrastado e devolvido ao lugar com o mouse.
  const [u2, v2] = CANTOS[1]!;
  await arrastarNaFoto(page, moldura, [u2, v2], [u2 + 60, v2 + 40]);
  await arrastarNaFoto(page, moldura, [u2 + 60, v2 + 40], [u2, v2]);
  await expect(cantos).toHaveCount(4);

  await dlg.getByLabel(/^Largura/).fill("2000");
  await dlg.getByLabel(/^Profundidade/).fill("3000");
  await dlg.getByRole("button", { name: "Calcular" }).click();

  // 3. o móvel sobre a foto
  await expect(dlg.getByRole("heading", { name: /3\. Posicione o móvel/ })).toBeVisible();
  await expect(dlg.getByRole("alert")).toHaveCount(0);
  await expect(dlg.getByTestId("aviso-marcacao-imprecisa")).toHaveCount(0);
  const canvas = dlg.getByTestId("canvas-movel-na-foto");
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((e) => [(e as HTMLCanvasElement).width, (e as HTMLCanvasElement).height])).toEqual([LARGURA, ALTURA]);
  await expect(dlg.getByRole("button", { name: "Salvar imagem" })).toBeEnabled();
  await expect.poll(() => pegadaDoDesenho(canvas), { timeout: 15_000 }).not.toBeNull();

  const antes = (await pegadaDoDesenho(canvas))!;
  expect(antes.n).toBeGreaterThan(5_000);
  // O móvel está dentro da foto e a sombra/forma ocupa a região do tapete (parte de baixo da foto).
  expect(antes.maxX).toBeGreaterThan(antes.minX);
  expect(antes.maxY).toBeLessThanOrEqual(ALTURA - 1);

  // Arrasto pelo chão: o móvel acompanha o mouse para a direita.
  const centroU = (antes.minX + antes.maxX) / 2;
  const baseV = antes.maxY - 40;
  await arrastarNaFoto(page, canvas, [centroU, baseV], [centroU + 160, baseV]);
  await expect.poll(async () => (await pegadaDoDesenho(canvas))!.minX, { timeout: 5_000 }).toBeGreaterThan(antes.minX + 80);
  const depois = (await pegadaDoDesenho(canvas))!;
  expect(depois.minX - antes.minX).toBeGreaterThan(80);
  expect(depois.minX - antes.minX).toBeLessThan(260);

  // Giro de 90°: a caixa muda (a largura vira profundidade).
  await dlg.getByRole("button", { name: "Girar 90 graus para a esquerda" }).click();
  await expect.poll(async () => { const p = (await pegadaDoDesenho(canvas))!; return p.maxX - p.minX; }, { timeout: 5_000 }).not.toBe(depois.maxX - depois.minX);

  // 4. a imagem final
  const baixa = page.waitForEvent("download");
  await dlg.getByRole("button", { name: "Salvar imagem" }).click();
  const download = await baixa;
  expect(download.suggestedFilename()).toBe("movel-na-foto.png");
  const png = readFileSync((await download.path())!);
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([LARGURA, ALTURA]);   // o tamanho da foto preparada
  expect(png.length).toBeGreaterThan(50_000);

  // Refazer a marcação mantém os cantos.
  await dlg.getByRole("button", { name: "Refazer marcação" }).click();
  await expect(dlg.getByRole("button", { name: /^Canto \d\./ })).toHaveCount(4);

  await dlg.getByRole("button", { name: "Fechar" }).click();
  await expect(dlg).toBeHidden();
  expect(erros).toEqual([]);
  // Nada sai para fora da origem: a foto e a imagem final ficam no navegador.
  const origem = new URL(page.url()).origin;
  expect(pedidos.filter((u) => !u.startsWith(origem) && !u.startsWith("blob:") && !u.startsWith("data:"))).toEqual([]);
});

test("a marcação com medida fora da faixa é recusada com a mensagem e nada é desenhado", async ({ page }) => {
  await abrirDialogo(page);
  await page.getByRole("button", { name: "Móvel na foto" }).click();
  const dlg = page.getByTestId("dialogo-movel-na-foto");
  await dlg.getByTestId("entrada-foto-movel").setInputFiles({ name: "casa.png", mimeType: "image/png", buffer: fotoDoPiso() });
  const moldura = dlg.getByTestId("foto-marcacao");
  await expect(moldura).toBeVisible();
  for (const [u, v] of CANTOS) await clicarNaFoto(moldura, u, v);
  await dlg.getByLabel(/^Largura/).fill("100");
  await dlg.getByLabel(/^Profundidade/).fill("3000");
  await dlg.getByRole("button", { name: "Calcular" }).click();
  await expect(dlg.getByRole("alert")).toHaveText("A largura deve ficar entre 200 mm e 20.000 mm.");
  await expect(dlg.getByTestId("canvas-movel-na-foto")).toHaveCount(0);
  // Corrigida a medida, a câmera sai.
  await dlg.getByLabel(/^Largura/).fill("2000");
  await dlg.getByRole("button", { name: "Calcular" }).click();
  await expect(dlg.getByTestId("canvas-movel-na-foto")).toBeVisible();
});

test("Esc fecha o diálogo e devolve o foco ao botão", async ({ page }) => {
  await abrirDialogo(page);
  const botao = page.getByRole("button", { name: "Móvel na foto" });
  await botao.click();
  const dlg = page.getByTestId("dialogo-movel-na-foto");
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Fechar" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await expect(botao).toBeFocused();
});

test("proposta pública: o botão fica ao lado de “Ver no meu espaço” e a imagem final é gerada", async ({ page }) => {
  const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
  await page.route("**/v1/publico/propostas/**", (route) => route.fulfill({ status: 200, json: {
    empresa: { nome: "Marcenaria Silva", telefone: null, email: null, documento: null, cor: null, logo: false },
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
  const ver = page.getByRole("button", { name: "Ver no meu espaço" });
  const botao = page.getByRole("button", { name: "Móvel na foto" });
  await expect(ver).toBeVisible();
  const [a, b] = [(await ver.boundingBox())!, (await botao.boundingBox())!];
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);   // lado a lado
  expect(b.x).toBeGreaterThan(a.x);

  await botao.click();
  const dlg = page.getByTestId("dialogo-movel-na-foto");
  await expect(dlg).toBeVisible();
  await dlg.getByTestId("entrada-foto-movel").setInputFiles({ name: "casa.png", mimeType: "image/png", buffer: fotoDoPiso() });
  const moldura = dlg.getByTestId("foto-marcacao");
  await expect(moldura).toBeVisible();
  for (const [u, v] of CANTOS) await clicarNaFoto(moldura, u, v);
  await dlg.getByLabel(/^Largura/).fill("2000");
  await dlg.getByLabel(/^Profundidade/).fill("3000");
  await dlg.getByRole("button", { name: "Calcular" }).click();
  await expect(dlg.getByTestId("canvas-movel-na-foto")).toBeVisible();
  await expect.poll(() => pegadaDoDesenho(dlg.getByTestId("canvas-movel-na-foto")), { timeout: 15_000 }).not.toBeNull();
  const baixa = page.waitForEvent("download");
  await dlg.getByRole("button", { name: "Salvar imagem" }).click();
  expect((await baixa).suggestedFilename()).toBe("movel-na-foto.png");
  await dlg.getByRole("button", { name: "Fechar" }).click();
  await expect(botao).toBeFocused();
});

test("celular: a foto, os campos e os botões cabem na largura da tela, sem rolagem horizontal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await abrirDialogo(page);
  await page.getByRole("button", { name: "Ferramentas" }).click();
  await page.getByRole("button", { name: "Móvel na foto" }).click();
  const dlg = page.getByTestId("dialogo-movel-na-foto");
  await dlg.getByTestId("entrada-foto-movel").setInputFiles({ name: "casa.png", mimeType: "image/png", buffer: fotoDoPiso() });
  const moldura = dlg.getByTestId("foto-marcacao");
  await expect(moldura).toBeVisible();
  for (const [u, v] of CANTOS) await clicarNaFoto(moldura, u, v);
  await expect(dlg.getByRole("button", { name: /^Canto \d\./ })).toHaveCount(4);
  const caixa = (await moldura.boundingBox())!;
  expect(caixa.x).toBeGreaterThanOrEqual(0);
  expect(caixa.x + caixa.width).toBeLessThanOrEqual(390);
  await dlg.getByLabel(/^Largura/).fill("2000");
  await dlg.getByLabel(/^Profundidade/).fill("3000");
  const calcular = dlg.getByRole("button", { name: "Calcular" });
  await calcular.scrollIntoViewIfNeeded();
  expect(await dlg.evaluate((e) => (e as HTMLElement).scrollWidth <= (e as HTMLElement).clientWidth)).toBe(true);
  await calcular.click();
  const canvas = dlg.getByTestId("canvas-movel-na-foto");
  await expect(canvas).toBeVisible();
  const c = (await canvas.boundingBox())!;
  expect(c.x + c.width).toBeLessThanOrEqual(390);
  await expect(dlg.getByRole("button", { name: "Salvar imagem" })).toBeEnabled();
});
