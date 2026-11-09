// Postgres 16.15 real (Testcontainers) com os MESMOS papéis e permissões do preparar-postgres.sh (ADR-0014).
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import type { TestProject } from "vitest/node";

let c: StartedPostgreSqlContainer;

export async function setup(projeto: TestProject) {
  c = await new PostgreSqlContainer("postgres:16.15-alpine").withUsername("postgres").withPassword("postgres").withDatabase("postgres").start();
  const su = new pg.Client({ connectionString: c.getConnectionUri() });
  await su.connect();
  await su.query(`CREATE ROLE esquadro_dono LOGIN PASSWORD 'dono'`);
  await su.query(`CREATE ROLE esquadro_app LOGIN PASSWORD 'app' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
  await su.query(`CREATE DATABASE esquadro OWNER esquadro_dono`);
  await su.end();
  const db = new pg.Client({ connectionString: c.getConnectionUri().replace(/\/postgres$/, "/esquadro") });
  await db.connect();
  await db.query(`
    REVOKE CONNECT ON DATABASE esquadro FROM PUBLIC;
    GRANT CONNECT ON DATABASE esquadro TO esquadro_app, esquadro_dono;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO esquadro_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE esquadro_dono IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO esquadro_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE esquadro_dono IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO esquadro_app;
    ALTER SCHEMA public OWNER TO esquadro_dono;`);
  await db.end();
  const base = `postgres://%s@${c.getHost()}:${c.getPort()}/esquadro`;
  projeto.provide("urlDono", base.replace("%s", "esquadro_dono:dono"));
  projeto.provide("urlApp", base.replace("%s", "esquadro_app:app"));
  projeto.provide("urlSu", c.getConnectionUri().replace(/\/postgres$/, "/esquadro"));
}

export async function teardown() { await c?.stop(); }

declare module "vitest" {
  export interface ProvidedContext { urlDono: string; urlApp: string; urlSu: string }
}
