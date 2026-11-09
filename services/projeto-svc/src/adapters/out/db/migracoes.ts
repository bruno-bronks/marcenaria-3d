// Migrações versionadas (SQL puro, empacotado no bundle). Nunca editar uma já aplicada: crie a próxima.
// Executadas pelo papel dono (esquadro_dono); a aplicação usa esquadro_app (sem BYPASSRLS) — ADR-0014.
export interface Migracao { versao: number; nome: string; sql: string }

export const MIGRACOES: readonly Migracao[] = [
  {
    versao: 1,
    nome: "projetos, revisões e op-log com RLS",
    sql: `
CREATE FUNCTION tenant_atual() RETURNS uuid LANGUAGE plpgsql STABLE AS $f$
DECLARE v text := current_setting('app.tenant_id', true);
BEGIN
  IF v IS NULL OR v = '' THEN
    RAISE EXCEPTION 'app.tenant_id não definido nesta transação: acesso negado' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN v::uuid;
END $f$;

CREATE TABLE projeto (
  tenant_id     uuid        NOT NULL,
  id            text        NOT NULL CHECK (id ~ '^[A-Za-z0-9_.-]{1,64}$'),
  nome          text        NOT NULL,
  rev           integer     NOT NULL CHECK (rev >= 1),
  documento     jsonb       NOT NULL,
  qtd_modulos   integer     NOT NULL DEFAULT 0,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  arquivado     boolean     NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX projeto_recentes ON projeto (tenant_id, atualizado_em DESC);

CREATE TABLE projeto_revisao (
  tenant_id  uuid        NOT NULL,
  projeto_id text        NOT NULL,
  rev        integer     NOT NULL,
  documento  jsonb       NOT NULL,
  autor      text        NOT NULL,
  criado_em  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, projeto_id, rev),
  FOREIGN KEY (tenant_id, projeto_id) REFERENCES projeto (tenant_id, id)
);

CREATE TABLE op_log_recebido (
  tenant_id      uuid        NOT NULL,
  projeto_id     text        NOT NULL,
  dispositivo_id text        NOT NULL,
  seq            integer     NOT NULL,
  comando        jsonb       NOT NULL,
  resultado      text        NOT NULL CHECK (resultado IN ('aplicada', 'rejeitada')),
  rev_resultante integer     NOT NULL,
  recebido_em    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, projeto_id, dispositivo_id, seq),
  FOREIGN KEY (tenant_id, projeto_id) REFERENCES projeto (tenant_id, id)
);

ALTER TABLE projeto         ENABLE ROW LEVEL SECURITY;
ALTER TABLE projeto         FORCE  ROW LEVEL SECURITY;
ALTER TABLE projeto_revisao ENABLE ROW LEVEL SECURITY;
ALTER TABLE projeto_revisao FORCE  ROW LEVEL SECURITY;
ALTER TABLE op_log_recebido ENABLE ROW LEVEL SECURITY;
ALTER TABLE op_log_recebido FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON projeto         USING (tenant_id = tenant_atual()) WITH CHECK (tenant_id = tenant_atual());
CREATE POLICY isolamento ON projeto_revisao USING (tenant_id = tenant_atual()) WITH CHECK (tenant_id = tenant_atual());
CREATE POLICY isolamento ON op_log_recebido USING (tenant_id = tenant_atual()) WITH CHECK (tenant_id = tenant_atual());

-- histórico é append-only para a aplicação
REVOKE UPDATE, DELETE ON projeto_revisao FROM esquadro_app;
REVOKE UPDATE, DELETE ON op_log_recebido FROM esquadro_app;
`,
  },
  {
    versao: 2,
    nome: "catálogo da empresa (esquema próprio, RLS, histórico de preços append-only)",
    sql: `
-- Módulo de catálogo (F2.4, monolito modular): esquema próprio, extraível para um catalogo-svc depois.
CREATE SCHEMA catalogo;
GRANT USAGE ON SCHEMA catalogo TO esquadro_app;

-- Valores em centavos inteiros, como no contrato (SPEC-003 R11). Itens do base que a empresa não alterou NÃO ficam aqui.
CREATE TABLE catalogo.item (
  tenant_id      uuid        NOT NULL,
  ref            text        NOT NULL CHECK (ref ~ '^[A-Z0-9][A-Z0-9 ._/-]{0,39}$'),
  item           jsonb       NOT NULL CHECK (jsonb_typeof(item) = 'object' AND item->>'ref' = ref),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  atualizado_por text        NOT NULL,
  PRIMARY KEY (tenant_id, ref)
);

-- SPEC-004 R9: toda mudança grava uma linha nova (nunca sobrescreve); item NULL = removido.
CREATE TABLE catalogo.item_historico (
  tenant_id   uuid        NOT NULL,
  id          bigint      GENERATED ALWAYS AS IDENTITY,
  ref         text        NOT NULL,
  item        jsonb,
  alterado_em timestamptz NOT NULL DEFAULT now(),
  autor       text        NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX item_historico_por_ref ON catalogo.item_historico (tenant_id, ref, alterado_em DESC);

ALTER TABLE catalogo.item           ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogo.item           FORCE  ROW LEVEL SECURITY;
ALTER TABLE catalogo.item_historico ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogo.item_historico FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON catalogo.item           USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
CREATE POLICY isolamento ON catalogo.item_historico USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());

GRANT SELECT, INSERT, UPDATE, DELETE ON catalogo.item TO esquadro_app;
GRANT SELECT, INSERT ON catalogo.item_historico TO esquadro_app;   -- histórico: append-only para a aplicação
`,
  },
  {
    versao: 3,
    nome: "orçamentos emitidos imutáveis e eventos de status (comercial)",
    sql: `
-- Módulo comercial (F3.1, SPEC-003 R13): orçamento emitido é uma foto imutável; status é uma trilha de eventos.
CREATE SCHEMA comercial;
GRANT USAGE ON SCHEMA comercial TO esquadro_app;

CREATE TABLE comercial.orcamento (
  tenant_id      uuid        NOT NULL,
  id             uuid        NOT NULL,
  projeto_id     text        NOT NULL,
  versao         integer     NOT NULL CHECK (versao >= 1),
  projeto_rev    integer     NOT NULL CHECK (projeto_rev >= 1),
  snapshot       jsonb       NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  hash           text        NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  total_centavos bigint      NOT NULL CHECK (total_centavos >= 0),
  emitido_em     timestamptz NOT NULL,
  valido_ate     timestamptz NOT NULL,
  emitido_por    text        NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, projeto_id, versao),
  FOREIGN KEY (tenant_id, projeto_id) REFERENCES public.projeto (tenant_id, id)
);

CREATE TABLE comercial.orcamento_evento (
  tenant_id    uuid        NOT NULL,
  id           bigint      GENERATED ALWAYS AS IDENTITY,
  orcamento_id uuid        NOT NULL,
  tipo         text        NOT NULL CHECK (tipo IN ('emitido', 'enviado', 'aprovado', 'ajuste_pedido', 'cancelado')),
  em           timestamptz NOT NULL DEFAULT now(),
  autor        text        NOT NULL,
  detalhe      jsonb,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, orcamento_id) REFERENCES comercial.orcamento (tenant_id, id)
);
CREATE INDEX orcamento_evento_por_orcamento ON comercial.orcamento_evento (tenant_id, orcamento_id, id);

ALTER TABLE comercial.orcamento        ENABLE ROW LEVEL SECURITY;
ALTER TABLE comercial.orcamento        FORCE  ROW LEVEL SECURITY;
ALTER TABLE comercial.orcamento_evento ENABLE ROW LEVEL SECURITY;
ALTER TABLE comercial.orcamento_evento FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON comercial.orcamento        USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
CREATE POLICY isolamento ON comercial.orcamento_evento USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());

-- Imutabilidade garantida pelo banco: a aplicação só lê e insere (sem UPDATE/DELETE).
GRANT SELECT, INSERT ON comercial.orcamento        TO esquadro_app;
GRANT SELECT, INSERT ON comercial.orcamento_evento TO esquadro_app;
`,
  },
];
