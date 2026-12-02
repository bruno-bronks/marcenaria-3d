// SPEC-005 v1.1 — exemplos T-SPEC-005-01…06, papéis (R4a), revisão (R3a) e segurança dos arquivos.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jsQR from "jsqr";
import qrcode from "qrcode-generator";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import {
  CATALOGO_BASE, buscarItem, catalogoEfetivo, congelarOrcamento, consolidar, criarModulo, itemDeCentavos, itemParaCentavos, normalizarProjeto,
  type ItemCatalogoCentavos, type ProjetoNormalizado, type SnapshotOrcamento,
} from "@esquadro/core";
import { autenticadorOidc, type Identidade } from "@esquadro/identidade";
import type { FastifyInstance } from "fastify";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { FonteRecusou, criarServicoExportacao, type BaseProducao, type EmpresaLida, type FonteProjetos, type LogoLida, type OrcamentoEmitido } from "../src/application/exportacao";
import { criarServicoValidacao } from "../src/application/validacao";
import { criarServicoRevisao } from "../src/application/revisao";
import { criarServicoSimulacao } from "../src/application/simulacao";
import { FonteIndisponivel, criarFonteProjetoSvc } from "../src/adapters/out/projeto-svc";
import { exportarDxf } from "../src/exportadores/dxf";
import { COLUNAS_CSV } from "../src/exportadores/csv";
import { qrSvg } from "../src/exportadores/etiquetas";
import { brl, type Contexto } from "../src/exportadores/comum";
import { exportarProposta, formatarDocumento } from "../src/exportadores/comercial";

const ISSUER = "https://auth.exemplo.com", PROJETO_ZITADEL = "398864433880760367", ORG = "398856000000000001";
const APP_URL = "https://marcenaria.exemplo.com";
let k = 0;
const id = () => `m${++k}`;

function projetoDemo(extra: Partial<ProjetoNormalizado> = {}): ProjetoNormalizado {
  return normalizarProjeto({
    id: "cozinha-1", name: "Cozinha Silva",
    client: { name: "Maria Silva", phone: "(11) 99999-0000", addr: "Rua A, 1" },
    modules: [criarModulo("balcao", { x: 0 }, id), criarModulo("aereo", { x: 0 }, id), criarModulo("gaveteiro", { x: 800 }, id), criarModulo("torre", { x: 1300 }, id)],
    ...extra,
  }, id);
}

const projetos = new Map<string, { rev: number; projeto: ProjetoNormalizado }>();
let catalogoDaEmpresa: ItemCatalogoCentavos[] = [];
const orcamentos = new Map<string, OrcamentoEmitido>();
/** Bases de produção (ordens) como o projeto-svc as devolve; `recusas` simula 401/403 vindos de lá. */
const bases = new Map<string, BaseProducao>();
const recusas = new Map<string, 401 | 403>();
/** Quantas vezes cada leitura da fonte foi feita (a ordem não pode ler projeto vivo nem catálogo atual). */
const leituras = { obter: 0, catalogo: 0, base: 0 };
/** Empresa simulada (`GET /v1/empresa`): `null` = sem empresa; `Error` = projeto-svc falhou. A logo só é lida se `temLogo`. */
let empresaSimulada: EmpresaLida | null | Error = null;
let logoSimulada: LogoLida | null | Error = null;
const leiturasEmpresa = { empresa: 0, logo: 0 };
const fonte: FonteProjetos = {
  obter: async (pid) => { leituras.obter++; return projetos.get(pid) ?? null; },
  catalogo: async () => { leituras.catalogo++; return catalogoDaEmpresa; },
  orcamento: async (oid) => orcamentos.get(oid) ?? null,
  baseProducao: async (oid) => {
    leituras.base++;
    const recusa = recusas.get(oid);
    if (recusa) throw new FonteRecusou(recusa);
    return bases.get(oid) ?? null;
  },
  empresa: async () => { leiturasEmpresa.empresa++; if (empresaSimulada instanceof Error) throw empresaSimulada; return empresaSimulada; },
  compatibilidade: async () => [],
  logoEmpresa: async () => { leiturasEmpresa.logo++; if (logoSimulada instanceof Error) throw logoSimulada; return logoSimulada; },
};

let app: FastifyInstance;
let assinar: (papeis: string[]) => Promise<string>;

beforeAll(async () => {
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  assinar = (papeis) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": ORG,
    [`urn:zitadel:iam:org:project:${PROJETO_ZITADEL}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [ORG]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject("u1").setIssuer(ISSUER).setAudience(PROJETO_ZITADEL).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO_ZITADEL, APP_URL });
  app = criarApp({
    config,
    autenticar: autenticadorOidc({ ...config.oidc, chaves: createLocalJWKSet({ keys: [jwk] }) }),
    gerar: criarServicoExportacao({ fonte, appUrl: APP_URL, agora: () => new Date("2026-11-09T15:00:00Z") }),
    validar: criarServicoValidacao({ fonte }),
    revisar: criarServicoRevisao({ fonte }),
    simular: criarServicoSimulacao({ fonte }),
  });
  projetos.set("cozinha-1", { rev: 42, projeto: projetoDemo() });
});
afterAll(() => app.close());

const baixar = async (tipo: string, q: Record<string, string | number | boolean> = {}, papeis = ["projetista"], projetoId = "cozinha-1") => {
  const qs = new URLSearchParams(Object.entries({ projetoId, rev: projetos.get(projetoId)?.rev ?? 1, ...q }).map(([a, b]): [string, string] => [a, String(b)]));
  return app.inject({ method: "GET", url: `/v1/exportacoes/${tipo}?${qs}`, headers: { authorization: await assinar(papeis) } });
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("lista de corte CSV (T-SPEC-005-01)", () => {
  it("BOM, 14 colunas, CRLF, uma linha por peça + cabeçalho, nome de arquivo R4", async () => {
    const r = await baixar("csv");
    expect(r.statusCode).toBe(200);
    expect(r.rawPayload.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(r.headers["content-type"]).toContain("text/csv");
    expect(r.headers["content-disposition"]).toBe('attachment; filename="cozinha-silva-lista-de-corte-r42.csv"');
    const linhas = r.body.replace(/^﻿/, "").split("\r\n").filter(Boolean);
    expect(linhas[0]!.split(";")).toEqual([...COLUNAS_CSV]);
    const pecas = consolidar(projetos.get("cozinha-1")!.projeto).parts.length;
    expect(linhas).toHaveLength(pecas + 1);
    for (const l of linhas) expect(l.split(";")).toHaveLength(14);
  });

  it("agrupar=true junta peças idênticas com qtd > 1, sem perder peça", async () => {
    const linhas = (await baixar("csv", { agrupar: true })).body.replace(/^﻿/, "").split("\r\n").filter(Boolean).slice(1);
    const total = linhas.reduce((a, l) => a + Number(l.split(";")[13]), 0);
    expect(total).toBe(consolidar(projetos.get("cozinha-1")!.projeto).parts.length);
    expect(linhas.some((l) => Number(l.split(";")[13]) > 1)).toBe(true);
  });

  it("nome de módulo com fórmula não vira fórmula na planilha (injeção de CSV)", async () => {
    const p = projetoDemo({ id: "inj" });
    p.modules[0]!.nome = '=HYPERLINK("http://x";"clique")';
    projetos.set("inj", { rev: 1, projeto: p });
    const corpo = (await baixar("csv", {}, ["projetista"], "inj")).body;
    expect(corpo).toContain(`"'=HYPERLINK(""http://x"";""clique"")"`);
    expect(corpo).not.toMatch(/(^|;)=HYPERLINK/m);
  });
});

describe("DXF (T-SPEC-005-02/03)", () => {
  it("R12 em mm com as 6 camadas declaradas e ENTITIES válidas", async () => {
    const r = await baixar("dxf");
    expect(r.headers["content-disposition"]).toContain("plano-de-corte-r42.dxf");
    const pares = r.body.split("\r\n");
    const valor = (var_: string) => pares[pares.indexOf(var_) + 2];
    expect(valor("$INSUNITS")).toBe("4");
    expect(valor("$ACADVER")).toBe("AC1009");
    for (const c of ["CHAPA", "CORTE", "FURO", "RASGO", "TEXTO", "RETALHO", "FURO_B"]) expect(r.body).toContain(`\r\n2\r\n${c}\r\n`);
    expect(r.body).toMatch(/0\r\nLINE\r\n8\r\nCORTE/);
    expect(r.body).toMatch(/0\r\nCIRCLE\r\n8\r\nFURO/);
    expect(r.body.trimEnd().endsWith("0\r\nEOF")).toBe(true);
    expect(/[^\x09\x0a\x0d\x20-\x7e]/.test(r.body)).toBe(false);   // só ASCII (CNC)
  });

  it("peça rotacionada com furo em (100; 22,5) → furo em (x + 22,5; y + 100)", () => {
    const projeto = projetoDemo();
    const r = consolidar(projeto);
    const peca = { ...r.parts[0]!, ops: [{ k: "furo" as const, x: 100, y: 22.5, d: 35 }] };
    const S = r.config;
    const ctx: Contexto = {
      projeto, rev: 1, appUrl: APP_URL, item: (ref) => buscarItem(CATALOGO_BASE, ref),
      resultado: { ...r, cut: [{ mat: peca.mat, t: peca.t, item: null, area: 0, wood: false, pecas: [peca], retalhos: [],
        resultado: { over: [], sheets: [{ free: [], area: 0, used: [{ x: 500, y: 300, w: peca.W, h: peca.L, rot: true, p: { L: peca.L, W: peca.W, canRot: true, part: peca } }] }] } }] },
    };
    const dxf = exportarDxf(ctx).conteudo.split("\r\n");
    const i = dxf.indexOf("CIRCLE");
    expect([dxf[i + 4], dxf[i + 6], dxf[i + 10]]).toEqual([String(S.trim + 500 + 22.5), String(S.trim + 300 + 100), "17.5"]);
  });

  it("faces (SPEC-005 v1.3, SPEC-001 R27): face A em FURO, face B em FURO_B, furo de topo fora do plano da chapa", () => {
    const projeto = projetoDemo();
    const r = consolidar(projeto);
    const peca = { ...r.parts[0]!, ops: [
      { k: "furo" as const, x: 100, y: 50, d: 5 },
      { k: "furo" as const, x: 200, y: 50, d: 15, face: "B" as const },
      { k: "furo" as const, x: 0, y: 50, d: 8, face: "L1" as const, prof: 34 },
    ] };
    const ctx: Contexto = {
      projeto, rev: 1, appUrl: APP_URL, item: (ref) => buscarItem(CATALOGO_BASE, ref),
      resultado: { ...r, cut: [{ mat: peca.mat, t: peca.t, item: null, area: 0, wood: false, pecas: [peca], retalhos: [],
        resultado: { over: [], sheets: [{ free: [], area: 0, used: [{ x: 0, y: 0, w: peca.L, h: peca.W, rot: false, p: { L: peca.L, W: peca.W, canRot: true, part: peca } }] }] } }] },
    };
    const dxf = exportarDxf(ctx).conteudo.split("\r\n");
    const circulos = dxf.flatMap((l, i) => (l === "CIRCLE" ? [{ camada: dxf[i + 2], r: dxf[i + 10] }] : []));
    expect(circulos).toEqual([{ camada: "FURO", r: "2.5" }, { camada: "FURO_B", r: "7.5" }]);
  });

  it("retalhos (SPEC-005 v1.2, SPEC-002 R12): um retângulo na camada RETALHO por retalho, com a medida no TEXTO", async () => {
    const r = await baixar("dxf");
    const R = consolidar(projetos.get("cozinha-1")!.projeto);
    const total = R.cut.reduce((a, g) => a + g.retalhos.length, 0);
    expect(total).toBeGreaterThan(0);
    const pares = r.body.split("\r\n");
    expect(pares.filter((l, i) => l === "RETALHO" && pares[i - 1] === "8").length).toBe(total * 4);
    const ret = R.cut.find((x) => x.retalhos.length)!.retalhos[0]!;
    expect(r.body).toContain(`RETALHO ${ret.w}x${ret.h}`);
  });
});

describe("plano com sobra (T-SPEC-005-04)", () => {
  it("arquivos de produção: 422 PRODUCAO_PLANO_COM_SOBRA com as peças; proposta continua liberada", async () => {
    projetos.set("sobra", { rev: 3, projeto: projetoDemo({ id: "sobra", settings: { ...projetoDemo().settings, sheetL: 600, sheetW: 400 } }) });
    for (const tipo of ["csv", "dxf", "etiquetas"]) {
      const r = await baixar(tipo, {}, ["projetista"], "sobra");
      expect(r.statusCode).toBe(422);
      expect(r.json()).toMatchObject({ codigo: "PRODUCAO_PLANO_COM_SOBRA" });
      expect(r.json().pecas.length).toBeGreaterThan(0);
    }
    expect((await baixar("proposta", {}, ["projetista"], "sobra")).statusCode).toBe(200);
  });
});

/** Reconstrói a imagem do QR a partir do SVG gerado e decodifica (valida a saída real, não a biblioteca). */
function decodificarQrSvg(svg: string): string | null {
  const total = Number(/viewBox="0 0 (\d+) /.exec(svg)![1]);
  const escala = 6, lado = total * escala;
  const px = new Uint8ClampedArray(lado * lado * 4).fill(255);
  for (const m of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const c = Number(m[1]), r = Number(m[2]), n = Number(m[3]);
    for (let y = r * escala; y < (r + 1) * escala; y++) for (let x = c * escala; x < (c + n) * escala; x++) {
      const o = (y * lado + x) * 4; px[o] = px[o + 1] = px[o + 2] = 0;
    }
  }
  return jsQR(px, lado, lado)?.data ?? null;
}

describe("etiquetas (T-SPEC-005-05)", () => {
  it("uma por peça; QR decodificado = URL da peça; nenhum dado pessoal do cliente", async () => {
    const r = await baixar("etiquetas");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-disposition"]).toBe('inline; filename="cozinha-silva-etiquetas-r42.html"');
    const qrs = [...r.body.matchAll(/<svg class="qr"[\s\S]*?<\/svg>/g)].map((m) => m[0]);
    const pecas = consolidar(projetos.get("cozinha-1")!.projeto).parts;
    expect(qrs).toHaveLength(pecas.length);
    expect(decodificarQrSvg(qrs[0]!)).toBe(`${APP_URL}/p/cozinha-1/${pecas[0]!.code}?r=42`);
    expect(decodificarQrSvg(qrs.at(-1)!)).toBe(`${APP_URL}/p/cozinha-1/${pecas.at(-1)!.code}?r=42`);
    for (const pessoal of ["Maria", "99999", "Rua A"]) expect(r.body).not.toContain(pessoal);
  });

  it("QR agrupa módulos consecutivos: SVG pelo menos 40% menor que o módulo a módulo", () => {
    const url = "https://marcenaria.exemplo.com/p/cozinha-1/P12?r=42";
    const novo = qrSvg(url, 22);
    // Versão antiga, calculada como a função fazia: um retângulo 1×1 por módulo escuro.
    const qr = qrcode(0, "M");
    qr.addData(url, "Byte");
    qr.make();
    const n = qr.getModuleCount(), margem = 2, total = n + margem * 2;
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margem} ${r + margem}h1v1h-1z`;
    const antigo = `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="22mm" height="22mm" shape-rendering="crispEdges" role="img" aria-label="QR da peça"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
    expect(Buffer.byteLength(novo)).toBeLessThanOrEqual(Buffer.byteLength(antigo) * 0.6);
    expect(decodificarQrSvg(novo)).toBe(url);
    expect(qrSvg(url, 22)).toBe(novo);
    expect(novo).not.toMatch(/<script|<image/i);
  });

  it("formato térmico: página de 100 × 50 mm", async () => {
    const r = await baixar("etiquetas", { formato: "termica" });
    expect(r.body).toContain("@page{size:100mm 50mm");
  });

  it("HTML sem script e com CSP sandbox; texto do usuário escapado", async () => {
    const p = projetoDemo({ id: "xss", name: "<img src=x onerror=alert(1)>" });
    p.modules[0]!.nome = "<script>alert(1)</script>";
    projetos.set("xss", { rev: 1, projeto: p });
    for (const tipo of ["etiquetas", "proposta"]) {
      const r = await baixar(tipo, {}, ["dono"], "xss");
      expect(r.headers["content-security-policy"]).toContain("sandbox");
      expect(r.headers["content-security-policy"]).toContain("default-src 'none'");
      expect(r.body).not.toMatch(/<script/i);
      expect(r.body).not.toContain("<img src=x");
    }
  });
});

describe("estratégia de corte do projeto (SPEC-002 R14, ADR-0022)", () => {
  it("o DXF segue settings.corte: com otimizada-v1, 4 quartos de chapa lisos saem em 1 chapa (rápida: 2)", async () => {
    const quartos = (pid: string, corte?: string) => {
      const m = criarModulo("painel", { w: 1365, h: 915, mat: "DTX-BRD", matF: "DTX-BRD" }, id);
      return normalizarProjeto({ id: pid, name: "Quartos", modules: [m, { ...m, id: id() }, { ...m, id: id() }, { ...m, id: id() }],
        settings: { kerf: 0, ...(corte ? { corte } : {}) } }, id); // serra 0: os 4 quartos fecham a área útil exata
    };
    projetos.set("quartos-r", { rev: 1, projeto: quartos("quartos-r") });
    projetos.set("quartos-o", { rev: 1, projeto: quartos("quartos-o", "otimizada-v1") });
    const chapas = (dxf: string) => dxf.split(/\r?\n/).filter((l, i, xs) => l === "CHAPA" && xs[i - 1] === "8").length;
    const r = chapas((await baixar("dxf", {}, ["producao"], "quartos-r")).body);
    const o = chapas((await baixar("dxf", {}, ["producao"], "quartos-o")).body);
    expect(r).toBeGreaterThan(0);
    expect(o * 2).toBe(r); // o mesmo contorno por chapa: metade das chapas
  });
});

describe("reprodutibilidade (T-SPEC-005-06)", () => {
  it("mesma revisão, duas execuções: SHA-256 iguais (CSV, DXF e etiquetas)", async () => {
    for (const tipo of ["csv", "dxf", "etiquetas"]) {
      expect(sha((await baixar(tipo)).body)).toBe(sha((await baixar(tipo)).body));
    }
  });
});

describe("papéis (SPEC-005 R4a) e revisão (R3a)", () => {
  it("dxf-pecas (SPEC-005 v1.4): ZIP com um DXF por peça, nome R4, papéis de produção, mesma pré-condição", async () => {
    const r = await baixar("dxf-pecas", {}, ["producao"]);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("application/zip");
    expect(r.headers["content-disposition"]).toContain('filename="cozinha-silva-dxf-pecas-r42.zip"');
    expect([...r.rawPayload.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);   // "PK\3\4"
    const total = consolidar(projetos.get("cozinha-1")!.projeto).parts.length;
    expect(r.rawPayload.readUInt16LE(r.rawPayload.length - 22 + 10)).toBe(total);  // entradas no fim do diretório central
    expect(sha(r.rawPayload.toString("latin1"))).toBe(sha((await baixar("dxf-pecas", {}, ["producao"])).rawPayload.toString("latin1")));
    expect((await baixar("dxf-pecas", {}, ["leitura"])).statusCode).toBe(403);
  });

  it("book (SPEC-005 v1.5, T-SPEC-005-12/13): HTML com capa, índice, croqui por módulo e uma figura por chapa; sem preço nem cliente", async () => {
    const r = await baixar("book", {}, ["producao"]);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(r.headers["content-disposition"]).toContain('filename="cozinha-silva-book-tecnico-r42.html"');
    const res = consolidar(projetos.get("cozinha-1")!.projeto);
    const modulos = projetos.get("cozinha-1")!.projeto.modules;
    expect(r.body).toContain('<section class="capa"><h1>Book técnico</h1>');
    expect(r.body).toContain("<h2>Índice</h2>");
    expect(r.body.match(/<section class="modulo"/g)).toHaveLength(modulos.length);
    expect(r.body.match(/<svg class="croqui"/g)).toHaveLength(modulos.length);
    expect(r.body.match(/<figure class="chapa">/g)).toHaveLength(res.cut.reduce((a, g) => a + g.resultado.sheets.length, 0));
    for (const p of res.parts) expect(r.body).toContain(`<td><b>${p.code}</b></td>`);
    expect(r.body).not.toMatch(/R\$|BRL|<script/);
    for (const pessoal of ["Maria", "99999", "Rua A"]) expect(r.body).not.toContain(pessoal);
    expect(sha(r.body)).toBe(sha((await baixar("book", {}, ["producao"])).body));
    expect((await baixar("book", {}, ["leitura"])).statusCode).toBe(403);
  });

  it("cortecloud (SPEC-005 v1.6, T-SPEC-005-14/15): uma linha por peça, sem cabeçalho, 11 colunas por TAB", async () => {
    const r = await baixar("cortecloud", {}, ["producao"]);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(r.headers["content-disposition"]).toContain('filename="cozinha-silva-cortecloud-r42.txt"');
    const res = consolidar(projetos.get("cozinha-1")!.projeto);
    const linhas = r.body.split("\r\n");
    expect(linhas.pop()).toBe("");
    expect(linhas).toHaveLength(res.parts.length);
    expect(r.body.charCodeAt(0)).not.toBe(0xfeff);
    expect(r.body).not.toContain("Quantidade");
    for (const l of linhas) expect(l.split("\t")).toHaveLength(11);
    const porta = linhas.find((l) => l.includes("\tP12 "))!.split("\t");
    expect(porta).toEqual(["1", "547", "397", "Porta 1", ...Array(4).fill("Fita MDF Carvalho Hanover"), "MDF Carvalho Hanover 18mm", "P12 Balcão", ""]);
    const fundo = linhas.find((l) => l.includes("\tP1 "))!.split("\t");
    expect(fundo.slice(4, 8)).toEqual(["", "", "", ""]);
    expect(fundo[10]).toBe("S");
    expect(fundo[8]).not.toMatch(/mm.*\dmm$/);   // espessura não repetida no nome do material
    for (const pessoal of ["Maria", "99999", "Rua A"]) expect(r.body).not.toContain(pessoal);
    expect(sha(r.body)).toBe(sha((await baixar("cortecloud", {}, ["producao"])).body));
  });

  it("produção gera CSV/DXF/etiquetas/book, mas NÃO a proposta nem o WhatsApp (dados do cliente)", async () => {
    for (const tipo of ["csv", "dxf", "dxf-pecas", "etiquetas", "book", "cortecloud"]) expect((await baixar(tipo, {}, ["producao"])).statusCode).toBe(200);
    for (const tipo of ["proposta", "whatsapp"]) expect((await baixar(tipo, {}, ["producao"])).statusCode).toBe(403);
  });

  it("leitura não gera nada", async () => {
    for (const tipo of ["csv", "proposta"]) expect((await baixar(tipo, {}, ["leitura"])).statusCode).toBe(403);
  });

  it("revisão diferente da atual: 409 com a revisão atual", async () => {
    const r = await baixar("csv", { rev: 41 });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ codigo: "PROJETO_REVISAO_DIFERENTE", revAtual: 42 });
  });

  it("projeto inexistente (ou de outra empresa — o RLS esconde): 404", async () => {
    expect((await baixar("csv", { rev: 1 }, ["dono"], "nao-existe")).statusCode).toBe(404);
  });

  it("sem token: 401; tipo desconhecido ou parâmetro faltando: 422/400", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/exportacoes/csv?projetoId=cozinha-1&rev=42" })).statusCode).toBe(401);
    expect((await baixar("pdf")).statusCode).toBe(422);
    expect((await app.inject({ method: "GET", url: "/v1/exportacoes/csv?rev=1", headers: { authorization: await assinar(["dono"]) } })).statusCode).toBe(422);
  });
});

describe("catálogo da empresa (F2.4)", () => {
  it("item da empresa com a mesma referência do base muda nome do material no CSV e o total da proposta", async () => {
    const p = projetos.get("cozinha-1")!.projeto;
    const ref = p.modules[0]!.mat;
    const base = buscarItem(CATALOGO_BASE, ref)!;
    const totalAntes = consolidar(p).total;
    catalogoDaEmpresa = [itemParaCentavos({ ...base, nome: "MDF da Empresa", precos: Object.fromEntries(Object.keys(base.precos!).map((k) => [k, 9999])) })];
    try {
      expect((await baixar("csv")).body).toContain(";MDF da Empresa;");
      const proposta = (await baixar("proposta", {}, ["dono"])).body;
      expect(proposta).not.toContain(new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(totalAntes).replace(/ /g, " "));
    } finally {
      catalogoDaEmpresa = [];
    }
  });
});

describe("proposta e WhatsApp", () => {
  it("proposta com cliente, itens, total e validade calculada a partir da emissão", async () => {
    const r = await baixar("proposta", {}, ["dono"]);
    expect(r.statusCode).toBe(200);
    const res = consolidar(projetos.get("cozinha-1")!.projeto);
    expect(r.body).toContain("Maria Silva");
    expect(r.body).toContain("Emitida em 09/11/2026");
    expect(r.body).toContain(new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(res.total).replace(/ /g, " "));
    expect((r.body.match(/<tr><td>/g) ?? []).length).toBe(4);
  });

  it("WhatsApp em texto puro, com total em negrito", async () => {
    const r = await baixar("whatsapp", {}, ["projetista"]);
    expect(r.headers["content-type"]).toContain("text/plain");
    expect(r.body.startsWith("*Cozinha Silva*\nCliente: Maria Silva")).toBe(true);
    expect(r.body).toMatch(/\*Total: R\$ [\d.]+,\d{2}\*/);
  });
});

describe("proposta e WhatsApp de uma versão de orçamento emitida (F3.1, SPEC-003 R13/R14)", () => {
  const ORC = "7b0c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3";
  const EMITIDO = Date.parse("2026-10-01T13:00:00Z");

  /** Emite como o projeto-svc: foto do projeto na revisão, com o catálogo efetivo da empresa no instante da emissão. */
  function emitir(oid: string, projetoId: string, versao: number) {
    const { rev, projeto } = projetos.get(projetoId)!;
    const r = congelarOrcamento(projeto, rev, catalogoEfetivo(catalogoDaEmpresa.map(itemDeCentavos)), EMITIDO);
    if (!r.ok) throw new Error(`emissão falhou: ${JSON.stringify(r)}`);
    const o: OrcamentoEmitido = { id: oid, projetoId, versao, projetoRev: rev, status: "emitido", hash: r.hash, snapshot: r.snapshot };
    orcamentos.set(oid, o);
    return o;
  }
  const baixarOrc = async (tipo: string, orcamentoId: string, papeis = ["projetista"], extra: Record<string, string | number> = {}) => {
    const qs = new URLSearchParams(Object.entries({ orcamentoId, ...extra }).map(([a, b]): [string, string] => [a, String(b)]));
    return app.inject({ method: "GET", url: `/v1/exportacoes/${tipo}?${qs}`, headers: { authorization: await assinar(papeis) } });
  };

  beforeAll(() => {
    projetos.set("orc-proj", { rev: 7, projeto: projetoDemo({ id: "orc-proj", name: "Cozinha Orçada" }) });
    emitir(ORC, "orc-proj", 2);
  });

  it("usa a data e a validade da foto (não o relógio) e mostra a versão no título e no nome do arquivo", async () => {
    const r = await baixarOrc("proposta", ORC, ["dono"]);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-disposition"]).toBe('inline; filename="cozinha-orcada-proposta-v2.html"');
    expect(r.headers["x-projeto-rev"]).toBe("7");
    expect(r.headers["x-orcamento-versao"]).toBe("2");
    expect(r.body).toContain("<title>Proposta — Cozinha Orçada · Orçamento v2</title>");
    expect(r.body).toContain("Orçamento v2 · Emitida em 01/10/2026");
    expect(r.body).not.toContain("09/11/2026");   // o relógio do serviço (agora) não entra
    const s = orcamentos.get(ORC)!.snapshot;
    expect(r.body).toContain(`válida até ${new Date(s.validoAteMs).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`);
    expect(r.body).toContain(`<p class="tot">${brl(s.resultado.total / 100)}</p>`);   // total congelado na foto
  });

  it("WhatsApp da versão: texto com a versão e nome de arquivo v<versao>", async () => {
    const r = await baixarOrc("whatsapp", ORC);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-disposition"]).toContain('filename="cozinha-orcada-whatsapp-v2.txt"');
    expect(r.body.startsWith("*Cozinha Orçada* · Orçamento v2\nCliente: Maria Silva")).toBe(true);
  });

  it("mudar o catálogo da empresa e o projeto depois da emissão NÃO muda a proposta daquela versão (SHA-256)", async () => {
    const antes = sha((await baixarOrc("proposta", ORC, ["dono"])).body);
    const original = projetos.get("orc-proj")!;
    const base = buscarItem(CATALOGO_BASE, original.projeto.modules[0]!.mat)!;
    catalogoDaEmpresa = [itemParaCentavos({ ...base, nome: "MDF Reajustado", precos: Object.fromEntries(Object.keys(base.precos!).map((k) => [k, 9999])) })];
    const mudado = projetoDemo({ id: "orc-proj", name: "Cozinha Renomeada" });
    mudado.modules.pop();
    projetos.set("orc-proj", { rev: 8, projeto: mudado });
    try {
      // Sanidade: o projeto vivo mudou de verdade (a proposta pela revisão atual sai diferente).
      expect((await baixar("proposta", {}, ["dono"], "orc-proj")).body).toContain("Cozinha Renomeada");
      const depois = await baixarOrc("proposta", ORC, ["dono"]);
      expect(depois.statusCode).toBe(200);
      expect(sha(depois.body)).toBe(antes);
      expect(depois.body).not.toContain("MDF Reajustado");
    } finally {
      catalogoDaEmpresa = [];
      projetos.set("orc-proj", original);
    }
  });

  it("foto adulterada (valor mexido ou hash que não confere): 502 ORC_INTEGRIDADE e nenhum arquivo", async () => {
    const o = orcamentos.get(ORC)!;
    const VALOR = "11111111-2222-4333-8444-555555555555", HASH = "11111111-2222-4333-8444-666666666666";
    const snapshot = structuredClone(o.snapshot);
    snapshot.resultado.total += 100_00;
    orcamentos.set(VALOR, { ...o, id: VALOR, snapshot });
    orcamentos.set(HASH, { ...o, id: HASH, hash: "0".repeat(64) });
    for (const oid of [VALOR, HASH]) {
      for (const tipo of ["proposta", "whatsapp"]) {
        const r = await baixarOrc(tipo, oid, ["dono"]);
        expect(r.statusCode).toBe(502);
        expect(r.json()).toMatchObject({ codigo: "ORC_INTEGRIDADE" });
        expect(r.headers["content-disposition"]).toBeUndefined();
      }
    }
  });

  it("orcamentoId inexistente (ou de outra empresa): 404 ORCAMENTO_NAO_ENCONTRADO", async () => {
    const r = await baixarOrc("proposta", "00000000-0000-4000-8000-000000000000", ["dono"]);
    expect(r.statusCode).toBe(404);
    expect(r.json()).toMatchObject({ codigo: "ORCAMENTO_NAO_ENCONTRADO" });
  });

  it("as duas origens ao mesmo tempo, nenhuma, ou origem incompleta: 422", async () => {
    expect((await baixarOrc("proposta", ORC, ["dono"], { projetoId: "orc-proj", rev: 7 })).statusCode).toBe(422);
    expect((await baixarOrc("whatsapp", ORC, ["dono"], { projetoId: "orc-proj" })).statusCode).toBe(422);
    const tok = { authorization: await assinar(["dono"]) };
    expect((await app.inject({ method: "GET", url: "/v1/exportacoes/proposta", headers: tok })).statusCode).toBe(422);
    expect((await app.inject({ method: "GET", url: "/v1/exportacoes/proposta?projetoId=orc-proj", headers: tok })).statusCode).toBe(422);
    expect((await baixarOrc("proposta", "nao-e-uuid", ["dono"])).statusCode).toBe(422);
  });

  it("orcamentoId em arquivos de produção (csv, dxf, etiquetas): 422", async () => {
    for (const tipo of ["csv", "dxf", "etiquetas"]) {
      const r = await baixarOrc(tipo, ORC, ["dono"]);
      expect(r.statusCode).toBe(422);
      expect(r.json()).toMatchObject({ codigo: "REQUISICAO_INVALIDA" });
    }
  });

  it("papel produção com orcamentoId: 403 (podeExportarComercial)", async () => {
    for (const tipo of ["proposta", "whatsapp"]) expect((await baixarOrc(tipo, ORC, ["producao"])).statusCode).toBe(403);
  });
});

describe("arquivos de produção de uma ordem de produção (F3.3, ADR-0019)", () => {
  const ORDEM = "3c1e9a40-5b6d-4e7f-8a9b-0c1d2e3f4a5b";
  const OUTRA = "00000000-0000-4000-8000-0000000000aa";
  /** Marcador de preço: se aparecer em algum arquivo, preço vazou. */
  const PRECO_ESPIAO = 98765.43;

  /** Monta a base como o projeto-svc (repositorio.ts → baseProducao): projeto sem client, settings técnicos, itens sem preço. */
  function baseDe(s: SnapshotOrcamento, ordemId: string, codigo: string): BaseProducao {
    const { client: _c, settings: _s, ...tecnico } = s.projeto;
    const c = s.config;
    return {
      ordemId, codigo, projetoRev: s.projetoRev,
      projeto: { ...tecnico, settings: { sheetL: c.sheetL, sheetW: c.sheetW, kerf: c.kerf, trim: c.trim, chargeMode: c.chargeMode, perdaFita: c.perdaFita } },
      itens: s.itens.map(({ ref, nome, fab, tipo, cor, tex }) => ({ ref, nome, fab, tipo, cor, tex })),
    };
  }
  const baixarOrdem = async (tipo: string, ordemId: string, papeis = ["producao"], extra: Record<string, string | number | boolean> = {}) => {
    const qs = new URLSearchParams(Object.entries({ ordemId, ...extra }).map(([a, b]): [string, string] => [a, String(b)]));
    return app.inject({ method: "GET", url: `/v1/exportacoes/${tipo}?${qs}`, headers: { authorization: await assinar(papeis) } });
  };
  const NOMES = { csv: "lista-de-corte.csv", dxf: "plano-de-corte.dxf", etiquetas: "etiquetas.html", book: "book-tecnico.html", cortecloud: "cortecloud.txt" } as const;
  let pecasDaOrdem: string[] = [];

  beforeAll(() => {
    projetos.set("op-proj", { rev: 5, projeto: projetoDemo({ id: "op-proj", name: "Cozinha Aprovada" }) });
    const { rev, projeto } = projetos.get("op-proj")!;
    const r = congelarOrcamento(projeto, rev, catalogoEfetivo([]), Date.parse("2026-10-20T12:00:00Z"));
    if (!r.ok) throw new Error(`emissão falhou: ${JSON.stringify(r)}`);
    bases.set(ORDEM, baseDe(r.snapshot, ORDEM, "OP-0007"));
    pecasDaOrdem = consolidar(projeto).parts.map((p) => p.code);
  });

  it("ordem: o DXF corta com a estratégia do orçamento aprovado (settings.corte da base, SPEC-002 R14)", async () => {
    const quartos = (pid: string, corte?: string) => {
      const m = criarModulo("painel", { w: 1365, h: 915, mat: "DTX-BRD", matF: "DTX-BRD" }, id);
      return normalizarProjeto({ id: pid, name: "Quartos", modules: [m, { ...m, id: id() }, { ...m, id: id() }, { ...m, id: id() }],
        settings: { kerf: 0, ...(corte ? { corte } : {}) } }, id);
    };
    const chapas = (dxf: string) => dxf.split(/\r?\n/).filter((l, i, xs) => l === "CHAPA" && xs[i - 1] === "8").length;
    const porOrdem = async (oid: string, corte?: string) => {
      const r = congelarOrcamento(quartos(`q-${oid}`, corte), 1, catalogoEfetivo([]), Date.parse("2026-10-20T12:00:00Z"));
      if (!r.ok) throw new Error(JSON.stringify(r));
      const b = baseDe(r.snapshot, oid, "OP-0009");
      if (corte) b.projeto.settings = { ...b.projeto.settings, corte } as typeof b.projeto.settings;
      bases.set(oid, b);
      return chapas((await baixarOrdem("dxf", oid)).body);
    };
    const rapida = await porOrdem("00000000-0000-4000-8000-0000000000a1");
    const otimizada = await porOrdem("00000000-0000-4000-8000-0000000000a2", "otimizada-v1");
    expect(otimizada * 2).toBe(rapida);
  });

  it("CSV, DXF e etiquetas por ordemId: 200, nome com o código da ordem, revisão congelada e cabeçalho x-ordem-codigo", async () => {
    for (const tipo of ["csv", "dxf", "etiquetas", "book", "cortecloud"] as const) {
      const r = await baixarOrdem(tipo, ORDEM);
      expect(r.statusCode).toBe(200);
      expect(r.headers["content-disposition"]).toContain(`filename="OP-0007-cozinha-aprovada-${NOMES[tipo]}"`);
      expect(r.headers["x-projeto-rev"]).toBe("5");
      expect(r.headers["x-ordem-codigo"]).toBe("OP-0007");
    }
    const csv = (await baixarOrdem("csv", ORDEM)).body.replace(/^﻿/, "").split("\r\n").filter(Boolean);
    expect(csv[0]!.split(";")).toEqual([...COLUNAS_CSV]);
    expect(csv).toHaveLength(pecasDaOrdem.length + 1);
    // Todo material resolvido pelos itens da base (nome preenchido em todas as linhas).
    const nomes = new Map(bases.get(ORDEM)!.itens.map((i) => [i.ref, i.nome]));
    for (const l of csv.slice(1)) {
      const c = l.split(";");
      expect(c[7]).toBe(nomes.get(c[6]!));
      expect(c[7]).not.toBe("");
    }
    const dxf = (await baixarOrdem("dxf", ORDEM)).body;
    expect(dxf.trimEnd().endsWith("0\r\nEOF")).toBe(true);
    expect(/[^\x09\x0a\x0d\x20-\x7e]/.test(dxf)).toBe(false);
    const etq = (await baixarOrdem("etiquetas", ORDEM, ["producao"], { formato: "termica" })).body;
    expect(etq).toContain("@page{size:100mm 50mm");
    expect(etq).toContain("<title>Etiquetas — OP-0007 · Cozinha Aprovada (r5)</title>");
    const qrs = [...etq.matchAll(/<svg class="qr"[\s\S]*?<\/svg>/g)].map((m) => m[0]);
    expect(qrs).toHaveLength(pecasDaOrdem.length);
    expect(decodificarQrSvg(qrs[0]!)).toBe(`${APP_URL}/p/op-proj/${pecasDaOrdem[0]}?r=5`);
    for (const pessoal of ["Maria", "99999", "Rua A"]) expect(etq).not.toContain(pessoal);
  });

  it("dono e projetista também geram; leitura não (403)", async () => {
    for (const papel of ["dono", "projetista"]) expect((await baixarOrdem("csv", ORDEM, [papel])).statusCode).toBe(200);
    expect((await baixarOrdem("csv", ORDEM, ["leitura"])).statusCode).toBe(403);
  });

  it("proposta e WhatsApp por ordemId: 422 com detalhe claro, sem consultar o projeto-svc", async () => {
    const antes = leituras.base;
    for (const tipo of ["proposta", "whatsapp"]) {
      const r = await baixarOrdem(tipo, ORDEM, ["dono"]);
      expect(r.statusCode).toBe(422);
      expect(r.json()).toMatchObject({ codigo: "REQUISICAO_INVALIDA" });
      expect(r.json().detail).toContain("ordemId só vale para os arquivos de produção (csv, dxf, dxf-pecas, etiquetas, book, cortecloud)");
    }
    expect(leituras.base).toBe(antes);
  });

  it("ordemId junto com outra origem, ou fora do formato uuid: 422", async () => {
    expect((await baixarOrdem("csv", ORDEM, ["dono"], { projetoId: "op-proj", rev: 5 })).statusCode).toBe(422);
    expect((await baixarOrdem("csv", ORDEM, ["dono"], { projetoId: "op-proj" })).statusCode).toBe(422);
    expect((await baixarOrdem("csv", ORDEM, ["dono"], { rev: 5 })).statusCode).toBe(422);
    expect((await baixarOrdem("csv", ORDEM, ["dono"], { orcamentoId: "7b0c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3" })).statusCode).toBe(422);
    for (const ruim of ["nao-e-uuid", "../../v1/projetos", `${ORDEM}x`]) {
      const r = await baixarOrdem("csv", ruim, ["dono"]);
      expect(r.statusCode).toBe(422);
      expect(r.json()).toMatchObject({ codigo: "REQUISICAO_INVALIDA" });
    }
  });

  it("ordem inexistente (ou de outra empresa — o RLS esconde): 404 ORDEM_NAO_ENCONTRADA repassado", async () => {
    const r = await baixarOrdem("csv", OUTRA);
    expect(r.statusCode).toBe(404);
    expect(r.json()).toMatchObject({ codigo: "ORDEM_NAO_ENCONTRADA", status: 404 });
    expect(r.headers["content-type"]).toContain("application/problem+json");
    expect(r.headers["content-disposition"]).toBeUndefined();
  });

  it("401 e 403 do projeto-svc são repassados com o mesmo status (problem+json)", async () => {
    const R401 = "00000000-0000-4000-8000-000000000401", R403 = "00000000-0000-4000-8000-000000000403";
    recusas.set(R401, 401);
    recusas.set(R403, 403);
    try {
      const a = await baixarOrdem("dxf", R401);
      expect(a.statusCode).toBe(401);
      expect(a.json()).toMatchObject({ codigo: "NAO_AUTENTICADO" });
      expect(a.headers["www-authenticate"]).toContain("Bearer");
      const b = await baixarOrdem("dxf", R403);
      expect(b.statusCode).toBe(403);
      expect(b.json()).toMatchObject({ codigo: "SEM_PERMISSAO" });
    } finally {
      recusas.clear();
    }
  });

  it("sem token: 401 antes de consultar o projeto-svc", async () => {
    const antes = leituras.base;
    expect((await app.inject({ method: "GET", url: `/v1/exportacoes/csv?ordemId=${ORDEM}` })).statusCode).toBe(401);
    expect(leituras.base).toBe(antes);
  });

  it("determinismo: SHA-256 igual entre execuções e depois de mudar o projeto vivo e o catálogo da empresa", async () => {
    const tipos = [["csv", {}], ["csv", { agrupar: true }], ["dxf", {}], ["etiquetas", {}], ["etiquetas", { formato: "termica" }]] as const;
    const gerarTodos = async () => {
      const hashes: string[] = [];
      for (const [tipo, extra] of tipos) {
        const r = await baixarOrdem(tipo, ORDEM, ["producao"], extra);
        expect(r.statusCode).toBe(200);
        hashes.push(sha(r.body));
      }
      return hashes;
    };
    const antes = await gerarTodos();
    expect(await gerarTodos()).toEqual(antes);

    const original = projetos.get("op-proj")!;
    const ref = original.projeto.modules[0]!.mat;
    const base = buscarItem(CATALOGO_BASE, ref)!;
    catalogoDaEmpresa = [itemParaCentavos({ ...base, nome: "MDF Trocado Depois", tex: base.tex === "madeira" ? "liso" : "madeira" })];
    const mudado = projetoDemo({ id: "op-proj", name: "Cozinha Mexida", settings: { ...projetoDemo().settings, sheetL: 2200, kerf: 6 } });
    mudado.modules.pop();
    projetos.set("op-proj", { rev: 6, projeto: mudado });
    const lidas = { obter: leituras.obter, catalogo: leituras.catalogo };
    try {
      // Sanidade: o projeto vivo mudou de verdade (o CSV pela revisão atual sai diferente).
      const vivo = await baixar("csv", {}, ["producao"], "op-proj");
      expect(vivo.statusCode).toBe(200);
      expect(vivo.body).toContain("MDF Trocado Depois");
      const depois = await gerarTodos();
      expect(depois).toEqual(antes);
      // A ordem não lê projeto vivo nem catálogo atual: só as leituras do CSV de sanidade acima.
      expect(leituras.obter - lidas.obter).toBe(1);
      expect(leituras.catalogo - lidas.catalogo).toBe(1);
    } finally {
      catalogoDaEmpresa = [];
      projetos.set("op-proj", original);
    }
  });

  it("nenhum preço vaza: nem os da base, nem um preço que o projeto-svc mandasse por engano", async () => {
    const legitima = bases.get(ORDEM)!;
    expect(JSON.stringify(legitima)).not.toMatch(/"(precos|preco|fita|margem|impostos|moM2|frete|instalacao)"/);
    // Defesa em profundidade: base “suja”, com preços, cliente e configuração comercial. Nada disso pode chegar ao arquivo.
    const SUJA = "00000000-0000-4000-8000-00000000beef";
    const suja = structuredClone(legitima) as BaseProducao & { projeto: { client?: unknown; settings: Record<string, unknown> } };
    suja.ordemId = SUJA;
    suja.projeto.client = { name: "Maria Silva", phone: "(11) 99999-0000", addr: "Rua A, 1" };
    Object.assign(suja.projeto.settings, { margem: PRECO_ESPIAO, frete: PRECO_ESPIAO, instalacao: PRECO_ESPIAO, moM2: PRECO_ESPIAO });
    suja.itens = suja.itens.map((i) => ({ ...i, precos: { 18: PRECO_ESPIAO * 100, 15: PRECO_ESPIAO * 100 }, preco: PRECO_ESPIAO * 100, fita: PRECO_ESPIAO * 100 }));
    bases.set(SUJA, suja);
    try {
      for (const [tipo, extra] of [["csv", {}], ["csv", { agrupar: true }], ["dxf", {}], ["etiquetas", {}], ["book", {}], ["cortecloud", {}]] as const) {
        const limpo = (await baixarOrdem(tipo, ORDEM, ["producao"], extra)).body;
        const r = await baixarOrdem(tipo, SUJA, ["producao"], extra);
        expect(r.statusCode).toBe(200);
        for (const corpo of [limpo, r.body]) {
          expect(corpo).not.toMatch(/R\$|BRL/);
          expect(corpo).not.toMatch(/98765|9876543/);
          for (const pessoal of ["Maria", "99999", "Rua A"]) expect(corpo).not.toContain(pessoal);
        }
        expect(sha(r.body)).toBe(sha(limpo));   // o que vem além do técnico é ignorado
      }
    } finally {
      bases.delete(SUJA);
    }
  });

  it("base com peça maior que a chapa: 422 PRODUCAO_PLANO_COM_SOBRA", async () => {
    const SOBRA = "00000000-0000-4000-8000-00000000505a";
    const b = structuredClone(bases.get(ORDEM)!);
    b.ordemId = SOBRA;
    b.projeto.settings = { ...b.projeto.settings, sheetL: 600, sheetW: 400 };
    bases.set(SOBRA, b);
    try {
      const r = await baixarOrdem("csv", SOBRA);
      expect(r.statusCode).toBe(422);
      expect(r.json()).toMatchObject({ codigo: "PRODUCAO_PLANO_COM_SOBRA" });
    } finally {
      bases.delete(SOBRA);
    }
  });
});

describe("adaptador do projeto-svc: base de produção", () => {
  const ID = "3c1e9a40-5b6d-4e7f-8a9b-0c1d2e3f4a5b";
  const TOKEN = "Bearer abc";
  const BASE_OK: BaseProducao = {
    ordemId: ID, codigo: "OP-0001", projetoRev: 3,
    projeto: {
      id: "p1", name: "P", room: { w: 1, d: 1, h: 1, wallR: false, floor: "x" }, modules: [],
      settings: { sheetL: 2750, sheetW: 1830, kerf: 4, trim: 10, chargeMode: "inteira", perdaFita: 10 },
    },
    itens: [{ ref: "DTX-BRD", nome: "Branco", fab: "Duratex", tipo: "chapa", cor: "#fff", tex: "liso" }],
  };
  const comResposta = (status: number, corpo: unknown) => {
    const pedidos: { url: string; authorization: string | null }[] = [];
    const f = (async (url: string | URL, init?: RequestInit) => {
      pedidos.push({ url: String(url), authorization: new Headers(init?.headers).get("authorization") });
      return new Response(JSON.stringify(corpo), { status, headers: { "content-type": status < 400 ? "application/json" : "application/problem+json" } });
    }) as typeof fetch;
    return { fonte: criarFonteProjetoSvc("http://projeto-svc", f), pedidos };
  };

  it("chama /v1/ordens/{id}/base-producao repassando o Authorization do usuário", async () => {
    const { fonte: fo, pedidos } = comResposta(200, BASE_OK);
    expect(await fo.baseProducao(ID, TOKEN)).toEqual(BASE_OK);
    expect(pedidos).toEqual([{ url: `http://projeto-svc/v1/ordens/${ID}/base-producao`, authorization: TOKEN }]);
  });

  it("404 → null; 401/403 → FonteRecusou com o status; 500 ou corpo fora do formato → FonteIndisponivel", async () => {
    expect(await comResposta(404, { codigo: "ORDEM_NAO_ENCONTRADA" }).fonte.baseProducao(ID, TOKEN)).toBeNull();
    for (const status of [401, 403] as const) {
      const e = await comResposta(status, { codigo: "x" }).fonte.baseProducao(ID, TOKEN).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(FonteRecusou);
      expect((e as FonteRecusou).status).toBe(status);
    }
    await expect(comResposta(500, {}).fonte.baseProducao(ID, TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
    await expect(comResposta(200, { ...BASE_OK, projeto: { ...BASE_OK.projeto, modules: "x" } }).fonte.baseProducao(ID, TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
    await expect(comResposta(200, { ...BASE_OK, projeto: { ...BASE_OK.projeto, settings: { sheetL: "2750" } } }).fonte.baseProducao(ID, TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
  });
});

describe("identidade da empresa na proposta (F3.4b, SPEC-007 R26)", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const PNG_B64 = PNG.toString("base64");
  const completa = (extra: Partial<EmpresaLida["perfil"]> = {}): EmpresaLida => ({
    perfil: { nome: "Marcenaria Pinho & Filhos", documento: "11222333000181", telefone: "(11) 3333-4444", email: "contato@pinho.com.br", endereco: "Rua das Acácias, 100 — Campinas/SP", cor: "#1A5C3B", ...extra },
    temLogo: true, avisos: [],
  });
  const limpar = () => { empresaSimulada = null; logoSimulada = null; };
  const semEmpresa = async (tipo: string) => { limpar(); return baixar(tipo, {}, ["dono"]); };
  afterAll(limpar);

  /** Mesma empresa, agora numa versão de orçamento emitida (origem orcamentoId). */
  const ORC_ID = "7b0c1d2e-3f40-4a5b-8c6d-7e8f90a1b9f9";
  async function baixarOrc(tipo = "proposta") {
    return app.inject({ method: "GET", url: `/v1/exportacoes/${tipo}?orcamentoId=${ORC_ID}`, headers: { authorization: await assinar(["dono"]) } });
  }
  function emitirParaEmpresa() {
    const { rev, projeto } = projetos.get("cozinha-1")!;
    const c = congelarOrcamento(projeto, rev, catalogoEfetivo([]), Date.parse("2026-10-01T13:00:00Z"));
    if (!c.ok) throw new Error("emissão falhou");
    orcamentos.set(ORC_ID, { id: ORC_ID, projetoId: "cozinha-1", versao: 3, projetoRev: rev, status: "emitido", hash: c.hash, snapshot: c.snapshot });
    return c;
  }

  it("empresa completa: logo embutida (data URI), nome, CNPJ formatado, telefone, e-mail, endereço e cor principal", async () => {
    empresaSimulada = completa();
    logoSimulada = { tipo: "image/png", bytes: PNG };
    try {
      const r = await baixar("proposta", {}, ["dono"]);
      expect(r.statusCode).toBe(200);
      expect(r.body).toContain(`<img src="data:image/png;base64,${PNG_B64}" alt="Logo de Marcenaria Pinho &amp; Filhos">`);
      expect(r.body).toContain('<b class="emp">Marcenaria Pinho &amp; Filhos</b>');
      expect(r.body).toContain("CNPJ 11.222.333/0001-81");
      expect(r.body).toContain("(11) 3333-4444");
      expect(r.body).toContain("contato@pinho.com.br");
      expect(r.body).toContain("Rua das Acácias, 100 — Campinas/SP");
      expect(r.body).toContain("border-bottom:4px solid #1A5C3B");
      expect(r.body).toContain("h2{border-bottom-color:#1A5C3B}");
      expect(r.body).toContain("<div>Marcenaria Pinho &amp; Filhos</div><div>Maria Silva</div>");   // assinatura da empresa
      // Continua a proposta de sempre: cliente, itens e total.
      expect(r.body).toContain("Maria Silva");
      expect((r.body.match(/<tr><td>/g) ?? []).length).toBe(4);
      // A CSP continua bloqueando scripts e rede; só imagem embutida (data:) é permitida.
      expect(r.headers["content-security-policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox allow-modals");
    } finally { limpar(); }
  });

  it("CPF 000.000.000-00 e CNPJ 00.000.000/0000-00; documento fora de 11/14 dígitos não aparece", async () => {
    expect(formatarDocumento("52998224725")).toBe("CPF 529.982.247-25");
    expect(formatarDocumento("11222333000181")).toBe("CNPJ 11.222.333/0001-81");
    for (const ruim of ["123", "1122233300018x", "<b>", "", null]) expect(formatarDocumento(ruim)).toBeNull();
    empresaSimulada = completa({ documento: "52998224725" });
    try { expect((await baixar("proposta", {}, ["dono"])).body).toContain("CPF 529.982.247-25"); } finally { limpar(); }
  });

  it("sem cor: cabeçalho com o amarelo da proposta padrão e títulos como antes; sem logo: sem <img>", async () => {
    empresaSimulada = { ...completa({ cor: null }), temLogo: false };
    try {
      const r = await baixar("proposta", {}, ["dono"]);
      expect(r.body).toContain("border-bottom:4px solid #F2B705");
      expect(r.body).not.toContain("h1{color:");
      expect(r.body).not.toContain("<img");
    } finally { limpar(); }
  });

  it("a logo só é buscada quando o perfil diz que há uma", async () => {
    empresaSimulada = { ...completa(), temLogo: false };
    logoSimulada = { tipo: "image/png", bytes: PNG };
    const antes = leiturasEmpresa.logo;
    try {
      expect((await baixar("proposta", {}, ["dono"])).body).not.toContain("<img");
      expect(leiturasEmpresa.logo).toBe(antes);
    } finally { limpar(); }
  });

  it("nome com <script> e aspas, e demais campos hostis: escapados em texto e em atributo (as duas origens)", async () => {
    empresaSimulada = completa({
      nome: '<script>alert(1)</script>"><img src=x onerror=alert(2)>', email: '"><svg onload=alert(3)>@x.com',
      telefone: "<b>1</b>", endereco: "<style>*{display:none}</style>",
    });
    logoSimulada = { tipo: "image/png", bytes: PNG };
    emitirParaEmpresa();
    try {
      for (const r of [await baixar("proposta", {}, ["dono"]), await baixarOrc()]) {
        expect(r.statusCode).toBe(200);
        expect(r.body).not.toMatch(/<script/i);
        expect(r.body).not.toContain("<img src=x");
        expect(r.body).not.toContain("<svg");
        expect(r.body).not.toContain("<b>1</b>");
        expect(r.body).not.toContain("<style>*{");
        expect(r.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;&quot;&gt;&lt;img src=x onerror=alert(2)&gt;");
        expect(r.body).toContain('alt="Logo de &lt;script&gt;alert(1)&lt;/script&gt;&quot;&gt;&lt;img src=x onerror=alert(2)&gt;"');   // atributo: aspas viram &quot;
        expect(r.headers["content-security-policy"]).toContain("default-src 'none'");
        expect(r.headers["content-security-policy"]).toContain("sandbox");
      }
    } finally { limpar(); orcamentos.delete(ORC_ID); }
  });

  it("cor maliciosa é ignorada: nada entra no CSS e o resto da identidade sai", async () => {
    for (const cor of ["red;}body{display:none", "#12345", "#1234567", "#GGGGGG", "#1A5C3B;}body{display:none", "#1A5C3B\n", "url(x)"]) {
      empresaSimulada = completa({ cor });
      logoSimulada = { tipo: "image/png", bytes: PNG };
      try {
        const r = await baixar("proposta", {}, ["dono"]);
        expect(r.statusCode).toBe(200);
        expect(r.body).not.toContain("body{display:none");
        expect(r.body).not.toContain("red;");
        expect(r.body).not.toContain("url(x)");
        expect(r.body).not.toContain("h1{color:");
        expect(r.body).toContain("border-bottom:4px solid #F2B705");   // fallback
        expect(r.body).toContain("CNPJ 11.222.333/0001-81");
      } finally { limpar(); }
    }
  });

  it("logo com tipo fora da lista (SVG, GIF, texto) ou base64 inválido é ignorada; o resto da identidade sai", async () => {
    empresaSimulada = completa();
    try {
      for (const tipo of ["image/svg+xml", "image/gif", 'image/png" onerror="x', "text/html"]) {
        logoSimulada = { tipo, bytes: PNG };
        const r = await baixar("proposta", {}, ["dono"]);
        expect(r.statusCode).toBe(200);
        expect(r.body).not.toContain("<img");
        expect(r.body).not.toContain("data:");
        expect(r.body).toContain("Marcenaria Pinho &amp; Filhos");
      }
    } finally { limpar(); }
    // Direto no exportador: base64 com caracteres fora do alfabeto também não entra.
    const { projeto } = projetos.get("cozinha-1")!;
    const ctx: Contexto = {
      projeto, rev: 42, resultado: consolidar(projeto), appUrl: APP_URL, item: (ref) => buscarItem(CATALOGO_BASE, ref),
      empresa: { nome: "X", documento: null, telefone: null, email: null, endereco: null, cor: null, logo: { tipo: "image/png", base64: 'AAAA"onerror="x' } },
    };
    expect(exportarProposta(ctx, new Date("2026-11-09T15:00:00Z")).conteudo).not.toContain("<img");
  });

  it("empresa indisponível (erro ou null): proposta sai ok, igual à de sempre, e o aviso é registrado só na falha", async () => {
    const avisos: { obj: object; msg: string }[] = [];
    const gerar = criarServicoExportacao({ fonte, appUrl: APP_URL, agora: () => new Date("2026-11-09T15:00:00Z") });
    const pedido = {
      projetoId: "cozinha-1", rev: 42, tipo: "proposta" as const, authorization: "Bearer t",
      identidade: { tenant: ORG, sujeito: "u1", papeis: ["dono"] } as Identidade,
      log: { warn: (obj: object, msg: string) => { avisos.push({ obj, msg }); } },
    };

    limpar();
    const referencia = await gerar(pedido);
    expect(referencia.ok).toBe(true);
    expect(avisos).toHaveLength(0);   // sem empresa (null) não é falha: nada a avisar

    empresaSimulada = new Error("projeto-svc respondeu 500");
    const falhou = await gerar(pedido);
    expect(falhou.ok).toBe(true);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.msg).toContain("empresa.indisponivel");
    expect(JSON.stringify(avisos[0]!.obj)).toContain("respondeu 500");
    if (referencia.ok && falhou.ok) expect(falhou.arquivo.conteudo).toBe(referencia.arquivo.conteudo);

    // Logo falhando: a empresa sai, a logo não, e há aviso próprio.
    empresaSimulada = completa();
    logoSimulada = new Error("logo respondeu 500");
    const semLogo = await gerar(pedido);
    expect(semLogo.ok).toBe(true);
    expect(avisos.at(-1)!.msg).toContain("empresa.logo_indisponivel");
    if (semLogo.ok) {
      expect(semLogo.arquivo.conteudo).toContain("CNPJ 11.222.333/0001-81");
      expect(semLogo.arquivo.conteudo).not.toContain("<img");
    }

    // Campos descartados pelo adaptador (cor inválida etc.) também viram aviso, e a proposta sai.
    empresaSimulada = { ...completa({ cor: null }), temLogo: false, avisos: ["cor fora do formato #RRGGBB"] };
    expect((await gerar(pedido)).ok).toBe(true);
    expect(avisos.at(-1)!.msg).toContain("empresa.campos_descartados");
    limpar();
  });

  it("pela rota, com projeto-svc falhando na empresa (500 ou 404): 200 sem identidade, igual à saída sem empresa", async () => {
    const sem = await semEmpresa("proposta");
    emitirParaEmpresa();
    const semOrc = await baixarOrc();
    try {
      for (const falha of [new FonteIndisponivel("empresa respondeu 500"), new FonteIndisponivel("projeto-svc inacessível: fetch failed")]) {
        empresaSimulada = falha;
        const r = await baixar("proposta", {}, ["dono"]);
        expect(r.statusCode).toBe(200);
        expect(r.body).not.toContain('class="id"');
        expect(sha(r.body)).toBe(sha(sem.body));
        const o = await baixarOrc();
        expect(o.statusCode).toBe(200);
        expect(sha(o.body)).toBe(sha(semOrc.body));
      }
      limpar();   // 404 do adaptador = null
      expect(sha((await baixar("proposta", {}, ["dono"])).body)).toBe(sha(sem.body));
    } finally { limpar(); orcamentos.delete(ORC_ID); }
  });

  it("sem empresa, ou com empresa sem nada preenchido: saída idêntica à anterior (sem cabeçalho nem CSS novo)", async () => {
    const sem = await semEmpresa("proposta");
    expect(sem.body).not.toContain('class="id"');
    expect(sem.body).not.toContain("<header");
    expect(sem.body).toContain("<div>Marcenaria</div>");
    empresaSimulada = { perfil: { nome: "", documento: null, telefone: null, email: null, endereco: null, cor: null }, temLogo: false, avisos: [] };
    try {
      expect(sha((await baixar("proposta", {}, ["dono"])).body)).toBe(sha(sem.body));
    } finally { limpar(); }
  });

  it("versão emitida: identidade do perfil ATUAL; preços e condições só da foto", async () => {
    const c = emitirParaEmpresa();
    try {
      limpar();
      const antes = await baixarOrc();
      expect(antes.statusCode).toBe(200);
      expect(antes.body).not.toContain('class="id"');
      empresaSimulada = completa({ nome: "Nome Novo Ltda" });
      logoSimulada = { tipo: "image/png", bytes: PNG };
      const depois = await baixarOrc();
      expect(depois.statusCode).toBe(200);
      expect(depois.body).toContain("Nome Novo Ltda");
      expect(depois.body).toContain(`data:image/png;base64,${PNG_B64}`);
      expect(depois.body).toContain("CNPJ 11.222.333/0001-81");
      expect(depois.body).toContain("Orçamento v3 · Emitida em 01/10/2026");
      expect(depois.body).toContain(`<p class="tot">${brl(c.snapshot.resultado.total / 100)}</p>`);
      // Tirando só o bloco de identidade (cabeçalho, CSS e assinatura), é a mesma proposta de antes.
      const semBloco = depois.body
        .replace(/<header class="id">[\s\S]*?<\/header>/, "")
        .replace("<div>Nome Novo Ltda</div>", "<div>Marcenaria</div>")
        .replace(/\.id\{[\s\S]*?print-color-adjust:exact\}\}(?=<\/style>)/, "");
      expect(semBloco).toBe(antes.body);
    } finally { limpar(); orcamentos.delete(ORC_ID); }
  });

  it("WhatsApp: assina com o nome da empresa (sem ler a imagem); sem empresa, igual a antes", async () => {
    const sem = await semEmpresa("whatsapp");
    empresaSimulada = completa({ nome: "Pinho  &\nFilhos" });
    logoSimulada = { tipo: "image/png", bytes: PNG };
    const antes = leiturasEmpresa.logo;
    try {
      const r = await baixar("whatsapp", {}, ["dono"]);
      expect(r.statusCode).toBe(200);
      expect(r.body).toBe(`${sem.body}\n— Pinho & Filhos`);
      expect(leiturasEmpresa.logo).toBe(antes);
    } finally { limpar(); }
  });

  it("arquivos de produção não consultam a empresa", async () => {
    empresaSimulada = completa();
    const antes = leiturasEmpresa.empresa;
    try {
      for (const tipo of ["csv", "dxf", "etiquetas"]) expect((await baixar(tipo, {}, ["producao"])).statusCode).toBe(200);
      expect(leiturasEmpresa.empresa).toBe(antes);
    } finally { limpar(); }
  });
});

describe("adaptador do projeto-svc: empresa e logo (F3.4b)", () => {
  const TOKEN = "Bearer abc";
  const PERFIL = { nome: "Pinho", razaoSocial: null, documento: "11222333000181", telefone: "(11) 3333-4444", email: "a@b.com", endereco: "Rua A", cor: "#1A5C3B" };
  const LOGO = { tipo: "image/png", bytes: 68, largura: 1, altura: 1, hash: "a".repeat(64) };
  const EMPRESA = { perfil: PERFIL, configComercial: {}, logo: LOGO, atualizadaEm: null };
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const servidor = (resposta: (url: string) => Response) => {
    const pedidos: { url: string; authorization: string | null }[] = [];
    const f = (async (url: string | URL, init?: RequestInit) => {
      pedidos.push({ url: String(url), authorization: new Headers(init?.headers).get("authorization") });
      return resposta(String(url));
    }) as typeof fetch;
    return { fonte: criarFonteProjetoSvc("http://projeto-svc", f), pedidos };
  };
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
  const empresaCom = (perfil: Record<string, unknown>, logo: unknown = LOGO) => json({ ...EMPRESA, perfil: { ...PERFIL, ...perfil }, logo });

  it("chama /v1/empresa e /v1/empresa/logo repassando o Authorization e devolve só o necessário", async () => {
    const { fonte: fo, pedidos } = servidor((u) => u.endsWith("/logo") ? new Response(PNG, { status: 200, headers: { "content-type": "image/png" } }) : json(EMPRESA));
    expect(await fo.empresa(TOKEN)).toEqual({
      perfil: { nome: "Pinho", documento: "11222333000181", telefone: "(11) 3333-4444", email: "a@b.com", endereco: "Rua A", cor: "#1A5C3B" },
      temLogo: true, avisos: [],
    });
    const logo = await fo.logoEmpresa(TOKEN);
    expect(logo?.tipo).toBe("image/png");
    expect([...logo!.bytes]).toEqual([...PNG]);
    expect(pedidos).toEqual([
      { url: "http://projeto-svc/v1/empresa", authorization: TOKEN },
      { url: "http://projeto-svc/v1/empresa/logo", authorization: TOKEN },
    ]);
  });

  it("empresa sem perfil salvo (nome vazio, campos null, sem logo) é lida sem avisos", async () => {
    const { fonte: fo } = servidor(() => json({ perfil: { nome: "" }, configComercial: {}, logo: null, atualizadaEm: null }));
    expect(await fo.empresa(TOKEN)).toEqual({
      perfil: { nome: "", documento: null, telefone: null, email: null, endereco: null, cor: null }, temLogo: false, avisos: [],
    });
  });

  it("404 → null; 401/403/500 e corpo fora do formato → FonteIndisponivel (a proposta sai sem identidade)", async () => {
    expect(await servidor(() => json({ codigo: "x" }, 404)).fonte.empresa(TOKEN)).toBeNull();
    expect(await servidor(() => json({ codigo: "x" }, 404)).fonte.logoEmpresa(TOKEN)).toBeNull();
    for (const status of [401, 403, 500]) {
      await expect(servidor(() => json({ codigo: "x" }, status)).fonte.empresa(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
      await expect(servidor(() => json({ codigo: "x" }, status)).fonte.logoEmpresa(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
    }
    const ruins = [{}, { perfil: null }, { perfil: {} }, { perfil: { nome: 7 } }, { perfil: { nome: "x".repeat(81) } }, { perfil: { nome: "A", telefone: 5 } }, { perfil: { nome: "A", endereco: "x".repeat(201) } }, "texto", null];
    for (const ruim of ruins) {
      await expect(servidor(() => json(ruim)).fonte.empresa(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
    }
    await expect(servidor(() => new Response("não é json", { status: 200 })).fonte.empresa(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
    const caido = criarFonteProjetoSvc("http://projeto-svc", (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch);
    await expect(caido.empresa(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
    await expect(caido.logoEmpresa(TOKEN)).rejects.toBeInstanceOf(FonteIndisponivel);
  });

  it("cor, documento e logo fora do formato são descartados com aviso; o resto do perfil segue", async () => {
    const r = await servidor(() => empresaCom({ cor: "red;}body{display:none", documento: "12345" }, { ...LOGO, tipo: "image/svg+xml" })).fonte.empresa(TOKEN);
    expect(r!.perfil).toMatchObject({ nome: "Pinho", cor: null, documento: null, telefone: "(11) 3333-4444" });
    expect(r!.temLogo).toBe(false);
    expect(r!.avisos).toHaveLength(3);
    for (const logo of [{ ...LOGO, bytes: 262145 }, { ...LOGO, bytes: "68" }, { ...LOGO, tipo: "image/gif" }, "logo"]) {
      expect((await servidor(() => empresaCom({}, logo)).fonte.empresa(TOKEN))!.temLogo).toBe(false);
    }
    expect((await servidor(() => empresaCom({}, { ...LOGO, bytes: 262144 })).fonte.empresa(TOKEN))!.temLogo).toBe(true);
  });

  it("logo: tipo fora da lista, vazia ou acima de 256 KB → FonteIndisponivel; webp e jpeg passam", async () => {
    const logo = (tipo: string | null, corpo: Uint8Array) => servidor(() => new Response(corpo, { status: 200, headers: tipo ? { "content-type": tipo } : {} })).fonte.logoEmpresa(TOKEN);
    for (const tipo of ["image/svg+xml", "image/gif", "text/html"]) await expect(logo(tipo, PNG)).rejects.toBeInstanceOf(FonteIndisponivel);
    await expect(logo("image/png", new Uint8Array(0))).rejects.toBeInstanceOf(FonteIndisponivel);
    await expect(logo("image/png", new Uint8Array(262145))).rejects.toBeInstanceOf(FonteIndisponivel);
    expect((await logo("image/png", new Uint8Array(262144)))!.bytes).toHaveLength(262144);
    expect((await logo("image/webp", PNG))!.tipo).toBe("image/webp");
    expect((await logo("image/jpeg; charset=binary", PNG))!.tipo).toBe("image/jpeg");
  });
});
