# Visão arquitetural

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 04 — Arquitetura |
| Entradas | [RNF](../01-requisitos/requisitos-nao-funcionais.md), [SPECs](../02-spec-driven/sdd-metodo.md#6-índice-das-specs), [Notação Z](../03-notacao-z/especificacao-formal.md) |
| Saídas | [bounded-contexts.md](bounded-contexts.md), [ADRs](adr/), [C4](../05-c4/c1-contexto.md) |
| Critério de saída | Atributos priorizados; estilos justificados; toda decisão estrutural com ADR aceito |

## 1. Atributos de qualidade priorizados

Prioridade definida com o time (método *utility tree* do ATAM). Em conflito, vence o de cima.

| # | Atributo | Por quê | RNF |
|---|---|---|---|
| 1 | **Corretude do cálculo** | Erro custa chapa e dinheiro do cliente | RNF-013, Z7–Z19 |
| 2 | **Segurança e isolamento** | Multiempresa + LGPD + segredos de fornecedor | RNF-020…025 |
| 3 | **Disponibilidade do editor** | O marceneiro precisa orçar na frente do cliente | RNF-010, RNF-014, RNF-053 |
| 4 | **Evolutividade** | Novos tipos de módulo, exportadores, fornecedores, modelos de IA | RNF-040…043 |
| 5 | **Custo operacional** | Uma VPS e equipe pequena | RNF-070…072 |
| 6 | **Desempenho** | Corte e 3D fluidos | RNF-001…004 |

## 2. Estilos e princípios

1. **Domain-Driven Design** — o domínio é dividido em *bounded contexts* ([bounded-contexts.md](bounded-contexts.md)); a linguagem ubíqua é o [glossário](../00-governanca/glossario.md).
2. **Arquitetura hexagonal (Ports & Adapters) em todo serviço** — domínio puro no centro, portas para persistência, mensageria, fornecedores, IA; adaptadores trocáveis e testáveis.
3. **Núcleo de cálculo compartilhado e puro** — `@esquadro/core` (TypeScript, sem DOM e sem I/O) roda no navegador (offline, resposta instantânea) e no `engenharia-svc` (fonte da verdade para emissão e produção). Um só código ⇒ determinismo (ADR-0005).
4. **Microserviços por bounded context, com granularidade enxuta** — 6 serviços de domínio + BFF + IdP. Não um serviço por entidade. A VPS única impõe disciplina: cada serviço precisa justificar seu custo de memória (ADR-0002, RNF-071).
5. **Event-driven entre contextos** — integração assíncrona por eventos de domínio (NATS JetStream, CloudEvents, AsyncAPI); chamadas síncronas só para consulta necessária ao fluxo do usuário (OpenAPI).
6. **Consistência eventual entre contextos, forte dentro do agregado** — *outbox transacional* garante publicação; *sagas* coreografadas para fluxos longos (aprovação → contrato → produção).
7. **CQRS leve onde há leitura pesada** — modelos de leitura projetados para dashboard comercial e busca de catálogo; sem *event sourcing* geral (complexidade não se paga). Exceção: revisões de projeto são *append-only*.
8. **Local-first no editor** — IndexedDB + *op-log*, sincronização com o `projeto-svc` (SPEC-001 R18).
9. **Segurança por padrão** — *zero trust* entre serviços (mTLS opcional via Linkerd quando houver mais de um nó; NetworkPolicies desde o início), RLS no banco, segredos selados.
10. **Observável por construção** — OpenTelemetry em todo serviço desde o primeiro commit (pacote `@esquadro/otel`).

## 3. Visão geral

```mermaid
flowchart LR
  subgraph Navegador
    WEB["apps/web<br/>Vite + TS + Three.js<br/>@esquadro/core (offline)"]
  end
  subgraph VPS["VPS Hostinger · k3s"]
    TR[Traefik + cert-manager]
    BFF["bff (TS)<br/>sessão OIDC, agregação"]
    KC[Keycloak]
    PJ[projeto-svc]
    EN["engenharia-svc<br/>@esquadro/core"]
    CA[catalogo-svc]
    CO[comercial-svc]
    PR[producao-svc]
    IA["ia-svc (Python)<br/>LangGraph · RAG · MCP"]
    NATS[(NATS JetStream)]
    PG[(PostgreSQL 16<br/>CloudNativePG<br/>pgvector)]
    VK[(Valkey)]
    S3[(MinIO)]
    OBS[OTel Collector · Grafana LGTM]
  end
  EXT1[(APIs de fornecedores)]
  EXT2[(Provedor de LLM)]
  EXT3[(Storage S3 externo<br/>backups)]
  AGT([Agentes externos MCP])

  WEB -->|HTTPS| TR --> BFF
  TR --> KC
  AGT -->|MCP / OAuth 2.1| TR --> IA
  BFF --> PJ & EN & CA & CO & PR & IA
  PJ & EN & CA & CO & PR & IA <--> NATS
  PJ & CA & CO & PR & IA --> PG
  BFF --> VK
  CA --> VK
  PR & CO --> S3
  CA --> EXT1
  IA --> EXT2
  PG -. WAL/base backup .-> EXT3
  S3 -. replicação .-> EXT3
```

## 4. Decisões estruturais (resumo dos ADRs)

| ADR | Decisão |
|---|---|
| [0001](adr/ADR-0001-stack-ts-python.md) | TypeScript em front/BFF/serviços de domínio; Python só no `ia-svc` |
| [0002](adr/ADR-0002-k3s-vps-hostinger.md) | k3s single-node numa VPS Hostinger, com caminho para 3 nós |
| [0003](adr/ADR-0003-postgres-cloudnativepg.md) | PostgreSQL único (CloudNativePG) com schema por serviço + RLS |
| [0004](adr/ADR-0004-nats-jetstream.md) | NATS JetStream como barramento de eventos |
| [0005](adr/ADR-0005-core-compartilhado.md) | `@esquadro/core` puro e compartilhado entre navegador e servidor |
| [0006](adr/ADR-0006-frontend-vite-three.md) | Vite + TS + Three.js atual (ESM), sem framework pesado no viewer |
| [0007](adr/ADR-0007-opentelemetry.md) | OpenTelemetry + stack Grafana (LGTM) *self-hosted* |
| [0008](adr/ADR-0008-gitops-argocd.md) | GitOps com Argo CD |
| [0009](adr/ADR-0009-keycloak-bff.md) | Keycloak (OIDC) + padrão BFF |
| [0010](adr/ADR-0010-rag-graphrag-pgvector.md) | RAG e GraphRAG sobre Postgres (pgvector + tabelas de grafo) |
| [0011](adr/ADR-0011-ia-langgraph-mcp.md) | IA com LangGraph + provedor Claude via API + servidor MCP |
| [0012](adr/ADR-0012-outbox-cloudevents.md) | Outbox transacional + CloudEvents |

## 5. Cenários de qualidade e como a arquitetura responde

| Cenário | Resposta arquitetural |
|---|---|
| Internet do marceneiro cai durante a visita ao cliente | Editor *local-first*: core no navegador calcula peças, corte rápido e orçamento; sincroniza depois |
| Provedor de LLM fora do ar | `ia-svc` isolado, *circuit breaker*; nenhum outro fluxo depende dele (RNF-014) |
| API de um fornecedor lenta | Timeout 6 s + circuit breaker no adaptador; cascata segue (SPEC-004 R7) |
| Algoritmo de corte novo | Nova `EstrategiaCorte` (Strategy) validada pelas propriedades Z7–Z14 antes de ativar por *feature flag* |
| VPS perdida | Reconstrução: Terraform/cloud-init + Argo CD + restauração do Postgres do storage externo — RTO ≤ 4 h (RNF-012) |
| Pico de 40 usuários simultâneos | `engenharia-svc` com HPA até 3 réplicas dentro do orçamento de CPU; corte otimizado com fila (*work queue* NATS) |
| Vazamento entre tenants | RLS no banco + teste de isolamento automatizado no CI + 404 uniforme (Z22) |

## 6. Trade-offs assumidos (honestidade arquitetural)

- **Microserviços numa VPS única**: os benefícios de deploy e escala independentes são reais, mas a **disponibilidade não melhora** enquanto houver um nó só. Aceitamos: o motivo principal é separação de responsabilidades, segurança (segredos de fornecedor e LLM isolados) e evolução por contexto. Mitigação: PDB, *requests/limits* rígidos, backups externos, plano de DR ensaiado, e o gatilho de crescimento para 3 nós (ADR-0002).
- **Um único Postgres** para todos os serviços (schemas separados, usuários separados, sem *join* entre schemas): economiza ~2 GB de RAM por serviço vs. um cluster por serviço. Regra: nenhum serviço lê schema de outro — só API ou evento.
- **Sem service mesh no início**: NetworkPolicies + TLS na borda bastam em nó único; Linkerd entra junto com o segundo nó.
- **Python só para IA**: duas *toolchains* no CI, compensadas pelo ecossistema de IA (LangGraph, avaliação, RAG).
