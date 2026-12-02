// F5.4 — mapa de compatibilidade (SPEC-006 R8, R24; Z41a e Z41 RLS; T-SPEC-006-22; ADR-0025) com Postgres real:
// validação pelo core contra o catálogo efetivo, normalização, duplicata, limite (inclusive concorrente), papéis,
// isolamento entre empresas e as arestas no texto da fonte de catálogo da busca de perguntas.
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import pgLib from "pg";
import { CATALOGO_BASE, type ItemCatalogo, type NovaAresta } from "@esquadro/core";
import { autenticadorOidc, tenantDaOrganizacao } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioCatalogo } from "../src/modulos/catalogo/repositorio";
import { criarRepositorioCompatibilidade } from "../src/modulos/catalogo/compatibilidade";
import { criarRepositorioConhecimento } from "../src/modulos/conhecimento/repositorio";
import { descreverArestas, descreverItem, descreverRequisito } from "../src/modulos/conhecimento/catalogo-busca";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const ROTA = "/v1/catalogo/compatibilidade";
let pool: pgLib.Pool;
let app: FastifyInstance;
let token: (org: string, papeis?: string[]) => Promise<string>;
let seq = 0;
const novaOrg = () => `3988560000088${String(++seq).padStart(5, "0")}`;

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  token = (org, papeis = ["projetista"]) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": org,
    [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [org]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(`u-${org}`).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO });
  app = criarApp({
    config, verificacoes: [],
    catalogo: criarRepositorioCatalogo(pool), compatibilidade: criarRepositorioCompatibilidade(pool), conhecimento: criarRepositorioConhecimento(pool),
    autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
  });
});
afterAll(async () => { await app.close(); await pool.end(); });

interface ArestaResp extends NovaAresta { id: string; criadoEm: string; criadoPor: string }
const criar = async (org: string, corpo: unknown, papeis?: string[]) =>
  app.inject({ method: "POST", url: ROTA, headers: { authorization: await token(org, papeis) }, payload: corpo as object });
const criada = async (org: string, corpo: unknown): Promise<ArestaResp> => {
  const r = await criar(org, corpo);
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
};
const listar = async (org: string, papeis?: string[]) => {
  const r = await app.inject({ method: "GET", url: ROTA, headers: { authorization: await token(org, papeis) } });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as { arestas: ArestaResp[]; limite: number };
};
const remover = async (org: string, id: string, papeis?: string[]) =>
  app.inject({ method: "DELETE", url: `${ROTA}/${id}`, headers: { authorization: await token(org, papeis) } });
const problema = (r: LightMyRequestResponse, status: number, codigo: string) => {
  expect(r.statusCode, r.body).toBe(status);
  expect(r.headers["content-type"]).toContain("application/problem+json");
  expect(r.json()).toMatchObject({ status, codigo });
};
const importar = async (org: string, planilha: string) => {
  const r = await app.inject({ method: "POST", url: "/v1/catalogo/importacoes", headers: { authorization: await token(org, ["dono"]) }, payload: { conteudo: planilha, confirmar: true } });
  expect(r.statusCode, r.body).toBe(200);
};
/** Linhas da tabela vistas com o tenant da empresa (RLS). */
const noBanco = async <T>(org: string, fn: (c: pgLib.PoolClient) => Promise<T>): Promise<T> => {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
    return await fn(c);
  } finally { await c.query("ROLLBACK"); c.release(); }
};

describe("cadastro e leitura (R8, Z41a)", () => {
  it("GET vazio: { arestas: [], limite: 2000 } para todos os papéis", async () => {
    const org = novaOrg();
    for (const p of ["dono", "projetista", "producao", "leitura"]) expect(await listar(org, [p])).toEqual({ arestas: [], limite: 2000 });
  });

  it("201 com a aresta normalizada; GET na ordem de cadastro, sem campos nulos", async () => {
    const org = novaOrg();
    const s = await criada(org, { tipo: "substitui", de: "BLM-71B3550", para: "HTT-8645I", nota: "  Mesma furação de caneco.  " });
    expect(s).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/), tipo: "substitui", de: "BLM-71B3550", para: "HTT-8645I", nota: "Mesma furação de caneco.",
      criadoEm: expect.any(String), criadoPor: `u-${org}`,
    });
    expect(new Date(s.criadoEm).toISOString()).toBe(s.criadoEm);
    const i = await criada(org, { tipo: "incompativel_com", de: "HAF-PERF-160", para: "DTX-HAN" });
    expect(i).toMatchObject({ tipo: "incompativel_com", de: "DTX-HAN", para: "HAF-PERF-160" });   // simétrica: de < para
    expect(i).not.toHaveProperty("nota");
    const e = await criada(org, { tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores: [500, 300, 400] }, nota: "" });
    expect(e).toMatchObject({ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores: [300, 400, 500] } });
    expect(e).not.toHaveProperty("para");
    expect(e).not.toHaveProperty("nota");   // nota vazia some
    const h = await criada(org, { tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 16, max: 19 } });
    expect(h.requisito).toEqual({ tipo: "espessura_porta", min: 16, max: 19 });
    const l = await listar(org, ["leitura"]);
    expect(l.arestas.map((a) => a.id)).toEqual([s.id, i.id, e.id, h.id]);
    expect(l.arestas[0]).toEqual(s);
    for (const a of l.arestas) expect(Object.values(a).every((v) => v !== null)).toBe(true);
  });

  it("campos fora do contrato são descartados (não gravam id, empresa nem autor)", async () => {
    const org = novaOrg(), outra = novaOrg();
    const a = await criada(org, {
      tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", id: "00000000-0000-4000-8000-000000000000",
      tenant_id: tenantDaOrganizacao(outra), criadoPor: "invasor",
    });
    expect(a.id).not.toBe("00000000-0000-4000-8000-000000000000");
    expect(a.criadoPor).toBe(`u-${org}`);
    expect((await listar(outra)).arestas).toEqual([]);
  });

  it("422 COMPAT_INVALIDA com o motivo do core (T-SPEC-006-22 e os demais casos da Z41a)", async () => {
    const org = novaOrg();
    const casos: [unknown, RegExp][] = [
      [{ tipo: "substitui", de: "DTX-BRD", para: "BLM-71B3550" }, /mesmo tipo/],   // T-SPEC-006-22: chapa × dobradiça
      [{ tipo: "substitui", de: "DTX-BRD", para: "DTX-BRD" }, /ele mesmo/],
      [{ tipo: "incompativel_com", de: "DTX-BRD", para: "NAO-EXISTE" }, /não está no catálogo/],
      [{ tipo: "substitui", de: "NAO-EXISTE", para: "DTX-BRD" }, /não está no catálogo/],
      [{ tipo: "exige", de: "DTX-BRD", requisito: { tipo: "espessura_porta", min: 15, max: 18 } }, /Só dobradiças e corrediças/],
      [{ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "espessura_porta", min: 15, max: 18 } }, /só vale para dobradiça/],
      [{ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "comprimentos_corredica", valores: [300] } }, /só valem para corrediça/],
      [{ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 20, max: 18 } }, /mínima/],
      [{ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: "15", max: 18 } }, /inteiros/],
      [{ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores: [300, 300] } }, /repetir/],
      [{ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores: [50] } }, /inteiro de 100 a 1200/],
      [{ tipo: "exige", de: "FGV-TEL-45", para: "BLM-MOV-40", requisito: { tipo: "comprimentos_corredica", valores: [300] } }, /não tem destino/],
      [{ tipo: "exige", de: "FGV-TEL-45" }, /precisa do requisito/],
      [{ tipo: "substitui", de: "FGV-TEL-45", para: "BLM-MOV-40", requisito: { tipo: "comprimentos_corredica", valores: [300] } }, /não tem requisito/],
      [{ tipo: "compativel", de: "DTX-BRD", para: "DTX-HAN" }, /substitui, incompativel_com ou exige/],
      [{ de: "DTX-BRD", para: "DTX-HAN" }, /tipo/],
      [{ tipo: "substitui", para: "DTX-HAN" }, /origem/],
      [{ tipo: "substitui", de: "DTX-BRD" }, /destino/],
      [{ tipo: "substitui", de: "DTX-BRD", para: "DTX-HAN", nota: "x".repeat(301) }, /301 caracteres/],
      [{ tipo: "substitui", de: "DTX-BRD", para: "DTX-HAN", nota: 7 }, /texto/],
      [{ tipo: "substitui", de: "DTX-BRD'; DROP TABLE catalogo.compatibilidade; --", para: "DTX-HAN" }, /não está no catálogo/],
    ];
    for (const [corpo, motivo] of casos) {
      const r = await criar(org, corpo);
      problema(r, 422, "COMPAT_INVALIDA");
      expect(r.json().detail, JSON.stringify(corpo)).toMatch(motivo);
    }
    problema(await criar(org, [{ tipo: "substitui" }]), 422, "REQUISICAO_INVALIDA");   // corpo que nem é objeto
    expect((await listar(org)).arestas).toEqual([]);
  });

  it("valida contra o catálogo EFETIVO da empresa: item próprio vale; item de outra empresa não", async () => {
    const A = novaOrg(), B = novaOrg();
    await importar(A, "Código;Descrição;Marca;Tipo;Espessura;Preço\nCP-DOB-SLIM;Dobradiça slim exclusiva;Marca A;dobradiça;;19,90\n");
    const a = await criada(A, { tipo: "substitui", de: "BLM-71B3550", para: "CP-DOB-SLIM" });
    expect(a.para).toBe("CP-DOB-SLIM");
    const r = await criar(B, { tipo: "substitui", de: "BLM-71B3550", para: "CP-DOB-SLIM" });
    problema(r, 422, "COMPAT_INVALIDA");
    expect(r.json().detail).toContain("CP-DOB-SLIM");
  });

  it("item que sai do catálogo: a aresta continua gravada e listada (os usos a ignoram, R8)", async () => {
    const org = novaOrg();
    await importar(org, "Código;Descrição;Marca;Tipo;Espessura;Preço\nCP-PUX-X;Puxador X;Marca;puxador;;9,90\n");
    const a = await criada(org, { tipo: "incompativel_com", de: "CP-PUX-X", para: "DTX-BRD" });
    const del = await app.inject({ method: "DELETE", url: "/v1/catalogo/itens/CP-PUX-X", headers: { authorization: await token(org, ["dono"]) } });
    expect(del.statusCode).toBe(204);
    expect((await listar(org)).arestas.map((x) => x.id)).toEqual([a.id]);
  });
});

describe("duplicata e limite (Z41a; 2000 por empresa)", () => {
  it("409 COMPAT_DUPLICADA: mesma chave, inclusive incompativel_com na ordem inversa e exige com outros valores", async () => {
    const org = novaOrg();
    await criada(org, { tipo: "incompativel_com", de: "HAF-BOT-ESC", para: "DTX-PTX" });
    problema(await criar(org, { tipo: "incompativel_com", de: "DTX-PTX", para: "HAF-BOT-ESC", nota: "outra nota" }), 409, "COMPAT_DUPLICADA");
    problema(await criar(org, { tipo: "incompativel_com", de: "HAF-BOT-ESC", para: "DTX-PTX" }), 409, "COMPAT_DUPLICADA");
    await criada(org, { tipo: "exige", de: "BLM-MOV-40", requisito: { tipo: "comprimentos_corredica", valores: [450] } });
    problema(await criar(org, { tipo: "exige", de: "BLM-MOV-40", requisito: { tipo: "comprimentos_corredica", valores: [500] } }), 409, "COMPAT_DUPLICADA");
    // substitui é dirigida: A → B e B → A são arestas diferentes.
    await criada(org, { tipo: "substitui", de: "DTX-FRP", para: "GUA-LOU" });
    await criada(org, { tipo: "substitui", de: "GUA-LOU", para: "DTX-FRP" });
    expect((await listar(org)).arestas).toHaveLength(4);
    // A mesma aresta em outra empresa não é duplicata.
    await criada(novaOrg(), { tipo: "incompativel_com", de: "HAF-BOT-ESC", para: "DTX-PTX" });
  });

  it("duplicatas simultâneas: exatamente uma passa", async () => {
    const org = novaOrg();
    const corpo = { tipo: "substitui", de: "ARC-GIA", para: "ARC-NOG" };
    const rs = await Promise.all(Array.from({ length: 5 }, () => criar(org, corpo)));
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 409, 409, 409, 409]);
    for (const r of rs.filter((x) => x.statusCode === 409)) expect(r.json().codigo).toBe("COMPAT_DUPLICADA");
    expect((await listar(org)).arestas).toHaveLength(1);
  });

  it("409 COMPAT_LIMITE na 2001ª aresta, inclusive com cadastros simultâneos", async () => {
    const org = novaOrg();
    // 1998 arestas gravadas direto (a aplicação, sob RLS): sobram duas vagas.
    await (async () => {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
        await c.query(`INSERT INTO catalogo.compatibilidade (tenant_id, id, tipo, de, para, criado_por)
          SELECT public.tenant_atual(), gen_random_uuid(), 'substitui', 'DTX-BRD', 'X-' || g, 'u' FROM generate_series(1, 1998) g`);
        await c.query("COMMIT");
      } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
    })();
    const chapas = ["DTX-HAN", "DTX-FRP", "DTX-CSG", "DTX-PTX", "ARC-BSP", "ARC-GIA"];
    const rs = await Promise.all(chapas.map((para) => criar(org, { tipo: "substitui", de: "DTX-BRD", para })));
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 201, 409, 409, 409, 409]);
    const recusa = rs.find((r) => r.statusCode === 409)!;
    problema(recusa, 409, "COMPAT_LIMITE");
    expect(recusa.json().detail).toContain("2000");
    const l = await listar(org);
    expect(l.arestas).toHaveLength(2000);
    problema(await criar(org, { tipo: "substitui", de: "DTX-BRD", para: "BER-AZP" }), 409, "COMPAT_LIMITE");
    // No limite, a validação e a duplicata vêm antes (motivo mais útil que o limite).
    problema(await criar(org, { tipo: "substitui", de: "DTX-BRD", para: "X-1" }), 422, "COMPAT_INVALIDA");   // X-1 não está no catálogo
    const gravada = rs.find((r) => r.statusCode === 201)!.json() as ArestaResp;
    problema(await criar(org, { tipo: "substitui", de: gravada.de, para: gravada.para }), 409, "COMPAT_DUPLICADA");
    // Remover libera a vaga.
    expect((await remover(org, gravada.id)).statusCode).toBe(204);
    await criada(org, { tipo: "substitui", de: "DTX-BRD", para: "BER-AZP" });
  });
});

describe("remoção", () => {
  it("DELETE 204; de novo 404 COMPAT_NAO_ENCONTRADA; id fora do formato → 422; maiúsculas no id valem", async () => {
    const org = novaOrg();
    const a = await criada(org, { tipo: "substitui", de: "GUA-BNV", para: "ARC-BSP" });
    const b = await criada(org, { tipo: "substitui", de: "ARC-BSP", para: "GUA-BNV" });
    expect((await remover(org, a.id, ["dono"])).statusCode).toBe(204);
    problema(await remover(org, a.id), 404, "COMPAT_NAO_ENCONTRADA");
    problema(await remover(org, "nao-e-uuid"), 422, "REQUISICAO_INVALIDA");
    expect((await remover(org, b.id.toUpperCase())).statusCode).toBe(204);
    expect((await listar(org)).arestas).toEqual([]);
    expect(await noBanco(org, async (c) => (await c.query("SELECT count(*)::int AS n FROM catalogo.compatibilidade")).rows[0].n)).toBe(0);
  });
});

describe("papéis e autenticação", () => {
  it("produção e leitura leem, mas não cadastram nem removem; sem token ou token inválido → 401", async () => {
    const org = novaOrg();
    const a = await criada(org, { tipo: "substitui", de: "DTX-CSG", para: "DTX-PTX" });
    for (const p of ["producao", "leitura"]) {
      expect((await listar(org, [p])).arestas).toHaveLength(1);
      problema(await criar(org, { tipo: "substitui", de: "DTX-PTX", para: "DTX-CSG" }, [p]), 403, "SEM_PERMISSAO");
      problema(await remover(org, a.id, [p]), 403, "SEM_PERMISSAO");
    }
    await criada(org, { tipo: "substitui", de: "DTX-PTX", para: "DTX-CSG" });   // projetista (padrão) cadastra
    for (const headers of [{}, { authorization: "Bearer x.y.z" }]) {
      expect((await app.inject({ method: "GET", url: ROTA, headers })).statusCode).toBe(401);
      expect((await app.inject({ method: "POST", url: ROTA, headers, payload: { tipo: "substitui", de: "DTX-BRD", para: "DTX-HAN" } })).statusCode).toBe(401);
      expect((await app.inject({ method: "DELETE", url: `${ROTA}/${a.id}`, headers })).statusCode).toBe(401);
    }
    expect((await listar(org)).arestas).toHaveLength(2);
  });
});

describe("isolamento entre empresas (Z41 RLS)", () => {
  it("a B não lê nem apaga a aresta da A; o mesmo id de rota na B é 404", async () => {
    const A = novaOrg(), B = novaOrg();
    const a = await criada(A, { tipo: "incompativel_com", de: "BER-AZP", para: "HAF-PERF-160", nota: "Segredo da empresa A" });
    const daB = await listar(B);
    expect(JSON.stringify(daB)).not.toContain(a.id);
    expect(JSON.stringify(daB)).not.toContain("Segredo da empresa A");
    problema(await remover(B, a.id, ["dono"]), 404, "COMPAT_NAO_ENCONTRADA");
    expect((await listar(A)).arestas.map((x) => x.id)).toEqual([a.id]);
    // No banco: com o tenant da B, a linha da A não existe; inserir com o tenant da A é recusado pela política.
    expect(await noBanco(B, async (c) => (await c.query("SELECT count(*)::int AS n FROM catalogo.compatibilidade WHERE id = $1", [a.id])).rows[0].n)).toBe(0);
    await expect(noBanco(B, (c) => c.query(
      "INSERT INTO catalogo.compatibilidade (tenant_id, id, tipo, de, para, criado_por) VALUES ($1, gen_random_uuid(), 'substitui', 'DTX-BRD', 'DTX-HAN', 'x')",
      [tenantDaOrganizacao(A)]))).rejects.toThrow(/row-level security/);
  });

  it("sem app.tenant_id a consulta FALHA; a aplicação não altera arestas (sem UPDATE)", async () => {
    await expect(pool.query("SELECT count(*) FROM catalogo.compatibilidade")).rejects.toThrow(/app.tenant_id/);
    await expect(noBanco(novaOrg(), (c) => c.query("UPDATE catalogo.compatibilidade SET nota = 'x'"))).rejects.toThrow(/permission denied/);
  });

  it("os CHECKs do banco recusam aresta malformada mesmo sem passar pelo core", async () => {
    const org = novaOrg();
    const inserir = (tipo: string, de: string, para: string | null, requisito: string | null) => noBanco(org, (c) => c.query(
      "INSERT INTO catalogo.compatibilidade (tenant_id, id, tipo, de, para, requisito, criado_por) VALUES (public.tenant_atual(), gen_random_uuid(), $1, $2, $3, $4, 'x')",
      [tipo, de, para, requisito]));
    await expect(inserir("incompativel_com", "Z", "A", null)).rejects.toThrow(/check/);     // fora da forma de < para
    await expect(inserir("substitui", "A", "A", null)).rejects.toThrow(/check/);            // laço
    await expect(inserir("exige", "A", "B", '{"tipo":"espessura_porta"}')).rejects.toThrow(/check/);
    await expect(inserir("exige", "A", null, null)).rejects.toThrow(/check/);
    await expect(inserir("compativel", "A", "B", null)).rejects.toThrow(/check/);
  });
});

describe("o mapa na busca de perguntas (R24)", () => {
  const buscar = async (org: string, pergunta: string) => {
    const r = await app.inject({ method: "POST", url: "/interno/conhecimento/buscar", headers: { authorization: await token(org) }, payload: { pergunta } });
    expect(r.statusCode, r.body).toBe(200);
    return (r.json().fontes as { id: string; tipo: string; texto: string }[]).filter((f) => f.tipo === "catalogo");
  };

  it("o texto do item traz substitutos, incompatibilidades e exigências em linguagem clara; só da própria empresa", async () => {
    const A = novaOrg(), B = novaOrg();
    await criada(A, { tipo: "substitui", de: "BLM-71B3550", para: "HTT-8645I", nota: "mesma furação" });
    await criada(A, { tipo: "substitui", de: "BLM-71B3550", para: "FGV-DOB35-AMT" });
    await criada(A, { tipo: "incompativel_com", de: "BLM-71B3550", para: "DTX-PTX" });
    await criada(A, { tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 15, max: 19 } });
    const [blum] = (await buscar(A, "Qual porta aceita a dobradiça Blumotion?")).filter((f) => f.id === "c:BLM-71B3550");
    expect(blum?.texto).toContain("Substitutos cadastrados: Dobradiça Sensys 8645i 110° com amortecedor (ref. HTT-8645I) (nota: mesma furação); "
      + "Dobradiça caneco 35 mm com amortecedor (ref. FGV-DOB35-AMT).");
    expect(blum?.texto).toContain("Incompatível com: MDF Preto Texturizado (ref. DTX-PTX).");
    expect(blum?.texto).toContain("Exige espessura de porta de 15 a 19 mm.");
    // A incompatibilidade é simétrica: aparece também no texto da chapa.
    const [preto] = (await buscar(A, "MDF Preto Texturizado")).filter((f) => f.id === "c:DTX-PTX");
    expect(preto?.texto).toContain("Incompatível com: Dobradiça Clip top Blumotion 110° reta (ref. BLM-71B3550).");
    // A empresa B busca o mesmo item: nenhuma aresta da A.
    const [daB] = (await buscar(B, "Qual porta aceita a dobradiça Blumotion?")).filter((f) => f.id === "c:BLM-71B3550");
    expect(daB?.texto).toBeDefined();
    expect(daB!.texto).not.toMatch(/Substitutos|Incompatível|Exige|mesma furação/);
  });

  it("aresta cujo item saiu do catálogo não aparece no texto", async () => {
    const org = novaOrg();
    await importar(org, "Código;Descrição;Marca;Tipo;Espessura;Preço\nCP-CORR-Z;Corrediça zeta;Marca;corrediça;;30,00\n");
    await criada(org, { tipo: "substitui", de: "FGV-TEL-45", para: "CP-CORR-Z" });
    await criada(org, { tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores: [300, 400, 500] } });
    let [tel] = (await buscar(org, "corrediça telescópica")).filter((f) => f.id === "c:FGV-TEL-45");
    expect(tel?.texto).toContain("Substitutos cadastrados: Corrediça zeta (ref. CP-CORR-Z).");
    expect(tel?.texto).toContain("Existe nos comprimentos 300, 400 e 500 mm.");
    await app.inject({ method: "DELETE", url: "/v1/catalogo/itens/CP-CORR-Z", headers: { authorization: await token(org, ["dono"]) } });
    [tel] = (await buscar(org, "corrediça telescópica")).filter((f) => f.id === "c:FGV-TEL-45");
    expect(tel?.texto).not.toContain("Substitutos");
    expect(tel?.texto).toContain("Existe nos comprimentos 300, 400 e 500 mm.");
  });
});

describe("descrição das arestas (puro)", () => {
  const cat: readonly ItemCatalogo[] = CATALOGO_BASE;
  const item = (ref: string) => cat.find((i) => i.ref === ref)!;

  it("requisitos em linguagem clara", () => {
    expect(descreverRequisito({ tipo: "espessura_porta", min: 15, max: 19 })).toBe("exige espessura de porta de 15 a 19 mm");
    expect(descreverRequisito({ tipo: "espessura_porta", min: 18, max: 18 })).toBe("exige espessura de porta de 18 mm");
    expect(descreverRequisito({ tipo: "comprimentos_corredica", valores: [300, 400, 500] })).toBe("existe nos comprimentos 300, 400 e 500 mm");
    expect(descreverRequisito({ tipo: "comprimentos_corredica", valores: [450] })).toBe("existe no comprimento 450 mm");
  });

  it("sem arestas, o texto do item é o mesmo de antes; listas longas param em 10", () => {
    expect(descreverItem(item("DTX-BRD"), { arestas: [], catalogo: cat })).toBe(descreverItem(item("DTX-BRD")));
    expect(descreverArestas(item("DTX-BRD"), { arestas: [], catalogo: cat })).toBe("");
    const chapas = cat.filter((i) => i.tipo === "chapa" && i.ref !== "DTX-BRD");
    const arestas: NovaAresta[] = chapas.map((c) => ({ tipo: "substitui", de: "DTX-BRD", para: c.ref }));
    const texto = descreverArestas(item("DTX-BRD"), { arestas, catalogo: cat });
    expect(chapas.length).toBeGreaterThan(10);
    expect(texto).toContain(`; e mais ${chapas.length - 10}.`);
    expect(texto.match(/\(ref\. /g)).toHaveLength(10);
  });
});
