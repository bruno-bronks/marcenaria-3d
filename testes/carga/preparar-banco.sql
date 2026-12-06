-- Banco do ensaio de carga (F6.1): os MESMOS papéis e permissões do infra/k3s-compartilhado/preparar-postgres.sh
-- (ADR-0014) e do services/projeto-svc/test/global-postgres.ts. Executar como superusuário, no banco "postgres".
-- Sem senha: o Postgres do ensaio é descartável e aceita conexões locais por "trust" (nenhum segredo no repositório).
-- As migrações são aplicadas pelo próprio projeto-svc na partida (MIGRATION_DATABASE_URL = esquadro_dono).
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'esquadro_dono') THEN CREATE ROLE esquadro_dono LOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'esquadro_app') THEN
    CREATE ROLE esquadro_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;
SELECT 'CREATE DATABASE esquadro OWNER esquadro_dono' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'esquadro') \gexec
\connect esquadro
REVOKE CONNECT ON DATABASE esquadro FROM PUBLIC;
GRANT CONNECT ON DATABASE esquadro TO esquadro_app, esquadro_dono;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO esquadro_app;
ALTER DEFAULT PRIVILEGES FOR ROLE esquadro_dono IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO esquadro_app;
ALTER DEFAULT PRIVILEGES FOR ROLE esquadro_dono IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO esquadro_app;
ALTER SCHEMA public OWNER TO esquadro_dono;
