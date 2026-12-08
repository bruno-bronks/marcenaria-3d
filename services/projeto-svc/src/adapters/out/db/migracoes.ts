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
  {
    versao: 4,
    nome: "link público da proposta (token com hash, resolvedor SECURITY DEFINER) e outbox",
    sql: `
-- ADR-0018: o cliente abre a proposta sem login. O banco guarda só o SHA-256 do token.
CREATE TABLE comercial.link_publico (
  tenant_id    uuid        NOT NULL,
  id           uuid        NOT NULL,
  orcamento_id uuid        NOT NULL,
  token_hash   text        NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  criado_em    timestamptz NOT NULL DEFAULT now(),
  criado_por   text        NOT NULL,
  revogado_em  timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, orcamento_id) REFERENCES comercial.orcamento (tenant_id, id)
);
ALTER TABLE comercial.link_publico ENABLE ROW LEVEL SECURITY;
ALTER TABLE comercial.link_publico FORCE  ROW LEVEL SECURITY;
-- Isolamento para a aplicação; a dona (esquadro_dono) só LÊ, e só pela função abaixo.
CREATE POLICY isolamento ON comercial.link_publico TO esquadro_app
  USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
CREATE POLICY resolver_link ON comercial.link_publico FOR SELECT TO esquadro_dono USING (true);
GRANT SELECT, INSERT ON comercial.link_publico TO esquadro_app;
GRANT UPDATE (revogado_em) ON comercial.link_publico TO esquadro_app;   -- só revogar; o resto é imutável

-- Único ponto que lê sem empresa definida: devolve SÓ (tenant, orçamento) de um link não revogado.
CREATE FUNCTION comercial.resolver_link(p_hash text)
  RETURNS TABLE (tenant_id uuid, orcamento_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
    SELECT l.tenant_id, l.orcamento_id FROM comercial.link_publico l
    WHERE l.token_hash = p_hash AND l.revogado_em IS NULL
  $f$;
REVOKE ALL ON FUNCTION comercial.resolver_link(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION comercial.resolver_link(text) TO esquadro_app;

-- Outbox transacional (ADR-0012): o evento é gravado na MESMA transação da mudança de estado.
CREATE TABLE public.outbox (
  tenant_id    uuid        NOT NULL,
  id           bigint      GENERATED ALWAYS AS IDENTITY,
  tipo         text        NOT NULL,
  assunto      text        NOT NULL,
  dados        jsonb       NOT NULL,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  publicado_em timestamptz,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX outbox_pendentes ON public.outbox (id) WHERE publicado_em IS NULL;
ALTER TABLE public.outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbox FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON public.outbox TO esquadro_app
  USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
GRANT SELECT, INSERT ON public.outbox TO esquadro_app;
GRANT UPDATE (publicado_em) ON public.outbox TO esquadro_app;
`,
  },
  {
    versao: 5,
    nome: "ordem de produção e consumidor da outbox (ADR-0019)",
    sql: `
-- Consumidor da outbox: tentativas e último erro; mensagem com 10 falhas para de ser tentada (intervenção).
ALTER TABLE public.outbox ADD COLUMN tentativas integer NOT NULL DEFAULT 0, ADD COLUMN ultimo_erro text;
GRANT UPDATE (tentativas, ultimo_erro) ON public.outbox TO esquadro_app;
CREATE POLICY consumidor ON public.outbox FOR SELECT TO esquadro_dono USING (true);

-- Único ponto que lê a outbox de TODAS as empresas: devolve só o necessário para despachar.
CREATE FUNCTION public.outbox_pendentes(p_limite integer)
  RETURNS TABLE (tenant_id uuid, id bigint, assunto text, dados jsonb, tentativas integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
    SELECT o.tenant_id, o.id, o.assunto, o.dados, o.tentativas FROM public.outbox o
    WHERE o.publicado_em IS NULL AND o.tentativas < 10 ORDER BY o.id LIMIT p_limite
  $f$;
REVOKE ALL ON FUNCTION public.outbox_pendentes(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.outbox_pendentes(integer) TO esquadro_app;

CREATE SCHEMA producao;
GRANT USAGE ON SCHEMA producao TO esquadro_app;

CREATE TABLE producao.ordem (
  tenant_id     uuid        NOT NULL,
  id            uuid        NOT NULL,
  numero        integer     NOT NULL CHECK (numero >= 1),
  orcamento_id  uuid        NOT NULL,
  projeto_id    text        NOT NULL,
  projeto_rev   integer     NOT NULL,
  versao        integer     NOT NULL,
  status        text        NOT NULL CHECK (status IN ('a_fazer', 'em_producao', 'pronta', 'entregue', 'cancelada')),
  criada_em     timestamptz NOT NULL DEFAULT now(),
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, orcamento_id),   -- idempotência: uma ordem por versão aprovada
  UNIQUE (tenant_id, numero),
  FOREIGN KEY (tenant_id, orcamento_id) REFERENCES comercial.orcamento (tenant_id, id)
);
CREATE TABLE producao.ordem_evento (
  tenant_id uuid        NOT NULL,
  id        bigint      GENERATED ALWAYS AS IDENTITY,
  ordem_id  uuid        NOT NULL,
  de        text,
  para      text        NOT NULL,
  em        timestamptz NOT NULL DEFAULT now(),
  autor     text        NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, ordem_id) REFERENCES producao.ordem (tenant_id, id)
);
ALTER TABLE producao.ordem        ENABLE ROW LEVEL SECURITY;
ALTER TABLE producao.ordem        FORCE  ROW LEVEL SECURITY;
ALTER TABLE producao.ordem_evento ENABLE ROW LEVEL SECURITY;
ALTER TABLE producao.ordem_evento FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON producao.ordem        TO esquadro_app USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
CREATE POLICY isolamento ON producao.ordem_evento TO esquadro_app USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
GRANT SELECT, INSERT ON producao.ordem TO esquadro_app;
GRANT UPDATE (status, atualizada_em) ON producao.ordem TO esquadro_app;   -- só o status muda; o resto é imutável
GRANT SELECT, INSERT ON producao.ordem_evento TO esquadro_app;
`,
  },
  {
    versao: 6,
    nome: "perfil da empresa e configuração comercial padrão (SPEC-007 R24–R26, ADR-0020 §8)",
    sql: `
-- Uma linha por empresa, criada no primeiro salvamento (upsert). Sem linha, a leitura devolve o padrão.
CREATE SCHEMA empresa;
GRANT USAGE ON SCHEMA empresa TO esquadro_app;

CREATE TABLE empresa.perfil (
  tenant_id     uuid        PRIMARY KEY,
  nome          text        NOT NULL DEFAULT '' CHECK (length(nome) <= 80),
  razao_social  text        CHECK (length(razao_social) <= 120),
  documento     text        CHECK (documento ~ '^([0-9]{11}|[0-9]{14})$'),
  telefone      text        CHECK (length(telefone) <= 30),
  email         text        CHECK (length(email) <= 120),
  endereco      text        CHECK (length(endereco) <= 200),
  cor           text        CHECK (cor ~ '^#[0-9a-f]{6}$'),
  config        jsonb       CHECK (config IS NULL OR jsonb_typeof(config) = 'object'),
  -- logo: os quatro campos andam juntos (todos nulos ou todos preenchidos)
  logo          bytea       CHECK (octet_length(logo) BETWEEN 1 AND 262144),
  logo_tipo     text        CHECK (logo_tipo IN ('image/png', 'image/jpeg', 'image/webp')),
  logo_hash     text        CHECK (logo_hash ~ '^[0-9a-f]{64}$'),
  logo_largura  integer     CHECK (logo_largura BETWEEN 1 AND 1024),
  logo_altura   integer     CHECK (logo_altura BETWEEN 1 AND 1024),
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nulls(logo, logo_tipo, logo_hash, logo_largura, logo_altura) IN (0, 5))
);
ALTER TABLE empresa.perfil ENABLE ROW LEVEL SECURITY;
ALTER TABLE empresa.perfil FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON empresa.perfil TO esquadro_app
  USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
-- Sem DELETE: remover a logo é UPDATE para nulo; o perfil acompanha a empresa.
GRANT SELECT, INSERT, UPDATE ON empresa.perfil TO esquadro_app;
`,
  },
  {
    versao: 7,
    nome: "assinatura da empresa e contagem de projetos ativos (SPEC-007 R9–R11, ADR-0021)",
    sql: `
-- Só fatos (Z29): o plano efetivo é calculado na leitura. Uma linha por empresa, criada no primeiro acesso (R9a).
CREATE SCHEMA assinatura;
GRANT USAGE ON SCHEMA assinatura TO esquadro_app;

CREATE TABLE assinatura.assinatura (
  tenant_id     uuid        PRIMARY KEY,
  fim_teste     timestamptz NOT NULL,
  plano_pago    text        CHECK (plano_pago IN ('oficina', 'industria')),
  fim_pago      timestamptz,
  criada_em     timestamptz NOT NULL DEFAULT now(),
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  CHECK ((plano_pago IS NULL) = (fim_pago IS NULL))
);
ALTER TABLE assinatura.assinatura ENABLE ROW LEVEL SECURITY;
ALTER TABLE assinatura.assinatura FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON assinatura.assinatura TO esquadro_app
  USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
-- F3.5a: só leitura e criação. A extensão do pago (UPDATE) chega com a cobrança (F3.5b), junto com a tabela de créditos.
GRANT SELECT, INSERT ON assinatura.assinatura TO esquadro_app;

-- Contagem dos projetos ativos (R9c) sem varrer os arquivados.
CREATE INDEX projeto_ativos ON projeto (tenant_id) WHERE NOT arquivado;
`,
  },
  {
    versao: 8,
    nome: "cobranças e créditos da assinatura (SPEC-007 R10–R10a, Z30, ADR-0021 §6)",
    sql: `
-- Cobrança = um link do Checkout da InfinitePay (id = order_nsu). Imutável: o link nasce junto com a linha.
CREATE TABLE assinatura.cobranca (
  id         uuid        PRIMARY KEY,
  tenant_id  uuid        NOT NULL,
  plano      text        NOT NULL CHECK (plano IN ('oficina', 'industria')),
  ciclo      text        NOT NULL CHECK (ciclo IN ('mensal', 'anual')),
  valor      integer     NOT NULL CHECK (valor >= 100),
  url        text        NOT NULL CHECK (url ~ '^https://' AND length(url) <= 500),
  criada_em  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cobranca_recentes ON assinatura.cobranca (tenant_id, criada_em DESC);

-- Z30: cada cobrança e cada transação da InfinitePay creditam no máximo uma vez. As UNIQUE valem entre empresas
-- (restrições não passam pelo RLS): uma transação de uma empresa nunca credita outra.
CREATE TABLE assinatura.credito (
  cobranca_id     uuid        PRIMARY KEY REFERENCES assinatura.cobranca (id),
  tenant_id       uuid        NOT NULL,
  transacao       text        NOT NULL UNIQUE CHECK (length(transacao) BETWEEN 1 AND 200),
  slug            text        NOT NULL CHECK (length(slug) BETWEEN 1 AND 200),
  valor_pago      integer     NOT NULL CHECK (valor_pago >= 0),
  metodo          text        CHECK (length(metodo) <= 40),
  parcelas        integer     CHECK (parcelas BETWEEN 1 AND 12),
  origem          text        NOT NULL CHECK (origem IN ('webhook', 'retorno')),
  fim_pago_antes  timestamptz,
  fim_pago_depois timestamptz NOT NULL,
  creditado_em    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE assinatura.cobranca ENABLE ROW LEVEL SECURITY;
ALTER TABLE assinatura.cobranca FORCE  ROW LEVEL SECURITY;
ALTER TABLE assinatura.credito  ENABLE ROW LEVEL SECURITY;
ALTER TABLE assinatura.credito  FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON assinatura.cobranca TO esquadro_app USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
CREATE POLICY isolamento ON assinatura.credito  TO esquadro_app USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
-- Append-only para a aplicação; só o fim do pago (e o plano pago) da assinatura mudam, e só junto de um crédito.
GRANT SELECT, INSERT ON assinatura.cobranca TO esquadro_app;
GRANT SELECT, INSERT ON assinatura.credito  TO esquadro_app;
GRANT UPDATE (plano_pago, fim_pago, atualizada_em) ON assinatura.assinatura TO esquadro_app;

-- Único ponto sem empresa definida (o webhook): devolve SÓ a empresa dona de uma cobrança.
-- A função roda como esquadro_dono, que também passa pelo RLS (FORCE): esta política deixa ele ler as cobranças.
CREATE POLICY empresa_da_cobranca ON assinatura.cobranca FOR SELECT TO esquadro_dono USING (true);
CREATE FUNCTION assinatura.empresa_da_cobranca(p_id uuid)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
    SELECT c.tenant_id FROM assinatura.cobranca c WHERE c.id = p_id
  $f$;
REVOKE ALL ON FUNCTION assinatura.empresa_da_cobranca(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION assinatura.empresa_da_cobranca(uuid) TO esquadro_app;
`,
  },
  {
    versao: 9,
    nome: "consumo de créditos de IA por empresa e mês (SPEC-006 R6, Z38, ADR-0023 §6)",
    sql: `
-- Um débito por execução da IA (PK = idempotência). Valores em décimos de crédito; o mês é o de Brasília (AAAA-MM).
-- O limite NÃO é guardado: sai do plano efetivo no instante do débito (Z29). Estorno só marca estornado_em.
CREATE TABLE assinatura.consumo_ia (
  tenant_id    uuid        NOT NULL,
  execucao_id  uuid        NOT NULL,
  tipo         text        NOT NULL CHECK (tipo IN ('geracao', 'revisao', 'pergunta')),
  decimos      integer     NOT NULL CHECK (decimos > 0),
  mes          text        NOT NULL CHECK (mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  criado_em    timestamptz NOT NULL,
  estornado_em timestamptz,
  PRIMARY KEY (tenant_id, execucao_id)
);
CREATE INDEX consumo_ia_mes ON assinatura.consumo_ia (tenant_id, mes) WHERE estornado_em IS NULL;

ALTER TABLE assinatura.consumo_ia ENABLE ROW LEVEL SECURITY;
ALTER TABLE assinatura.consumo_ia FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON assinatura.consumo_ia TO esquadro_app
  USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
-- Sem DELETE: o estorno é a única mudança, e é definitiva (o gatilho abaixo impede desfazer ou alterar o débito).
GRANT SELECT, INSERT ON assinatura.consumo_ia TO esquadro_app;
GRANT UPDATE (estornado_em) ON assinatura.consumo_ia TO esquadro_app;

CREATE FUNCTION assinatura.consumo_ia_so_estorno() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF OLD.estornado_em IS NOT NULL OR NEW.estornado_em IS NULL THEN
    RAISE EXCEPTION 'consumo de IA: o estorno é definitivo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER consumo_ia_so_estorno BEFORE UPDATE ON assinatura.consumo_ia
  FOR EACH ROW EXECUTE FUNCTION assinatura.consumo_ia_so_estorno();
`,
  },
  {
    versao: 10,
    nome: "base de conhecimento: fichas técnicas da empresa e boas práticas globais (SPEC-006 R7, R21, Z40, ADR-0024)",
    sql: `
-- Módulo de conhecimento (F5.3, monolito modular): esquema próprio, extraível para um serviço depois.
-- Busca full-text com dicionário portuguese sobre o texto SEM acentos, calculado na aplicação (sem a extensão unaccent).
CREATE SCHEMA conhecimento;
GRANT USAGE ON SCHEMA conhecimento TO esquadro_app;

-- Ficha técnica enviada pela empresa: só o texto extraído no navegador (o PDF nunca chega ao servidor).
CREATE TABLE conhecimento.documento (
  tenant_id    uuid        NOT NULL,
  id           uuid        NOT NULL,
  titulo       text        NOT NULL CHECK (length(titulo) BETWEEN 1 AND 160),
  nome_arquivo text        NOT NULL CHECK (length(nome_arquivo) BETWEEN 1 AND 200),
  paginas      integer     NOT NULL CHECK (paginas BETWEEN 1 AND 200),
  caracteres   integer     NOT NULL CHECK (caracteres BETWEEN 1 AND 400000),
  trechos      integer     NOT NULL CHECK (trechos >= 1),
  criado_em    timestamptz NOT NULL DEFAULT now(),
  criado_por   text        NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX documento_recentes ON conhecimento.documento (tenant_id, criado_em DESC);

CREATE TABLE conhecimento.trecho (
  tenant_id    uuid    NOT NULL,
  documento_id uuid    NOT NULL,
  ordem        integer NOT NULL CHECK (ordem >= 0),
  pagina       integer NOT NULL CHECK (pagina >= 1),
  texto        text    NOT NULL CHECK (length(texto) BETWEEN 1 AND 1200),
  texto_busca  text    NOT NULL,
  busca        tsvector GENERATED ALWAYS AS (to_tsvector('portuguese', texto_busca)) STORED,
  PRIMARY KEY (tenant_id, documento_id, ordem),
  FOREIGN KEY (tenant_id, documento_id) REFERENCES conhecimento.documento (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX trecho_busca ON conhecimento.trecho USING gin (busca);

ALTER TABLE conhecimento.documento ENABLE ROW LEVEL SECURITY;
ALTER TABLE conhecimento.documento FORCE  ROW LEVEL SECURITY;
ALTER TABLE conhecimento.trecho    ENABLE ROW LEVEL SECURITY;
ALTER TABLE conhecimento.trecho    FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON conhecimento.documento TO esquadro_app
  USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
CREATE POLICY isolamento ON conhecimento.trecho TO esquadro_app
  USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
-- Sem UPDATE: um documento é gravado inteiro e apagado de verdade (R21, sem lixeira); os trechos saem em CASCADE.
GRANT SELECT, INSERT, DELETE ON conhecimento.documento TO esquadro_app;
GRANT SELECT, INSERT, DELETE ON conhecimento.trecho    TO esquadro_app;

-- Boas práticas globais (services/projeto-svc/conhecimento/*.md): sem empresa, valem para todas.
-- Só o papel dono escreve (sincronização no início do serviço, por hash do arquivo); a aplicação só lê.
CREATE TABLE conhecimento.trecho_global (
  arquivo     text    NOT NULL CHECK (arquivo ~ '^[a-z0-9][a-z0-9-]{0,80}[.]md$'),
  hash        text    NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  ordem       integer NOT NULL CHECK (ordem >= 0),
  titulo      text    NOT NULL CHECK (length(titulo) BETWEEN 1 AND 200),
  texto       text    NOT NULL CHECK (length(texto) BETWEEN 1 AND 1200),
  texto_busca text    NOT NULL,
  busca       tsvector GENERATED ALWAYS AS (to_tsvector('portuguese', texto_busca)) STORED,
  PRIMARY KEY (arquivo, ordem)
);
CREATE INDEX trecho_global_busca ON conhecimento.trecho_global USING gin (busca);
GRANT SELECT ON conhecimento.trecho_global TO esquadro_app;
`,
  },
  {
    versao: 11,
    nome: "mapa de compatibilidade: arestas curadas pela empresa (SPEC-006 R8, R22–R24, Z41, ADR-0025)",
    sql: `
-- Camada curada do mapa (F5.4). A camada derivada (fita, furação) não é gravada: o core a calcula do catálogo.
-- A validação é a do core (validarAresta, Z41a) na gravação; os CHECKs abaixo só garantem a forma.
-- Referências: as mesmas do catálogo efetivo (base do core + itens da empresa), sem chave estrangeira, porque o item
-- pode sair do catálogo depois e a aresta continua gravada (os usos a ignoram, R8).
CREATE TABLE catalogo.compatibilidade (
  tenant_id  uuid        NOT NULL,
  id         uuid        NOT NULL,
  -- Ordem de cadastro estável (a gravação é serializada pela trava consultiva da empresa).
  ordem      bigint      GENERATED ALWAYS AS IDENTITY,
  tipo       text        NOT NULL CHECK (tipo IN ('substitui', 'incompativel_com', 'exige')),
  de         text        NOT NULL CHECK (length(de) BETWEEN 1 AND 64),
  para       text        CHECK (para IS NULL OR length(para) BETWEEN 1 AND 64),
  requisito  jsonb       CHECK (requisito IS NULL OR (jsonb_typeof(requisito) = 'object'
                                AND requisito->>'tipo' IN ('espessura_porta', 'comprimentos_corredica'))),
  nota       text        CHECK (nota IS NULL OR length(nota) BETWEEN 1 AND 300),
  criado_em  timestamptz NOT NULL DEFAULT now(),
  criado_por text        NOT NULL,
  PRIMARY KEY (tenant_id, id),
  -- exige: sem destino e com requisito; substitui e incompativel_com: com destino, sem requisito e sem laço.
  CHECK ((tipo = 'exige') = (para IS NULL)),
  CHECK ((tipo = 'exige') = (requisito IS NOT NULL)),
  CHECK (para IS NULL OR de <> para),
  -- incompativel_com é simétrica: uma só forma gravada, de < para (comparação por bytes, como compararRef do core).
  CHECK (tipo <> 'incompativel_com' OR de COLLATE "C" < para COLLATE "C")
);
-- Sem duplicata (Z41a): chave = (tipo, de, para, tipo do requisito), por empresa.
CREATE UNIQUE INDEX compatibilidade_chave ON catalogo.compatibilidade
  (tenant_id, tipo, de, coalesce(para, ''), coalesce(requisito->>'tipo', ''));
CREATE INDEX compatibilidade_ordem ON catalogo.compatibilidade (tenant_id, ordem);

ALTER TABLE catalogo.compatibilidade ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogo.compatibilidade FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON catalogo.compatibilidade TO esquadro_app
  USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
-- Sem UPDATE: uma aresta é cadastrada inteira e removida de verdade (para mudar, remove e cadastra de novo).
GRANT SELECT, INSERT, DELETE ON catalogo.compatibilidade TO esquadro_app;
`,
  },
  {
    versao: 12,
    nome: "créditos de IA: tipo sugestao (sugerir item de catálogo; SPEC-006 R6, R26, ADR-0027)",
    sql: `
-- A migração 9 criou o CHECK sem nome (o Postgres o chamou de consumo_ia_tipo_check). Para não depender do nome
-- automático, remove todo CHECK de coluna única sobre "tipo" e cria de novo, agora com nome fixo.
DO $m$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT con.conname FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
    WHERE con.conrelid = 'assinatura.consumo_ia'::regclass AND con.contype = 'c'
      AND array_length(con.conkey, 1) = 1 AND att.attname = 'tipo'
  LOOP
    EXECUTE format('ALTER TABLE assinatura.consumo_ia DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$m$;
ALTER TABLE assinatura.consumo_ia ADD CONSTRAINT consumo_ia_tipo_check
  CHECK (tipo IN ('geracao', 'revisao', 'pergunta', 'sugestao'));
`,
  },
  {
    versao: 13,
    nome: "créditos de IA: tipo rascunho (rascunho por fotos; SPEC-006 R6, R27, ADR-0028)",
    sql: `
-- A migração 12 deu nome fixo ao CHECK do tipo; aqui ele é recriado com o tipo rascunho (2 créditos, F5.7).
ALTER TABLE assinatura.consumo_ia DROP CONSTRAINT consumo_ia_tipo_check;
ALTER TABLE assinatura.consumo_ia ADD CONSTRAINT consumo_ia_tipo_check
  CHECK (tipo IN ('geracao', 'revisao', 'pergunta', 'sugestao', 'rascunho'));
`,
  },
  {
    versao: 14,
    nome: "planos Bronze, Prata e Ouro; marca de exclusão do teste; projetos criados no mês (SPEC-007 R9–R11a v1.5, Z48, ADR-0031)",
    sql: `
-- 1) Ids de plano: oficina → prata, industria → ouro (ADR-0031 §1). A cobrança nunca abriu, então não deve haver
--    linhas com ids antigos; a troca é feita mesmo assim, por segurança, antes de trocar os CHECK.
--    Os CHECK da migração 7 e 8 não têm nome fixo: remove todo CHECK de coluna única sobre "plano"/"plano_pago".
DO $m$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT con.conrelid::regclass AS tabela, con.conname FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
    WHERE con.contype = 'c' AND array_length(con.conkey, 1) = 1
      AND ((con.conrelid = 'assinatura.assinatura'::regclass AND att.attname = 'plano_pago')
        OR (con.conrelid = 'assinatura.cobranca'::regclass AND att.attname = 'plano'))
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tabela, r.conname);
  END LOOP;
END
$m$;
-- O dono das tabelas também passa pelo RLS (FORCE) e não tem política de UPDATE: sem isto, os UPDATE abaixo
-- não veriam linha nenhuma. O FORCE volta na mesma transação.
ALTER TABLE assinatura.assinatura NO FORCE ROW LEVEL SECURITY;
ALTER TABLE assinatura.cobranca   NO FORCE ROW LEVEL SECURITY;
UPDATE assinatura.assinatura SET plano_pago = CASE plano_pago WHEN 'oficina' THEN 'prata' WHEN 'industria' THEN 'ouro' ELSE plano_pago END
  WHERE plano_pago IN ('oficina', 'industria');
UPDATE assinatura.cobranca SET plano = CASE plano WHEN 'oficina' THEN 'prata' WHEN 'industria' THEN 'ouro' ELSE plano END
  WHERE plano IN ('oficina', 'industria');
ALTER TABLE assinatura.assinatura FORCE ROW LEVEL SECURITY;
ALTER TABLE assinatura.cobranca   FORCE ROW LEVEL SECURITY;
ALTER TABLE assinatura.assinatura ADD CONSTRAINT assinatura_plano_pago_check CHECK (plano_pago IN ('bronze', 'prata', 'ouro'));
ALTER TABLE assinatura.cobranca   ADD CONSTRAINT cobranca_plano_check       CHECK (plano IN ('bronze', 'prata', 'ouro'));

-- 2) R9a / R11a: marca gravada uma vez (F8.2). Empresas existentes ficam false e nunca são excluídas por essa regra.
--    A aplicação não ganha UPDATE nesta coluna (o GRANT de UPDATE da migração 8 é por coluna).
ALTER TABLE assinatura.assinatura ADD COLUMN excluir_ao_fim_do_teste boolean NOT NULL DEFAULT false;

-- 3) Z48: projetos criados no mês. Não há exclusão física de projeto pela API (arquivar só marca), então a contagem
--    sai da própria tabela, pela coluna criado_em, que existe desde a migração 1 (NOT NULL DEFAULT now()) e já está
--    preenchida para os projetos antigos: nada a recalcular. Índice para contar o mês sem varrer a empresa inteira.
CREATE INDEX projeto_criados ON projeto (tenant_id, criado_em);

-- 4) consumo_ia_tipo_check continua com os mesmos tipos (geracao, revisao, pergunta, sugestao, rascunho):
--    só o custo mudou (1 consulta = 10 décimos), e ele vem do core, não do banco.
`,
  },
  {
    versao: 15,
    nome: "exclusão da conta de teste nunca paga: organização, marca imutável, registro e função de exclusão (SPEC-007 R11a, Z47, ADR-0031)",
    sql: `
-- F8.2. Quem apaga é a função SECURITY DEFINER assinatura.excluir_conta_de_teste, dona = esquadro_dono (o papel das
-- migrações). A aplicação (esquadro_app) continua sem DELETE nas tabelas append-only e só ganha EXECUTE nesta função,
-- que confere de novo a regra (Z47) com a assinatura travada. O RLS continua forçado em todas as tabelas: o dono só
-- enxerga, na política exclusao_teste, a empresa que a própria função marcou em app.exclusao_tenant.

-- 1) Organização do Zitadel (o tenant é um UUIDv5 dela, sem volta): a remoção no cadastro-svc precisa do id.
ALTER TABLE assinatura.assinatura ADD COLUMN organizacao text CHECK (organizacao ~ '^[0-9]{1,30}$');

-- 2) A marca (e a organização) são gravadas na criação e nunca mudam (Z47). A aplicação já não tem UPDATE nessas
--    colunas (GRANT por coluna da migração 8); o gatilho vale também para o dono.
CREATE FUNCTION assinatura.marca_imutavel() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.excluir_ao_fim_do_teste IS DISTINCT FROM OLD.excluir_ao_fim_do_teste OR NEW.organizacao IS DISTINCT FROM OLD.organizacao THEN
    RAISE EXCEPTION 'assinatura: a marca de exclusão e a organização não mudam depois da criação' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER marca_imutavel BEFORE UPDATE ON assinatura.assinatura FOR EACH ROW EXECUTE FUNCTION assinatura.marca_imutavel();

-- 3) Registro mínimo de cada exclusão (auditoria, sem dados pessoais): empresa, organização, instante, motivo, se falta
--    remover a organização no Zitadel e os ids das cobranças apagadas (order_nsu: para estornar um pagamento que chegue
--    depois). Tabela de manutenção, sem dados de negócio: sem RLS; a aplicação lê e só marca o Zitadel como feito.
CREATE TABLE assinatura.exclusoes_conta (
  tenant_id           uuid        PRIMARY KEY,
  organizacao         text        NOT NULL CHECK (organizacao ~ '^[0-9]{1,30}$'),
  excluida_em         timestamptz NOT NULL DEFAULT now(),
  motivo              text        NOT NULL CHECK (motivo IN ('teste_nao_pago')),
  zitadel_pendente    boolean     NOT NULL DEFAULT true,
  zitadel_removida_em timestamptz,
  cobrancas           uuid[]      NOT NULL DEFAULT '{}',
  CHECK (zitadel_pendente = (zitadel_removida_em IS NULL))
);
CREATE INDEX exclusoes_conta_pendentes ON assinatura.exclusoes_conta (excluida_em) WHERE zitadel_pendente;
GRANT SELECT ON assinatura.exclusoes_conta TO esquadro_app;
GRANT UPDATE (zitadel_pendente, zitadel_removida_em) ON assinatura.exclusoes_conta TO esquadro_app;

-- 4) Conta excluída não renasce: o token de acesso ainda vale até 15 min, e o primeiro acesso criaria um teste novo.
--    SQLSTATE próprio (EQ410) → 410 CONTA_EXCLUIDA na API.
CREATE FUNCTION assinatura.conta_nao_excluida() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM assinatura.exclusoes_conta e WHERE e.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'conta excluída' USING ERRCODE = 'EQ410';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER conta_nao_excluida BEFORE INSERT ON assinatura.assinatura FOR EACH ROW EXECUTE FUNCTION assinatura.conta_nao_excluida();

-- 5) Visão do dono das tabelas durante a exclusão: SÓ a empresa em app.exclusao_tenant (vazia fora da função).
--    WITH CHECK (false): por esta política o dono não insere nem altera nada.
CREATE FUNCTION assinatura.tenant_em_exclusao() RETURNS uuid LANGUAGE sql STABLE AS $f$
  SELECT nullif(current_setting('app.exclusao_tenant', true), '')::uuid
$f$;
DO $m$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'comercial.link_publico', 'producao.ordem_evento', 'producao.ordem', 'comercial.orcamento_evento', 'comercial.orcamento',
    'public.op_log_recebido', 'public.projeto_revisao', 'public.projeto', 'catalogo.item_historico', 'catalogo.item',
    'catalogo.compatibilidade', 'conhecimento.trecho', 'conhecimento.documento', 'empresa.perfil', 'public.outbox',
    'assinatura.consumo_ia', 'assinatura.credito', 'assinatura.cobranca', 'assinatura.assinatura'
  ] LOOP
    EXECUTE format('CREATE POLICY exclusao_teste ON %s FOR ALL TO esquadro_dono USING (tenant_id = assinatura.tenant_em_exclusao()) WITH CHECK (false)', t);
  END LOOP;
END
$m$;
-- Candidatas (sem empresa definida): o dono lê só as assinaturas marcadas, e só pela função abaixo.
CREATE POLICY candidatas_exclusao ON assinatura.assinatura FOR SELECT TO esquadro_dono USING (excluir_ao_fim_do_teste);

-- 6) Candidatas à exclusão: marcadas, sem pagamento e com 24 h do fim do teste (a regra completa é conferida de novo,
--    com a cortesia da configuração, na aplicação e dentro da função de exclusão).
CREATE FUNCTION assinatura.candidatas_exclusao_teste(p_limite integer)
  RETURNS TABLE (tenant_id uuid, organizacao text, fim_teste timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
    SELECT a.tenant_id, a.organizacao, a.fim_teste FROM assinatura.assinatura a
    WHERE a.excluir_ao_fim_do_teste AND a.plano_pago IS NULL AND a.fim_pago IS NULL AND a.organizacao IS NOT NULL
      AND a.fim_teste + interval '24 hours' <= now()
    ORDER BY a.fim_teste LIMIT p_limite
  $f$;
REVOKE ALL ON FUNCTION assinatura.candidatas_exclusao_teste(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION assinatura.candidatas_exclusao_teste(integer) TO esquadro_app;

-- 7) A exclusão (Z47). Resultado: 'excluida', 'repetida' (já excluída: apaga de novo o que tiver voltado, sem mexer no
--    registro), 'empresa_ocupada' (a trava da empresa está com uma confirmação de pagamento — o pagamento vence — ou com
--    outra exclusão) ou 'nao_excluivel'. Tudo numa transação: ou some tudo, ou nada.
CREATE FUNCTION assinatura.excluir_conta_de_teste(p_tenant uuid, p_organizacao text, p_cortesia boolean)
  RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  -- Ordem das chaves estrangeiras (filhas antes das mães).
  tabelas constant text[] := ARRAY[
    'comercial.link_publico', 'producao.ordem_evento', 'producao.ordem', 'comercial.orcamento_evento', 'comercial.orcamento',
    'public.op_log_recebido', 'public.projeto_revisao', 'public.projeto', 'catalogo.item_historico', 'catalogo.item',
    'catalogo.compatibilidade', 'conhecimento.trecho', 'conhecimento.documento', 'empresa.perfil', 'public.outbox',
    'assinatura.consumo_ia', 'assinatura.credito', 'assinatura.cobranca', 'assinatura.assinatura'];
  faltando text;
  a record;
  v_cobrancas uuid[];
  t text;
  resultado text;
BEGIN
  -- Guarda: toda tabela com tenant_id precisa estar na lista. Tabela nova esquecida derruba a exclusão (nada apagado)
  -- em vez de deixar dados da empresa para trás.
  SELECT string_agg(x.nome, ', ') INTO faltando FROM (
    SELECT n.nspname || '.' || c.relname AS nome FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute att ON att.attrelid = c.oid AND att.attname = 'tenant_id' AND NOT att.attisdropped
    WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'
  ) x WHERE x.nome <> ALL (tabelas || 'assinatura.exclusoes_conta'::text);
  IF faltando IS NOT NULL THEN
    RAISE EXCEPTION 'exclusão de conta: tabelas com tenant_id fora da lista: %', faltando;
  END IF;
  IF p_tenant IS NULL OR p_organizacao IS NULL THEN RETURN 'nao_excluivel'; END IF;

  -- Uma confirmação de pagamento em andamento (trava compartilhada da empresa) vence: esta volta pula a empresa.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('esquadro:pagamento:' || p_tenant::text, 0)) THEN
    RETURN 'empresa_ocupada';
  END IF;

  -- app.tenant_id: as políticas "isolamento" que valem para todos os papéis chamam tenant_atual(), que recusa sem ele.
  PERFORM set_config('app.tenant_id', p_tenant::text, true);
  PERFORM set_config('app.exclusao_tenant', p_tenant::text, true);

  IF EXISTS (SELECT 1 FROM assinatura.exclusoes_conta e WHERE e.tenant_id = p_tenant) THEN
    resultado := 'repetida';
  ELSE
    SELECT s.* INTO a FROM assinatura.assinatura s WHERE s.tenant_id = p_tenant FOR UPDATE;
    IF NOT FOUND THEN
      -- Outra execução excluiu enquanto esta esperava a trava da linha.
      resultado := CASE WHEN EXISTS (SELECT 1 FROM assinatura.exclusoes_conta e WHERE e.tenant_id = p_tenant) THEN 'repetida' ELSE 'nao_excluivel' END;
    ELSIF p_cortesia OR NOT a.excluir_ao_fim_do_teste OR a.plano_pago IS NOT NULL OR a.fim_pago IS NOT NULL
       OR a.organizacao IS DISTINCT FROM p_organizacao OR now() < a.fim_teste + interval '24 hours'
       OR EXISTS (SELECT 1 FROM assinatura.credito k WHERE k.tenant_id = p_tenant)
       -- Link de pagamento pedido nas últimas 24 h: a pessoa está pagando; a exclusão espera o webhook.
       OR EXISTS (SELECT 1 FROM assinatura.cobranca k WHERE k.tenant_id = p_tenant AND k.criada_em > now() - interval '24 hours') THEN
      resultado := 'nao_excluivel';
    ELSE
      resultado := 'excluida';
    END IF;
  END IF;

  IF resultado IN ('excluida', 'repetida') THEN
    IF resultado = 'excluida' THEN
      SELECT coalesce(array_agg(k.id ORDER BY k.criada_em), '{}') INTO v_cobrancas FROM assinatura.cobranca k WHERE k.tenant_id = p_tenant;
    END IF;
    FOREACH t IN ARRAY tabelas LOOP
      EXECUTE format('DELETE FROM %s WHERE tenant_id = $1', t) USING p_tenant;
    END LOOP;
    IF resultado = 'excluida' THEN
      INSERT INTO assinatura.exclusoes_conta (tenant_id, organizacao, motivo, cobrancas) VALUES (p_tenant, p_organizacao, 'teste_nao_pago', v_cobrancas);
    END IF;
  END IF;

  PERFORM set_config('app.exclusao_tenant', '', true);
  PERFORM set_config('app.tenant_id', '', true);
  RETURN resultado;
END $f$;
REVOKE ALL ON FUNCTION assinatura.excluir_conta_de_teste(uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION assinatura.excluir_conta_de_teste(uuid, text, boolean) TO esquadro_app;
`,
  },
  {
    versao: 16,
    nome: "e-mail aos donos antes da exclusão: registro dos avisos e condição para excluir (SPEC-007 R11b, Z49, ADR-0032)",
    sql: `
-- 1) Um registro por empresa e tipo de aviso, sem endereço nem nome. aceito_em é SEMPRE o relógio do banco: a aplicação
--    não tem INSERT nessa coluna, nem UPDATE, nem DELETE (não reescreve nem antecipa). anunciada_para é a hora da
--    exclusão escrita no e-mail: a tela mostra a mesma, e a exclusão não acontece antes dela.
CREATE TABLE assinatura.aviso_exclusao (
  tenant_id      uuid        NOT NULL REFERENCES assinatura.assinatura (tenant_id),
  tipo           text        NOT NULL CHECK (tipo IN ('teste_acabando', 'exclusao_24h')),
  anunciada_para timestamptz NOT NULL,
  aceito_em      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, tipo)
);
ALTER TABLE assinatura.aviso_exclusao ENABLE ROW LEVEL SECURITY;
ALTER TABLE assinatura.aviso_exclusao FORCE  ROW LEVEL SECURITY;
CREATE POLICY isolamento ON assinatura.aviso_exclusao TO esquadro_app
  USING (tenant_id = public.tenant_atual()) WITH CHECK (tenant_id = public.tenant_atual());
GRANT SELECT ON assinatura.aviso_exclusao TO esquadro_app;
GRANT INSERT (tenant_id, tipo, anunciada_para) ON assinatura.aviso_exclusao TO esquadro_app;
-- Apagada com a empresa (como as outras, migração 15) e lida, sem empresa definida, só pelas funções abaixo.
CREATE POLICY exclusao_teste ON assinatura.aviso_exclusao FOR ALL TO esquadro_dono
  USING (tenant_id = assinatura.tenant_em_exclusao()) WITH CHECK (false);
CREATE POLICY avisos_devidos ON assinatura.aviso_exclusao FOR SELECT TO esquadro_dono USING (true);

-- 2) Avisos devidos agora (sem empresa definida): marcadas, sem pagamento, com organização e sem o registro do aviso.
--    Ordem aleatória: com mais devidos que o limite, empresas cujo envio falha sempre não bloqueiam as outras.
--    As 72 h são o AVISO_TESTE_DIAS do core (5º dia do teste). A cortesia é da configuração: a aplicação filtra.
CREATE FUNCTION assinatura.avisos_exclusao_devidos(p_limite integer)
  RETURNS TABLE (tenant_id uuid, organizacao text, tipo text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
    SELECT d.tenant_id, d.organizacao, d.tipo FROM (
      SELECT a.tenant_id, a.organizacao, CASE WHEN now() >= a.fim_teste THEN 'exclusao_24h' ELSE 'teste_acabando' END AS tipo
      FROM assinatura.assinatura a
      WHERE a.excluir_ao_fim_do_teste AND a.plano_pago IS NULL AND a.fim_pago IS NULL AND a.organizacao IS NOT NULL
        AND now() >= a.fim_teste - interval '72 hours'
    ) d
    WHERE NOT EXISTS (SELECT 1 FROM assinatura.aviso_exclusao v WHERE v.tenant_id = d.tenant_id AND v.tipo = d.tipo)
    ORDER BY random() LIMIT p_limite
  $f$;
REVOKE ALL ON FUNCTION assinatura.avisos_exclusao_devidos(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION assinatura.avisos_exclusao_devidos(integer) TO esquadro_app;

-- 3) Candidatas: só quem já cumpriu Z49. Sem isso, empresas à espera do aviso (as mais antigas) ocupariam o LIMIT.
CREATE OR REPLACE FUNCTION assinatura.candidatas_exclusao_teste(p_limite integer)
  RETURNS TABLE (tenant_id uuid, organizacao text, fim_teste timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
    SELECT a.tenant_id, a.organizacao, a.fim_teste FROM assinatura.assinatura a
    JOIN assinatura.aviso_exclusao v ON v.tenant_id = a.tenant_id AND v.tipo = 'exclusao_24h'
    WHERE a.excluir_ao_fim_do_teste AND a.plano_pago IS NULL AND a.fim_pago IS NULL AND a.organizacao IS NOT NULL
      AND a.fim_teste + interval '24 hours' <= now()
      AND v.aceito_em <= now() - interval '23 hours' AND v.anunciada_para <= now()
    ORDER BY a.fim_teste LIMIT p_limite
  $f$;

-- 4) A exclusão (Z47 + Z49): igual à da migração 15, com assinatura.aviso_exclusao na lista e a condição do aviso.
--    CREATE OR REPLACE mantém o dono e as permissões. O caminho 'repetida' não muda.
CREATE OR REPLACE FUNCTION assinatura.excluir_conta_de_teste(p_tenant uuid, p_organizacao text, p_cortesia boolean)
  RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  -- Ordem das chaves estrangeiras (filhas antes das mães).
  tabelas constant text[] := ARRAY[
    'comercial.link_publico', 'producao.ordem_evento', 'producao.ordem', 'comercial.orcamento_evento', 'comercial.orcamento',
    'public.op_log_recebido', 'public.projeto_revisao', 'public.projeto', 'catalogo.item_historico', 'catalogo.item',
    'catalogo.compatibilidade', 'conhecimento.trecho', 'conhecimento.documento', 'empresa.perfil', 'public.outbox',
    'assinatura.consumo_ia', 'assinatura.credito', 'assinatura.cobranca', 'assinatura.aviso_exclusao',
    'assinatura.assinatura'];
  faltando text;
  a record;
  v_cobrancas uuid[];
  t text;
  resultado text;
BEGIN
  -- Guarda: toda tabela com tenant_id precisa estar na lista. Tabela nova esquecida derruba a exclusão (nada apagado)
  -- em vez de deixar dados da empresa para trás.
  SELECT string_agg(x.nome, ', ') INTO faltando FROM (
    SELECT n.nspname || '.' || c.relname AS nome FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute att ON att.attrelid = c.oid AND att.attname = 'tenant_id' AND NOT att.attisdropped
    WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'
  ) x WHERE x.nome <> ALL (tabelas || 'assinatura.exclusoes_conta'::text);
  IF faltando IS NOT NULL THEN
    RAISE EXCEPTION 'exclusão de conta: tabelas com tenant_id fora da lista: %', faltando;
  END IF;
  IF p_tenant IS NULL OR p_organizacao IS NULL THEN RETURN 'nao_excluivel'; END IF;

  -- Uma confirmação de pagamento em andamento (trava compartilhada da empresa) vence: esta volta pula a empresa.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('esquadro:pagamento:' || p_tenant::text, 0)) THEN
    RETURN 'empresa_ocupada';
  END IF;

  -- app.tenant_id: as políticas "isolamento" que valem para todos os papéis chamam tenant_atual(), que recusa sem ele.
  PERFORM set_config('app.tenant_id', p_tenant::text, true);
  PERFORM set_config('app.exclusao_tenant', p_tenant::text, true);

  IF EXISTS (SELECT 1 FROM assinatura.exclusoes_conta e WHERE e.tenant_id = p_tenant) THEN
    resultado := 'repetida';
  ELSE
    SELECT s.* INTO a FROM assinatura.assinatura s WHERE s.tenant_id = p_tenant FOR UPDATE;
    IF NOT FOUND THEN
      -- Outra execução excluiu enquanto esta esperava a trava da linha.
      resultado := CASE WHEN EXISTS (SELECT 1 FROM assinatura.exclusoes_conta e WHERE e.tenant_id = p_tenant) THEN 'repetida' ELSE 'nao_excluivel' END;
    ELSIF p_cortesia OR NOT a.excluir_ao_fim_do_teste OR a.plano_pago IS NOT NULL OR a.fim_pago IS NOT NULL
       OR a.organizacao IS DISTINCT FROM p_organizacao OR now() < a.fim_teste + interval '24 hours'
       OR EXISTS (SELECT 1 FROM assinatura.credito k WHERE k.tenant_id = p_tenant)
       -- Z49: sem o e-mail exclusao_24h aceito há 23 h ou mais (e antes da hora anunciada nele), ninguém é excluído.
       OR NOT EXISTS (SELECT 1 FROM assinatura.aviso_exclusao v WHERE v.tenant_id = p_tenant AND v.tipo = 'exclusao_24h'
                        AND v.aceito_em <= now() - interval '23 hours' AND v.anunciada_para <= now())
       -- Link de pagamento pedido nas últimas 24 h: a pessoa está pagando; a exclusão espera o webhook.
       OR EXISTS (SELECT 1 FROM assinatura.cobranca k WHERE k.tenant_id = p_tenant AND k.criada_em > now() - interval '24 hours') THEN
      resultado := 'nao_excluivel';
    ELSE
      resultado := 'excluida';
    END IF;
  END IF;

  IF resultado IN ('excluida', 'repetida') THEN
    IF resultado = 'excluida' THEN
      SELECT coalesce(array_agg(k.id ORDER BY k.criada_em), '{}') INTO v_cobrancas FROM assinatura.cobranca k WHERE k.tenant_id = p_tenant;
    END IF;
    FOREACH t IN ARRAY tabelas LOOP
      EXECUTE format('DELETE FROM %s WHERE tenant_id = $1', t) USING p_tenant;
    END LOOP;
    IF resultado = 'excluida' THEN
      INSERT INTO assinatura.exclusoes_conta (tenant_id, organizacao, motivo, cobrancas) VALUES (p_tenant, p_organizacao, 'teste_nao_pago', v_cobrancas);
    END IF;
  END IF;

  PERFORM set_config('app.exclusao_tenant', '', true);
  PERFORM set_config('app.tenant_id', '', true);
  RETURN resultado;
END $f$;
`,
  },
];
