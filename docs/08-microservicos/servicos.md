# Microserviços — catálogo de serviços

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 08 — Microserviços |
| Entradas | [bounded contexts](../04-arquitetura/bounded-contexts.md), [C4 nível 2](../05-c4/c2-containers.md), [contratos](../07-contratos/openapi-guia.md) |
| Saídas | [dados-e-consistencia.md](dados-e-consistencia.md), [frontend.md](frontend.md), [ia-agentes.md](ia-agentes.md), [TDD](../09-qualidade/tdd-estrategia.md) |
| Critério de saída | Todo serviço com dono, dados, contratos, SLO e orçamento de recurso; soma de *requests* ≤ 70 % da VPS |

## 1. Critério de corte

Um serviço existe se tiver **(a)** um bounded context próprio, **(b)** dados próprios e **(c)** um motivo operacional (segurança, escala ou ritmo de mudança distintos). Não criamos serviço por entidade nem por camada.

## 2. Ficha dos serviços

| Serviço | Contexto | Linguagem | Responsabilidade | Dados | API | Publica | Consome |
|---|---|---|---|---|---|---|---|
| **bff** | Borda | TS / Fastify | Sessão OIDC, agregação, rate limit, limites de plano, SSE para notificações | Valkey (sessão) | `/v1/*` público | — | `producao.arquivo.gerado` |
| **projeto-svc** | Projeto | TS | Projetos, módulos, revisões append-only, sync do op-log, importação do protótipo | `projeto` | `/v1/projetos*` | `projeto.*` | — |
| **engenharia-svc** (adiado: o corte otimizado roda no core, [ADR-0022](../04-arquitetura/adr/ADR-0022-corte-otimizado-no-core.md)) | Engenharia | TS + `@esquadro/core` | Peças, ferragens, validação, corte rápido/otimizado, cache por hash | `engenharia` (cache, retalhos) | `/v1/engenharia/*`, `/v1/corte/*` | `engenharia.corte.*` | `projeto.atualizado`, `corte.solicitado` |
| **catalogo-svc** | Catálogo | TS | Itens, importação, preços históricos, conectores, cofre de credenciais | `catalogo`, Valkey | `/v1/catalogo/*`, `/v1/conectores*` | `catalogo.*` | — |
| **comercial-svc** | Comercial | TS | Orçamentos versionados, proposta PDF, link público, aprovação, planos/cobrança, contrato | `comercial`, MinIO | `/v1/orcamentos*`, `/v1/publico/*`, webhooks | `comercial.*` | `catalogo.preco.alterado`, `producao.ordem.*` |
| **producao-svc** | Produção | TS | Ordem de produção, CSV, DXF, etiquetas, book, exportadores CNC | `producao`, MinIO | `/v1/exportacoes`, `/v1/jobs/*` | `producao.*` | `comercial.orcamento.aprovado` |
| **ia-svc** | IA | Python / FastAPI | Grafos LangGraph, RAG, GraphRAG, ingestão, servidor MCP, evals | `ia` (+pgvector, checkpoints) | `/v1/ia/*`, `/mcp` | `ia.*` | `projeto.atualizado`, `catalogo.preco.alterado` |
| **keycloak** | Identidade | Java | OIDC, organizações, MFA, OAuth 2.1 para MCP | `keycloak` | `auth.` | — | — |

## 3. Orçamento de recursos na VPS (KVM 8: 8 vCPU / 32 GB)

| Componente | Réplicas | CPU request | CPU limit | Mem request | Mem limit |
|---|---|---|---|---|---|
| bff | 2 | 100m | 500m | 128Mi | 256Mi |
| projeto-svc | 1 | 100m | 500m | 128Mi | 256Mi |
| engenharia-svc | 1 (HPA → 3) | 250m | 1500m | 256Mi | 768Mi |
| catalogo-svc | 1 | 100m | 500m | 128Mi | 256Mi |
| comercial-svc | 1 | 100m | 500m | 128Mi | 256Mi |
| producao-svc | 1 | 100m | 1000m | 192Mi | 512Mi |
| ia-svc | 1 | 250m | 1000m | 512Mi | 1Gi |
| Gotenberg | 1 | 100m | 1000m | 256Mi | 1Gi |
| Keycloak | 1 | 250m | 1000m | 768Mi | 1Gi |
| PostgreSQL (CNPG) | 1 + 1 | 500m | 2000m | 2Gi | 4Gi (cada) |
| NATS | 1 | 100m | 500m | 128Mi | 512Mi |
| Valkey | 1 | 50m | 250m | 128Mi | 512Mi |
| MinIO | 1 | 100m | 500m | 256Mi | 1Gi |
| Observabilidade (Collector, Prometheus, Loki, Tempo, Grafana) | — | 600m | 2500m | 3Gi | 5Gi |
| Argo CD + Kyverno + cert-manager + Sealed Secrets | — | 300m | 1500m | 1Gi | 2Gi |
| Sistema (k3s, Traefik, CoreDNS) | — | 400m | — | 1Gi | — |
| **Total de requests** | | **≈ 4,0 vCPU (50 %)** | | **≈ 12 GiB (38 %)** | |

Margem livre para HPA, *jobs* e picos; RNF-071 (≤ 70 %) atendido. Política no CI soma os *requests* dos manifests e falha acima do limite.

## 4. Padrão interno de todo serviço TS

```
services/<nome>/
  src/
    domain/           entidades, value objects, regras (sem framework)
    application/      casos de uso, portas (interfaces)
    adapters/
      in/http/        rotas Fastify geradas do OpenAPI + handlers
      in/events/      consumidores NATS
      out/db/         repositórios Drizzle + migrações
      out/events/     outbox relay
      out/http/       clientes de outros serviços (gerados) + resiliência
    config/           env validado por Zod (12-factor)
    main.ts           bootstrap: OTel primeiro, depois app
  test/  unit/ integration/ (Testcontainers) contract/ (Pact) acceptance/ (Gherkin)
  Dockerfile          multi-stage, distroless, usuário não-root
  helm/               valores padrão do chart comum
```

O `ia-svc` segue a mesma divisão em Python (`domain/`, `application/`, `adapters/`), com `uv`, `ruff`, `mypy --strict`.

## 5. Requisitos operacionais comuns (*chassis*)

Todo serviço **deve**: expor `/healthz` (liveness) e `/readyz` (readiness verificando banco/NATS), métricas OTel, logs JSON; ler config só de ambiente; encerrar graciosamente em `SIGTERM` (≤ 20 s, drenando consumidores); rodar como usuário não-root com *filesystem* somente leitura; ter `PodDisruptionBudget`, `NetworkPolicy` *default deny* e *probes*; ter SLOs definidos em [observabilidade.md](../12-observabilidade/observabilidade.md).

## 6. Comunicação

| Tipo | Quando | Como |
|---|---|---|
| Síncrona | Consulta necessária para responder ao usuário | HTTP/JSON interno via Service do k8s; timeout 2 s; circuit breaker; máx. 2 saltos |
| Assíncrona | Notificar fatos, sagas, trabalho pesado | NATS JetStream (AsyncAPI) via outbox |
| Streaming | Progresso de IA, arquivo pronto | SSE do BFF para o navegador |
