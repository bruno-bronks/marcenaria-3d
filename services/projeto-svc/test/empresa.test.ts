// F3.4b — perfil da empresa, configuração comercial padrão e logo (SPEC-007 R24–R26, contrato 1.8.0) com Postgres real.
import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import pgLib from "pg";
import { CONFIG_PADRAO, criarModulo, normalizarProjeto } from "@esquadro/core";
import { autenticadorOidc, tenantDaOrganizacao } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioProjetos } from "../src/adapters/out/db/repositorio-projetos";
import { criarRepositorioCatalogo } from "../src/modulos/catalogo/repositorio";
import { criarRepositorioComercial } from "../src/modulos/comercial/repositorio";
import { criarRepositorioLinkPublico } from "../src/modulos/comercial/link-publico";
import { criarRepositorioEmpresa } from "../src/modulos/empresa/repositorio";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
let pool: pgLib.Pool;
let app: FastifyInstance;
let token: (org: string, papeis?: string[]) => Promise<string>;
let tokenDeOutraChave: string;
let seq = 600;
/** Cada teste na sua empresa: nada depende da ordem. */
const novaOrg = () => `3988560000000${String(++seq).padStart(5, "0")}`;

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  const assinar = (org: string, papeis: string[], chave: webcrypto.CryptoKey) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": org,
    [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [org]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(`u-${org}`).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m")
    .sign(chave).then((t) => `Bearer ${t}`);
  token = (org, papeis = ["dono"]) => assinar(org, papeis, par.privateKey as webcrypto.CryptoKey);
  tokenDeOutraChave = await assinar("398856000000099999", ["dono"], (await generateKeyPair("RS256")).privateKey as webcrypto.CryptoKey);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO });
  app = criarApp({
    config, verificacoes: [],
    projetos: criarRepositorioProjetos(pool), catalogo: criarRepositorioCatalogo(pool),
    comercial: criarRepositorioComercial(pool), linkPublico: criarRepositorioLinkPublico(pool), empresa: criarRepositorioEmpresa(pool),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

// ---------- imagens mínimas (só o cabeçalho que o servidor lê) ----------
const txt = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be16 = (n: number) => [(n >> 8) & 255, n & 255];
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const png = (w: number, h: number, total = 0) => {
  const b = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...txt("IHDR"), ...be32(w), ...be32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0]);
  return total > b.length ? Buffer.concat([b, Buffer.alloc(total - b.length)]) : b;
};
const jpeg = (w: number, h: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...be16(16), ...txt("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
  0xff, 0xc0, ...be16(17), 8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
const webp = (w: number, h: number) => {
  const dados = [0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h), 0, 0];
  return Buffer.from([...txt("RIFF"), ...le32(12 + dados.length), ...txt("WEBP"), ...txt("VP8 "), ...le32(dados.length), ...dados]);
};
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(document.cookie)</script></svg>');
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const pedir = async (org: string | null, method: "GET" | "PUT" | "DELETE", url: string, opts: { payload?: unknown; papeis?: string[]; headers?: Record<string, string> } = {}) =>
  app.inject({ method, url, headers: { ...(org ? { authorization: await token(org, opts.papeis) } : {}), ...opts.headers }, ...(opts.payload !== undefined ? { payload: opts.payload as object } : {}) });
const enviarLogo = (org: string, corpo: Buffer, tipo: string, papeis?: string[]) =>
  pedir(org, "PUT", "/v1/empresa/logo", { payload: corpo, papeis, headers: { "content-type": tipo } });
const salvarPerfil = (org: string, perfil: object, papeis?: string[]) => pedir(org, "PUT", "/v1/empresa", { payload: perfil, papeis });
const codigo = (r: { json: () => { codigo?: string } }) => r.json().codigo;

const PERFIL = {
  nome: "Marcenaria Bronks", razaoSocial: "Bronks Móveis Planejados Ltda", documento: "11222333000181", telefone: "(11) 3333-4444",
  email: "contato@bronks.com.br", endereco: "Rua das Oficinas, 10 — São Paulo/SP", cor: "#1d4ed8",
};

describe("leitura sem perfil salvo", () => {
  it("devolve o padrão: nome vazio, configuração do sistema, sem logo e sem data", async () => {
    const r = await pedir(novaOrg(), "GET", "/v1/empresa");
    expect(r.statusCode).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.json()).toEqual({
      perfil: { nome: "", razaoSocial: null, documento: null, telefone: null, email: null, endereco: null, cor: null },
      configComercial: { ...CONFIG_PADRAO }, logo: null, atualizadaEm: null,
    });
  });

  it("sem login: 401; token assinado por outra chave: 401", async () => {
    const r = await pedir(null, "GET", "/v1/empresa");
    expect(r.statusCode).toBe(401);
    expect(r.headers["www-authenticate"]).toContain("Bearer");
    expect((await app.inject({ method: "GET", url: "/v1/empresa", headers: { authorization: tokenDeOutraChave } })).statusCode).toBe(401);
    expect((await app.inject({ method: "PUT", url: "/v1/empresa", headers: { authorization: tokenDeOutraChave }, payload: PERFIL })).statusCode).toBe(401);
  });

  it("token sem nenhum papel do projeto: 403", async () => {
    expect((await pedir(novaOrg(), "GET", "/v1/empresa", { papeis: [] })).statusCode).toBe(403);
  });
});

describe("perfil", () => {
  it("o dono salva e lê; textos aparados, vazio vira null, documento formatado vira só dígitos, cor em minúsculas", async () => {
    const org = novaOrg();
    const r = await salvarPerfil(org, { ...PERFIL, nome: "  Marcenaria Bronks  ", documento: "11.222.333/0001-81", cor: "#1D4ED8", telefone: "   ", endereco: "" });
    expect(r.statusCode, r.body).toBe(200);
    const esperado = { ...PERFIL, telefone: null, endereco: null };
    expect(r.json().perfil).toEqual(esperado);
    expect(r.json().configComercial).toEqual({ ...CONFIG_PADRAO });
    expect(new Date(r.json().atualizadaEm).getTime()).toBeGreaterThan(0);
    const g = await pedir(org, "GET", "/v1/empresa");
    expect(g.json().perfil).toEqual(esperado);
  });

  it("PUT substitui o perfil: campo omitido passa a null", async () => {
    const org = novaOrg();
    await salvarPerfil(org, PERFIL);
    const r = await salvarPerfil(org, { nome: "Só o nome" });
    expect(r.json().perfil).toEqual({ nome: "Só o nome", razaoSocial: null, documento: null, telefone: null, email: null, endereco: null, cor: null });
  });

  it("campo fora do contrato (ex.: outro tenant) é descartado, não gravado (o validador do app remove extras)", async () => {
    const org = novaOrg(), outra = novaOrg();
    const r = await salvarPerfil(org, { nome: "Minha", tenant_id: tenantDaOrganizacao(outra), tenant: tenantDaOrganizacao(outra), logo: "x" });
    expect(r.statusCode).toBe(200);
    expect(Object.keys(r.json().perfil).sort()).toEqual(["cor", "documento", "email", "endereco", "nome", "razaoSocial", "telefone"]);
    expect(r.json().logo).toBeNull();
    expect((await pedir(outra, "GET", "/v1/empresa")).json().atualizadaEm).toBeNull();
  });

  it.each([
    ["52998224725", "CPF"], ["111.444.777-35", "CPF formatado"], ["11222333000181", "CNPJ"], ["06.990.590/0001-23", "CNPJ formatado"],
  ])("documento válido: %s (%s)", async (documento) => {
    const r = await salvarPerfil(novaOrg(), { nome: "Empresa", documento });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().perfil.documento).toBe(documento.replace(/\D/g, ""));
  });

  it.each(["52998224724", "11222333000182", "00000000000", "11111111111111"])("documento com dígito errado ou repetido: %s → EMPRESA_DOCUMENTO_INVALIDO", async (documento) => {
    const org = novaOrg();
    const r = await salvarPerfil(org, { nome: "Empresa", documento });
    expect(r.statusCode).toBe(422);
    expect(r.headers["content-type"]).toContain("application/problem+json");
    expect(codigo(r)).toBe("EMPRESA_DOCUMENTO_INVALIDO");
    expect((await pedir(org, "GET", "/v1/empresa")).json().atualizadaEm).toBeNull();   // nada gravado
  });

  it.each(["123", "5299822472a", "529982247250"])("documento fora do formato: %s → REQUISICAO_INVALIDA", async (documento) => {
    const r = await salvarPerfil(novaOrg(), { nome: "Empresa", documento });
    expect(r.statusCode).toBe(422);
    expect(codigo(r)).toBe("REQUISICAO_INVALIDA");
  });

  it.each(["#ffffff", "#facc15", "#777777"])("cor sem contraste com branco: %s → EMPRESA_COR_SEM_CONTRASTE", async (cor) => {
    const r = await salvarPerfil(novaOrg(), { nome: "Empresa", cor });
    expect(r.statusCode).toBe(422);
    expect(codigo(r)).toBe("EMPRESA_COR_SEM_CONTRASTE");
    expect(r.json().detail).toContain("4,5:1");
  });

  it("cor no limite (#767676, 4,54:1) é aceita", async () => {
    expect((await salvarPerfil(novaOrg(), { nome: "Empresa", cor: "#767676" })).json().perfil.cor).toBe("#767676");
  });

  it.each<[string, object]>([
    ["sem nome", { telefone: "1" }], ["nome só com espaços", { nome: "   " }], ["nome longo", { nome: "x".repeat(81) }],
    ["e-mail inválido", { nome: "E", email: "nao-e-email" }], ["cor fora do formato", { nome: "E", cor: "azul" }], ["cor curta", { nome: "E", cor: "#fff" }],
    ["endereço longo", { nome: "E", endereco: "x".repeat(201) }], ["razão social longa", { nome: "E", razaoSocial: "x".repeat(121) }],
    ["telefone longo", { nome: "E", telefone: "1".repeat(31) }],
  ])("%s → 422 REQUISICAO_INVALIDA", async (_nome, corpo) => {
    const r = await salvarPerfil(novaOrg(), corpo);
    expect(r.statusCode).toBe(422);
    expect(codigo(r)).toBe("REQUISICAO_INVALIDA");
  });

  it("corpo que não é objeto → 422", async () => {
    expect((await salvarPerfil(novaOrg(), ["nome"])).statusCode).toBe(422);
  });

  it("texto com marcação é guardado como texto (a página escapa na exibição)", async () => {
    const r = await salvarPerfil(novaOrg(), { nome: "<img src=x onerror=alert(1)>" });
    expect(r.statusCode).toBe(200);
    expect(r.json().perfil.nome).toBe("<img src=x onerror=alert(1)>");
    expect(r.headers["content-type"]).toContain("application/json");
  });
});

describe("papéis: todos leem, só o dono altera", () => {
  it.each(["projetista", "producao", "leitura"])("%s lê e recebe 403 em todas as escritas", async (papel) => {
    const org = novaOrg();
    await salvarPerfil(org, PERFIL);
    await enviarLogo(org, png(10, 10), "image/png");
    const papeis = [papel];
    expect((await pedir(org, "GET", "/v1/empresa", { papeis })).json().perfil.nome).toBe(PERFIL.nome);
    expect((await pedir(org, "GET", "/v1/empresa/logo", { papeis })).statusCode).toBe(200);
    for (const r of [
      await salvarPerfil(org, { nome: "Tomado" }, papeis),
      await pedir(org, "PUT", "/v1/empresa/config-comercial", { payload: { margem: 1 }, papeis }),
      await enviarLogo(org, jpeg(5, 5), "image/jpeg", papeis),
      await pedir(org, "DELETE", "/v1/empresa/logo", { papeis }),
    ]) {
      expect(r.statusCode).toBe(403);
      expect(codigo(r)).toBe("SEM_PERMISSAO");
    }
    const e = (await pedir(org, "GET", "/v1/empresa")).json();
    expect(e.perfil.nome).toBe(PERFIL.nome);
    expect(e.configComercial.margem).toBe(CONFIG_PADRAO.margem);
    expect(e.logo.tipo).toBe("image/png");
  });

  it("o 403 vem antes de ler o corpo: upload gigante de quem não é dono não chega ao 413", async () => {
    const r = await enviarLogo(novaOrg(), png(10, 10, 600 * 1024), "image/png", ["projetista"]);
    expect(r.statusCode).toBe(403);
  });

  it("dono com outros papéis também altera", async () => {
    expect((await salvarPerfil(novaOrg(), { nome: "Ok" }, ["projetista", "dono"])).statusCode).toBe(200);
  });
});

describe("configuração comercial padrão", () => {
  it("salva e completa o que faltar com o padrão do sistema; o perfil não muda", async () => {
    const org = novaOrg();
    await salvarPerfil(org, PERFIL);
    const r = await pedir(org, "PUT", "/v1/empresa/config-comercial", { payload: { margem: 42, impostos: 8, moM2: 155.5, chargeMode: "area", parcelas: 12 } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().configComercial).toEqual({ ...CONFIG_PADRAO, margem: 42, impostos: 8, moM2: 155.5, chargeMode: "area", parcelas: 12 });
    expect(r.json().perfil).toEqual(PERFIL);
    // e salvar o perfil depois não apaga a configuração
    await salvarPerfil(org, { ...PERFIL, nome: "Novo nome" });
    expect((await pedir(org, "GET", "/v1/empresa")).json().configComercial.margem).toBe(42);
  });

  it("configuração sem perfil: nome continua vazio", async () => {
    const r = await pedir(novaOrg(), "PUT", "/v1/empresa/config-comercial", { payload: { garantia: 24 } });
    expect(r.json().perfil.nome).toBe("");
    expect(r.json().configComercial.garantia).toBe(24);
  });

  it.each<[string, object]>([
    ["impostos acima de 100", { impostos: 101 }], ["margem negativa", { margem: -1 }], ["desconto acima de 100", { descontoVista: 120 }],
    ["zero parcelas", { parcelas: 0 }], ["parcelas fracionadas", { parcelas: 1.5 }], ["modo de cobrança desconhecido", { chargeMode: "metro" }],
    ["chapa minúscula", { sheetL: 10 }], ["validade zero", { validade: 0 }], ["frete negativo", { frete: -5 }], ["texto no lugar de número", { margem: "muita" }],
  ])("%s → 422", async (_nome, corpo) => {
    const org = novaOrg();
    const r = await pedir(org, "PUT", "/v1/empresa/config-comercial", { payload: corpo });
    expect(r.statusCode).toBe(422);
    expect(codigo(r)).toBe("REQUISICAO_INVALIDA");
    expect((await pedir(org, "GET", "/v1/empresa")).json().atualizadaEm).toBeNull();
  });

  it("corrida: perfil, configuração e logo salvos em paralelo numa empresa nova — nenhum apaga o outro", async () => {
    const org = novaOrg();
    const rs = await Promise.all([
      salvarPerfil(org, PERFIL),
      pedir(org, "PUT", "/v1/empresa/config-comercial", { payload: { margem: 50 } }),
      enviarLogo(org, png(64, 32), "image/png"),
    ]);
    for (const r of rs) expect(r.statusCode, r.body).toBe(200);
    const e = (await pedir(org, "GET", "/v1/empresa")).json();
    expect(e.perfil.nome).toBe(PERFIL.nome);
    expect(e.configComercial.margem).toBe(50);
    expect(e.logo).toMatchObject({ tipo: "image/png", largura: 64, altura: 32 });
  });
});

describe("logo", () => {
  it.each<[string, Buffer, string, number, number]>([
    ["PNG", png(300, 120), "image/png", 300, 120],
    ["JPEG", jpeg(1024, 512), "image/jpeg", 1024, 512],
    ["WebP", webp(200, 200), "image/webp", 200, 200],
  ])("%s válido: salva, informa tamanho e hash, e serve com cabeçalhos seguros", async (_n, corpo, tipo, largura, altura) => {
    const org = novaOrg();
    const r = await enviarLogo(org, corpo, `${tipo}; charset=binary`);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().logo).toEqual({ tipo, bytes: corpo.length, largura, altura, hash: sha(corpo) });
    expect(r.headers["cache-control"]).toBe("no-store");

    const g = await pedir(org, "GET", "/v1/empresa/logo");
    expect(g.statusCode).toBe(200);
    expect(g.rawPayload.equals(corpo)).toBe(true);
    expect(g.headers["content-type"]).toBe(tipo);
    expect(g.headers["x-content-type-options"]).toBe("nosniff");
    expect(g.headers["content-security-policy"]).toBe("default-src 'none'");
    expect(g.headers["cache-control"]).toBe("private, max-age=300");
    expect(g.headers.etag).toBe(`"${sha(corpo)}"`);

    for (const inm of [`"${sha(corpo)}"`, `W/"${sha(corpo)}"`, `"outro", "${sha(corpo)}"`]) {
      const n = await pedir(org, "GET", "/v1/empresa/logo", { headers: { "if-none-match": inm } });
      expect(n.statusCode, inm).toBe(304);
      expect(n.rawPayload.length).toBe(0);
      expect(n.headers.etag).toBe(`"${sha(corpo)}"`);
      expect(n.headers["cache-control"]).toBe("private, max-age=300");
    }
    expect((await pedir(org, "GET", "/v1/empresa/logo", { headers: { "if-none-match": '"velho"' } })).statusCode).toBe(200);
  });

  it("sem logo: 404 sem cache", async () => {
    const r = await pedir(novaOrg(), "GET", "/v1/empresa/logo");
    expect(r.statusCode).toBe(404);
    expect(codigo(r)).toBe("EMPRESA_LOGO_NAO_ENCONTRADA");
    expect(r.headers["cache-control"]).toBe("no-store");
  });

  it("trocar a logo troca o hash (o editor usa ?v=hash)", async () => {
    const org = novaOrg();
    const a = (await enviarLogo(org, png(10, 10), "image/png")).json().logo.hash;
    const b = (await enviarLogo(org, webp(20, 20), "image/webp")).json().logo.hash;
    expect(a).not.toBe(b);
    const g = await pedir(org, "GET", `/v1/empresa/logo?v=${b}`);
    expect(g.headers["content-type"]).toBe("image/webp");
  });

  it.each<[string, Buffer, string | undefined]>([
    ["SVG com script", SVG, "image/svg+xml"],
    ["SVG declarado como XML", SVG, "application/xml"],
    ["GIF", Buffer.from("GIF89a\x0a\x00\x0a\x00"), "image/gif"],
    ["JSON", Buffer.from('{"a":1}'), "application/json"],
    ["HTML", Buffer.from("<script>alert(1)</script>"), "text/html"],
    ["sem tipo", png(10, 10), undefined],
  ])("%s → 415 EMPRESA_LOGO_TIPO", async (_n, corpo, tipo) => {
    const org = novaOrg();
    const r = await app.inject({ method: "PUT", url: "/v1/empresa/logo", headers: { authorization: await token(org), ...(tipo ? { "content-type": tipo } : {}) }, payload: corpo });
    expect(r.statusCode).toBe(415);
    expect(codigo(r)).toBe("EMPRESA_LOGO_TIPO");
    expect((await pedir(org, "GET", "/v1/empresa/logo")).statusCode).toBe(404);
  });

  it.each<[string, Buffer, string]>([
    ["PNG declarado como JPEG", png(10, 10), "image/jpeg"],
    ["JPEG declarado como WebP", jpeg(10, 10), "image/webp"],
    ["SVG declarado como PNG", SVG, "image/png"],
    ["PNG truncado", png(10, 10).subarray(0, 20), "image/png"],
    ["corpo vazio", Buffer.alloc(0), "image/png"],
  ])("%s → 422 EMPRESA_LOGO_INVALIDA", async (_n, corpo, tipo) => {
    const r = await enviarLogo(novaOrg(), corpo, tipo);
    expect(r.statusCode).toBe(422);
    expect(codigo(r)).toBe("EMPRESA_LOGO_INVALIDA");
  });

  it.each([[1025, 10], [10, 1025], [5000, 5000]])("imagem de %i × %i px → 422 EMPRESA_LOGO_INVALIDA", async (w, h) => {
    const r = await enviarLogo(novaOrg(), png(w, h), "image/png");
    expect(r.statusCode).toBe(422);
    expect(codigo(r)).toBe("EMPRESA_LOGO_INVALIDA");
    expect(r.json().detail).toContain("1024 px");
  });

  it("exatamente 256 KB é aceito; 1 byte a mais → 413 EMPRESA_LOGO_GRANDE", async () => {
    const org = novaOrg();
    const ok = await enviarLogo(org, png(100, 100, 256 * 1024), "image/png");
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().logo.bytes).toBe(262144);
    const grande = await enviarLogo(org, png(100, 100, 256 * 1024 + 1), "image/png");
    expect(grande.statusCode).toBe(413);
    expect(codigo(grande)).toBe("EMPRESA_LOGO_GRANDE");
    expect(grande.headers["content-type"]).toContain("application/problem+json");
    expect((await pedir(org, "GET", "/v1/empresa")).json().logo.bytes).toBe(262144);   // a anterior continua
  });

  it("o limite de 256 KB vale só para a logo; o perfil em JSON continua aceito pelo parser normal", async () => {
    expect((await salvarPerfil(novaOrg(), { nome: "JSON ok" })).statusCode).toBe(200);
  });

  it("DELETE remove a logo (204, idempotente); o perfil fica", async () => {
    const org = novaOrg();
    await salvarPerfil(org, PERFIL);
    await enviarLogo(org, png(10, 10), "image/png");
    const d = await pedir(org, "DELETE", "/v1/empresa/logo");
    expect(d.statusCode).toBe(204);
    expect((await pedir(org, "GET", "/v1/empresa/logo")).statusCode).toBe(404);
    const e = (await pedir(org, "GET", "/v1/empresa")).json();
    expect(e.logo).toBeNull();
    expect(e.perfil.nome).toBe(PERFIL.nome);
    expect((await pedir(org, "DELETE", "/v1/empresa/logo")).statusCode).toBe(204);
    expect((await pedir(novaOrg(), "DELETE", "/v1/empresa/logo")).statusCode).toBe(204);   // empresa sem perfil
  });

  it("no banco: a aplicação não apaga linhas do perfil (sem DELETE)", async () => {
    const org = novaOrg();
    await salvarPerfil(org, PERFIL);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
      await expect(c.query("DELETE FROM empresa.perfil")).rejects.toThrow(/permission denied|permissão negada/);
    } finally { await c.query("ROLLBACK"); c.release(); }
  });
});

describe("página pública da proposta (R26)", () => {
  let n = 0;
  async function propostaEnviada(org: string) {
    let k = 0;
    const p = normalizarProjeto({ id: `emp-${++n}`, name: "Cozinha Silva", client: { name: "Maria", phone: "(11) 99999-0000", addr: "Rua A, 1" },
      modules: [criarModulo("balcao", { x: 0 }, () => `e${n}-${++k}`)] }, () => `e${n}-${++k}`);
    const auth = await token(org);
    const cp = await app.inject({ method: "POST", url: "/v1/projetos", headers: { authorization: auth }, payload: { projeto: p } });
    const o = (await app.inject({ method: "POST", url: "/v1/orcamentos", headers: { authorization: auth }, payload: { projetoId: p.id, rev: cp.json().rev } })).json();
    const l = await app.inject({ method: "POST", url: `/v1/orcamentos/${o.id}/link`, headers: { authorization: auth } });
    expect(l.statusCode).toBe(201);
    return l.json().token as string;
  }
  const ver = (t: string) => app.inject({ method: "GET", url: `/v1/publico/propostas/${t}` });
  const logoPublica = (t: string, headers: Record<string, string> = {}) => app.inject({ method: "GET", url: `/v1/publico/propostas/${t}/logo`, headers });

  it("empresa sem perfil: nome vazio, sem logo", async () => {
    const t = await propostaEnviada(novaOrg());
    expect((await ver(t)).json().empresa).toEqual({ nome: "", telefone: null, email: null, documento: null, cor: null, logo: false });
    expect((await logoPublica(t)).statusCode).toBe(404);
  });

  it("mostra os dados de apresentação do perfil ATUAL (mesmo depois da emissão) e nada além deles", async () => {
    const org = novaOrg();
    await salvarPerfil(org, { nome: "Nome antigo" });
    const t = await propostaEnviada(org);
    await salvarPerfil(org, PERFIL);
    const corpo = png(120, 60);
    expect((await enviarLogo(org, corpo, "image/png")).statusCode).toBe(200);
    const v = await ver(t);
    expect(v.statusCode).toBe(200);
    expect(v.json().empresa).toEqual({ nome: PERFIL.nome, telefone: PERFIL.telefone, email: PERFIL.email, documento: PERFIL.documento, cor: PERFIL.cor, logo: true });
    expect(v.body).not.toContain("Rua das Oficinas");
    expect(v.body).not.toContain("Ltda");
    expect(v.body).not.toContain("margem");

    const g = await logoPublica(t);
    expect(g.statusCode).toBe(200);
    expect(g.rawPayload.equals(corpo)).toBe(true);
    expect(g.headers["content-type"]).toBe("image/png");
    expect(g.headers["x-content-type-options"]).toBe("nosniff");
    expect(g.headers["content-security-policy"]).toBe("default-src 'none'");
    expect(g.headers["cache-control"]).toBe("private, max-age=300");
    expect(g.headers.etag).toBe(`"${sha(corpo)}"`);
    expect((await logoPublica(t, { "if-none-match": `"${sha(corpo)}"` })).statusCode).toBe(304);

    await pedir(org, "DELETE", "/v1/empresa/logo");
    expect((await ver(t)).json().empresa.logo).toBe(false);
    const sem = await logoPublica(t);
    expect(sem.statusCode).toBe(404);
    expect(codigo(sem)).toBe("PROPOSTA_NAO_ENCONTRADA");
  });

  it("token desconhecido → 404 (na visão e na logo), sem distinguir de link revogado", async () => {
    const desconhecido = "z".repeat(43);
    expect((await ver(desconhecido)).statusCode).toBe(404);
    const r = await logoPublica(desconhecido);
    expect(r.statusCode).toBe(404);
    expect(codigo(r)).toBe("PROPOSTA_NAO_ENCONTRADA");
    expect(r.headers["cache-control"]).toBe("no-store");
  });

  it("link revogado não serve mais a logo", async () => {
    const org = novaOrg();
    await enviarLogo(org, png(10, 10), "image/png");
    const antigo = await propostaEnviada(org);
    expect((await logoPublica(antigo)).statusCode).toBe(200);
    // revogação direta no banco (o mesmo efeito de gerar um link novo para o orçamento)
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
      await c.query("UPDATE comercial.link_publico SET revogado_em = now() WHERE token_hash = $1", [createHash("sha256").update(antigo).digest("hex")]);
      await c.query("COMMIT");
    } finally { c.release(); }
    expect((await logoPublica(antigo)).statusCode).toBe(404);
  });
});
