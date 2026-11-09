// Tarefas 1–2 da F2.2: migrações e Row-Level Security (SPEC-007 R6, T-SPEC-007-02, Z22).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { migrar } from "../src/adapters/out/db/migrador";
import { comTenant, criarPool } from "../src/adapters/out/db/pool";

const dono = () => new pg.Client({ connectionString: inject("urlDono") });
let pool: pg.Pool;
beforeAll(async () => { await migrar(inject("urlDono")); pool = criarPool(inject("urlApp")); });
afterAll(async () => { await pool.end(); });

describe("migrações", () => {
  it("são idempotentes e registram a versão", async () => {
    const r1 = await migrar(inject("urlDono"));
    expect(r1.aplicadas).toEqual([]);           // já aplicadas no beforeAll
    const c = dono(); await c.connect();
    const { rows } = await c.query("select versao from schema_migracoes order by versao");
    await c.end();
    expect(rows.map((r) => r.versao)).toEqual(expect.arrayContaining([1]));
  });

  it("toda tabela com tenant_id tem RLS habilitada E forçada", async () => {
    const c = new pg.Client({ connectionString: inject("urlSu") }); await c.connect();
    const { rows } = await c.query(`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity, (select count(*) from pg_policy p where p.polrelid = c.oid) as politicas
      from pg_class c join pg_attribute a on a.attrelid = c.oid
      where a.attname = 'tenant_id' and c.relkind = 'r' and c.relnamespace = 'public'::regnamespace`);
    await c.end();
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) expect([r.relname, r.relrowsecurity, r.relforcerowsecurity, Number(r.politicas) > 0]).toEqual([r.relname, true, true, true]);
  });

  it("o papel da aplicação não tem BYPASSRLS nem é dono das tabelas", async () => {
    const c = new pg.Client({ connectionString: inject("urlApp") }); await c.connect();
    const { rows } = await c.query(`select rolbypassrls, rolsuper from pg_roles where rolname = current_user`);
    const donos = await c.query(`select count(*)::int as n from pg_tables where schemaname = 'public' and tableowner = current_user`);
    await c.end();
    expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    expect(donos.rows[0].n).toBe(0);
  });
});

describe("resiliência do pool", () => {
  it("queda do Postgres não derruba o processo: erro de conexão ociosa é tratado", async () => {
    const p = criarPool(inject("urlApp"));
    expect(p.listenerCount("error")).toBeGreaterThan(0);
    const c = await p.connect(); c.release();
    // simula o servidor encerrando uma conexão ociosa (o que acontece num restart do Postgres)
    expect(() => p.emit("error", new Error("terminating connection due to administrator command"))).not.toThrow();
    await p.end();
  });
});

describe("Row-Level Security (T-SPEC-007-02)", () => {
  const doc = (nome: string) => ({ id: "x", name: nome, modules: [] });
  async function inserir(tenant: string, id: string, nome: string) {
    await comTenant(pool, tenant, (c) => c.query(
      `insert into projeto (tenant_id, id, nome, rev, documento) values ($1, $2, $3, 1, $4)`, [tenant, id, nome, doc(nome)]));
  }

  it("cada tenant só enxerga as próprias linhas", async () => {
    const a = randomUUID(), b = randomUUID();
    await inserir(a, "p1", "Do A"); await inserir(b, "p1", "Do B");   // mesmo id, tenants diferentes
    const vistoA = await comTenant(pool, a, (c) => c.query("select nome from projeto"));
    const vistoB = await comTenant(pool, b, (c) => c.query("select nome from projeto"));
    expect(vistoA.rows.map((r) => r.nome)).toEqual(["Do A"]);
    expect(vistoB.rows.map((r) => r.nome)).toEqual(["Do B"]);
  });

  it("não é possível gravar linha de outro tenant (WITH CHECK)", async () => {
    const a = randomUUID(), b = randomUUID();
    await expect(comTenant(pool, a, (c) => c.query(
      `insert into projeto (tenant_id, id, nome, rev, documento) values ($1, 'x', 'intruso', 1, '{}')`, [b]))).rejects.toThrow(/row-level security/);
  });

  it("sem app.tenant_id a consulta FALHA (nunca devolve tudo)", async () => {
    const c = await pool.connect();
    try { await expect(c.query("select * from projeto")).rejects.toThrow(/app.tenant_id/); }
    finally { c.release(); }
  });

  it("revisões são append-only para a aplicação", async () => {
    const a = randomUUID();
    await inserir(a, "pr", "Rev");
    await comTenant(pool, a, (c) => c.query(`insert into projeto_revisao (tenant_id, projeto_id, rev, documento, autor) values ($1, 'pr', 1, '{}', 't')`, [a]));
    await expect(comTenant(pool, a, (c) => c.query(`update projeto_revisao set autor = 'x'`))).rejects.toThrow(/permission denied/);
    await expect(comTenant(pool, a, (c) => c.query(`delete from projeto_revisao`))).rejects.toThrow(/permission denied/);
  });

  it("o tenant da transação não vaza para a próxima conexão do pool", async () => {
    const a = randomUUID();
    await inserir(a, "v1", "Vaza?");
    const c = await pool.connect();
    try { await expect(c.query("select * from projeto")).rejects.toThrow(/app.tenant_id/); }
    finally { c.release(); }
  });
});
