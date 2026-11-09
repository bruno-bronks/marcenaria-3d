// Tarefas 3, 4 e 6 da F2.2: API de projetos (contrato OpenAPI) + sincronização do op-log.
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from "vitest";
import { criarModulo, normalizarProjeto } from "@esquadro/core";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioProjetos } from "../src/adapters/out/db/repositorio-projetos";
import { autenticadorFixo } from "../src/application/identidade";
import type pg from "pg";

let pool: pg.Pool;
let app: FastifyInstance | undefined;
beforeAll(async () => { await migrar(inject("urlDono")); pool = criarPool(inject("urlApp")); });
afterAll(async () => { await pool.end(); });
afterEach(async () => { await app?.close(); app = undefined; });

function novoApp(tenant = randomUUID()) {
  const config = lerConfig({ LOG_LEVEL: "silent", TENANT_PADRAO: tenant });
  app = criarApp({ config, verificacoes: [], projetos: criarRepositorioProjetos(pool), autenticar: autenticadorFixo(tenant) });
  return app;
}
let k = 0;
const projetoEditor = (nome = "Cozinha") => normalizarProjeto({ id: `p-${++k}-${randomUUID().slice(0, 8)}`, name: nome,
  modules: [criarModulo("balcao", { x: 0 }, () => `m-${k}-a`)] }, () => `m-${k}-${randomUUID().slice(0, 4)}`);
const criar = (a: FastifyInstance, p = projetoEditor()) => a.inject({ method: "POST", url: "/v1/projetos", payload: { projeto: p } });

describe("CRUD de projetos", () => {
  it("cria (201 + ETag) e obtém o mesmo documento", async () => {
    const a = novoApp(); const p = projetoEditor("Cozinha Silva");
    const r = await criar(a, p);
    expect(r.statusCode).toBe(201);
    expect(r.headers.etag).toBe('"1"');
    const g = await a.inject({ method: "GET", url: `/v1/projetos/${p.id}` });
    expect(g.statusCode).toBe(200);
    expect(g.json()).toMatchObject({ id: p.id, rev: 1, projeto: { name: "Cozinha Silva", modules: [{ type: "balcao" }] } });
  });

  it("lista resumos do tenant, mais recente primeiro", async () => {
    const a = novoApp();
    await criar(a, projetoEditor("Primeiro")); await criar(a, projetoEditor("Segundo"));
    const r = await a.inject({ method: "GET", url: "/v1/projetos" });
    expect(r.json().itens.map((i: { nome: string }) => i.nome)).toEqual(["Segundo", "Primeiro"]);
    expect(r.json().itens[0]).toMatchObject({ rev: 1, qtdModulos: 1 });
  });

  it("salvar com If-Match correto cria revisão; If-Match antigo → 409 PROJETO_CONFLITO", async () => {
    const a = novoApp(); const p = projetoEditor();
    await criar(a, p);
    const s1 = await a.inject({ method: "PUT", url: `/v1/projetos/${p.id}`, headers: { "if-match": '"1"' }, payload: { projeto: { ...p, name: "V2" } } });
    expect([s1.statusCode, s1.headers.etag]).toEqual([200, '"2"']);
    const s2 = await a.inject({ method: "PUT", url: `/v1/projetos/${p.id}`, headers: { "if-match": '"1"' }, payload: { projeto: { ...p, name: "V2b" } } });
    expect(s2.statusCode).toBe(409);
    expect(s2.json()).toMatchObject({ codigo: "PROJETO_CONFLITO", status: 409 });
    const sem = await a.inject({ method: "PUT", url: `/v1/projetos/${p.id}`, payload: { projeto: p } });
    expect(sem.statusCode).toBe(428);
    const rev = await a.inject({ method: "GET", url: `/v1/projetos/${p.id}/revisoes` });
    expect(rev.json().itens.map((x: { rev: number }) => x.rev)).toEqual([2, 1]);
  });

  it("criar o mesmo id duas vezes → 409; documento inválido → 422 em pt-BR", async () => {
    const a = novoApp(); const p = projetoEditor();
    await criar(a, p);
    expect((await criar(a, p)).statusCode).toBe(409);
    const ruim = await a.inject({ method: "POST", url: "/v1/projetos", payload: { projeto: { id: "x", name: "", modules: "não" } } });
    expect(ruim.statusCode).toBe(422);
    expect(ruim.json().codigo).toBe("REQUISICAO_INVALIDA");
  });
});

describe("isolamento entre tenants (Z22: 404 uniforme)", () => {
  it("projeto de outro tenant é indistinguível de inexistente", async () => {
    const p = projetoEditor();
    await criar(novoApp(), p); await app!.close();
    const outro = novoApp();
    const r = await outro.inject({ method: "GET", url: `/v1/projetos/${p.id}` });
    const nada = await outro.inject({ method: "GET", url: `/v1/projetos/nao-existe` });
    expect([r.statusCode, nada.statusCode]).toEqual([404, 404]);
    expect(r.json().codigo).toBe(nada.json().codigo);
    expect((await outro.inject({ method: "GET", url: "/v1/projetos" })).json().itens).toEqual([]);
  });
});

describe("sincronização do op-log (SPEC-001 R18)", () => {
  const ops = (...cmds: object[]) => cmds.map((comando, i) => ({ seq: i + 1, comando }));

  it("aplica operações em ordem, cria uma revisão e devolve o estado", async () => {
    const a = novoApp(); const p = projetoEditor();
    await criar(a, p);
    const r = await a.inject({ method: "POST", url: `/v1/projetos/${p.id}/operacoes`, payload: {
      dispositivoId: "disp-1",
      operacoes: ops({ t: "projeto.renomear", nome: "Do celular" }, { t: "ambiente.alterar", campos: { w: 4100 } }),
    } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ rev: 2, aplicadas: 2, ignoradas: 0, rejeitadas: [] });
    const g = (await a.inject({ method: "GET", url: `/v1/projetos/${p.id}` })).json();
    expect([g.projeto.name, g.projeto.room.w]).toEqual(["Do celular", 4100]);
  });

  it("reenviar o mesmo lote é idempotente (não duplica, não cria revisão)", async () => {
    const a = novoApp(); const p = projetoEditor();
    await criar(a, p);
    const lote = { dispositivoId: "disp-2", operacoes: ops({ t: "config.alterar", campos: { margem: 40 } }) };
    await a.inject({ method: "POST", url: `/v1/projetos/${p.id}/operacoes`, payload: lote });
    const de_novo = await a.inject({ method: "POST", url: `/v1/projetos/${p.id}/operacoes`, payload: lote });
    expect(de_novo.json()).toMatchObject({ rev: 2, aplicadas: 0, ignoradas: 1 });
  });

  it("operação inválida é rejeitada com o motivo; as válidas do lote seguem", async () => {
    const a = novoApp(); const p = projetoEditor();
    await criar(a, p);
    const r = (await a.inject({ method: "POST", url: `/v1/projetos/${p.id}/operacoes`, payload: {
      dispositivoId: "disp-3",
      operacoes: ops({ t: "modulo.alterar", id: p.modules[0]!.id, campos: { w: 10 } }, { t: "projeto.renomear", nome: "Ok" }),
    } })).json();
    expect(r.aplicadas).toBe(1);
    expect(r.rejeitadas).toEqual([{ seq: 1, violacoes: [expect.objectContaining({ campo: "w" })] }]);
  });

  it("dois dispositivos editando campos diferentes convergem (sem conflito de revisão)", async () => {
    const a = novoApp(); const p = projetoEditor();
    await criar(a, p);
    await a.inject({ method: "POST", url: `/v1/projetos/${p.id}/operacoes`, payload: { dispositivoId: "pc", operacoes: ops({ t: "ambiente.alterar", campos: { w: 5000 } }) } });
    await a.inject({ method: "POST", url: `/v1/projetos/${p.id}/operacoes`, payload: { dispositivoId: "cel", operacoes: ops({ t: "cliente.alterar", campos: { name: "Marina" } }) } });
    const g = (await a.inject({ method: "GET", url: `/v1/projetos/${p.id}` })).json();
    expect([g.rev, g.projeto.room.w, g.projeto.client.name]).toEqual([3, 5000, "Marina"]);
  });

  it("projeto de outro tenant: 404 também nas operações", async () => {
    const p = projetoEditor();
    await criar(novoApp(), p); await app!.close();
    const r = await novoApp().inject({ method: "POST", url: `/v1/projetos/${p.id}/operacoes`, payload: { dispositivoId: "x", operacoes: ops({ t: "projeto.renomear", nome: "invasão" }) } });
    expect(r.statusCode).toBe(404);
  });
});

describe("configuração de autenticação", () => {
  it("API de projetos recusa iniciar sem autenticador", () => {
    expect(() => criarApp({ config: lerConfig({ LOG_LEVEL: "silent" }), verificacoes: [], projetos: criarRepositorioProjetos(pool) })).toThrow(/autenticador/);
  });
  it("valida TENANT_PADRAO e OIDC na partida", () => {
    expect(() => lerConfig({ TENANT_PADRAO: "não-é-uuid" })).toThrow(/TENANT_PADRAO/);
    expect(() => lerConfig({ OIDC_ISSUER: "https://auth.exemplo.com" })).toThrow(/juntos/);
    expect(() => lerConfig({ OIDC_ISSUER: "http://auth.exemplo.com", OIDC_AUDIENCE: "123" })).toThrow(/https/);
    expect(() => lerConfig({ OIDC_ISSUER: "https://auth.exemplo.com", OIDC_AUDIENCE: "123", TENANT_PADRAO: randomUUID() })).toThrow(/exclusivos/);
    expect(lerConfig({ OIDC_ISSUER: "https://auth.exemplo.com", OIDC_AUDIENCE: "123" }).oidc).toEqual({ issuer: "https://auth.exemplo.com", audiencia: "123" });
  });
});
