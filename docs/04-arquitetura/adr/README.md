# Registro de decisões de arquitetura (ADR)

Formato **MADR 4**. Um arquivo por decisão, numeração crescente, nunca apagado: decisões revistas ganham status `Substituído por ADR-NNNN`.

| ADR | Título | Status |
|---|---|---|
| [0001](ADR-0001-stack-ts-python.md) | Stack TypeScript + Python para IA | Aceito |
| [0002](ADR-0002-k3s-vps-hostinger.md) | k3s numa VPS Hostinger | Aceito |
| [0003](ADR-0003-postgres-cloudnativepg.md) | PostgreSQL único com CloudNativePG, schema por serviço e RLS | Aceito — parcialmente substituído pelo 0014 na fase inicial |
| [0004](ADR-0004-nats-jetstream.md) | NATS JetStream como barramento de eventos | Aceito |
| [0005](ADR-0005-core-compartilhado.md) | Núcleo de cálculo `@esquadro/core` compartilhado | Aceito |
| [0006](ADR-0006-frontend-vite-three.md) | Front com Vite + TypeScript + Three.js ESM | Aceito |
| [0006a](ADR-0006a-ui-svelte5.md) | UI do editor em Svelte 5 | Aceito |
| [0007](ADR-0007-opentelemetry.md) | OpenTelemetry + Grafana LGTM self-hosted | Aceito |
| [0008](ADR-0008-gitops-argocd.md) | GitOps com Argo CD | Aceito |
| [0009](ADR-0009-keycloak-bff.md) | Keycloak + padrão BFF | Aceito — produto substituído pelo 0015 (BFF mantido) |
| [0010](ADR-0010-rag-graphrag-pgvector.md) | RAG e GraphRAG sobre Postgres | Aceito |
| [0011](ADR-0011-ia-langgraph-mcp.md) | IA com LangGraph, Claude via API e servidor MCP | Aceito |
| [0012](ADR-0012-outbox-cloudevents.md) | Outbox transacional + CloudEvents | Aceito |
| [0013](ADR-0013-k3s-minimo-vps-compartilhada.md) | k3s mínimo na VPS compartilhada (fase inicial) | Aceito — substitui parcialmente o 0002 |
| [0014](ADR-0014-postgres-nativo-vps.md) | Postgres nativo da VPS para o projeto-svc (fase inicial) | Aceito |
| [0015](ADR-0015-zitadel.md) | Zitadel como provedor de identidade | Aceito |

## Modelo

```markdown
# ADR-NNNN — Título
- Status: Proposto | Aceito | Rejeitado | Substituído por ADR-XXXX
- Data: AAAA-MM-DD
- Requisitos: RF-…, RNF-…

## Contexto e problema
## Fatores de decisão
## Opções consideradas
## Decisão
## Consequências (positivas / negativas)
## Confirmação  — como verificamos que a decisão está sendo seguida (teste, lint, política)
```
