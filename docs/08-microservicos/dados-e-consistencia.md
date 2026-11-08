# Dados e consistência

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 08 — Microserviços |
| Entradas | [servicos.md](servicos.md), [ADR-0003](../04-arquitetura/adr/ADR-0003-postgres-cloudnativepg.md), [ADR-0012](../04-arquitetura/adr/ADR-0012-outbox-cloudevents.md) |
| Saídas | Migrações por serviço, testes de RLS |
| Critério de saída | Cada serviço com modelo de dados, política RLS e estratégia de consistência |

## 1. Propriedade dos dados

- Um **database lógico por serviço** no cluster CloudNativePG; um usuário por serviço com privilégio só no próprio database.
- **Proibido** ler o database de outro serviço. Dados de outro contexto chegam por API (com `rev`) ou por evento (projeção local).
- Migrações versionadas no repositório do serviço (Drizzle Kit / Alembic), aplicadas por *Job* de pré-sync do Argo CD; padrão *expand → migrate → contract*.

## 2. Multiempresa com RLS

```sql
-- padrão aplicado a toda tabela de negócio
ALTER TABLE projeto ENABLE ROW LEVEL SECURITY;
ALTER TABLE projeto FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento_tenant ON projeto
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);
```

- O repositório abre transação e executa `SET LOCAL app.tenant_id = $1` a partir do token validado. Sem `app.tenant_id` → a consulta falha (o `current_setting` sem `missing_ok` gera erro), nunca retorna tudo.
- O usuário da aplicação **não** é dono das tabelas nem tem `BYPASSRLS`.
- Teste obrigatório (T-SPEC-007-02) por tabela, gerado automaticamente a partir do catálogo do Postgres: toda tabela com `tenant_id` precisa ter política.

## 3. Modelos principais

### projeto-svc
| Tabela | Chave | Observação |
|---|---|---|
| `projeto` | `id` | `tenant_id`, `nome`, `rev_atual`, `arquivado`, cliente cifrado (`cliente_cifrado bytea`) |
| `projeto_revisao` | `(projeto_id, rev)` | `documento jsonb` (ambiente, módulos, config), `autor`, `criado_em` — *append-only* |
| `op_log_pendente` | `(dispositivo_id, seq)` | operações offline recebidas e aplicadas |
| `outbox`, `inbox` | `id` | padrão ADR-0012 |

### engenharia-svc
| Tabela | Chave | Observação |
|---|---|---|
| `resultado_cache` | `(projeto_id, rev, hash_config, estrategia)` | `resultado jsonb`, `core_version`; TTL 30 dias |
| `retalho` | `id` | sobras reaproveitáveis (RF-026) |

### catalogo-svc
| Tabela | Chave | Observação |
|---|---|---|
| `item` | `(tenant_id, ref)` | campos do `ItemCatalogo` |
| `preco` | `id` | histórico (`vigente_desde`), por fornecedor e espessura |
| `conector` | `id` | `segredo_cifrado bytea`, `dek_cifrada bytea`, estado |
| `importacao` | `id` | relatório de linhas |

### comercial-svc
| Tabela | Chave | Observação |
|---|---|---|
| `orcamento` | `id` | `projeto_id`, `versao`, `status`, `snapshot jsonb` imutável após emissão (trigger impede `UPDATE` de `snapshot`/valores quando `status <> 'rascunho'`) |
| `link_publico` | `hash_token` | validade, revogado |
| `aprovacao` | `orcamento_id` | evidências (IP, user agent, data) |
| `assinatura_plano`, `contrato` | `id` | |

### producao-svc / ia-svc
`ordem_producao`, `arquivo_gerado` (chave do objeto, `sha256`); `ia`: `documento`, `chunk` (`embedding vector(1024)`, `tsv tsvector`), `no_grafo`, `aresta_grafo`, `execucao`, `checkpoint` (LangGraph).

## 4. Consistência

| Situação | Estratégia |
|---|---|
| Dentro de um agregado | Transação ACID; concorrência otimista por `rev`/`versao` |
| Estado + evento | Outbox transacional |
| Entre contextos | Eventual, via eventos; leitura com `rev` explícita para evitar *read skew* |
| Fluxo longo (aprovação → produção) | Saga coreografada; compensação por ação humana quando aplicável |
| Duplicidade | `Idempotency-Key` (API) e `inbox` (eventos) |
| Offline | Op-log com número de sequência por dispositivo; resolução "último a escrever vence" por campo + aviso |

## 5. Backup, retenção e LGPD

- PITR com WAL contínuo para storage externo; base backup diário; retenção 30 dias; teste de restauração mensal (ADR-0003).
- MinIO replicado para bucket externo (`mc mirror` agendado, cifrado).
- Revisões de projeto: mantidas enquanto o projeto existir; projetos arquivados há > 3 anos podem ser expurgados com aviso.
- Exclusão de titular (LGPD): apaga `cliente_cifrado` e substitui por marcador; backups expiram naturalmente em 30 dias (documentado na política de privacidade).
