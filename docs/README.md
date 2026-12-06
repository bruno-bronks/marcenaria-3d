# Esquadro 3D — Especificações de arquitetura e engenharia

Conjunto normativo de documentos que leva o protótipo [`esquadro.html`](../esquadro.html) a um SaaS multiempresa para marcenarias: **projeto 3D paramétrico, plano de corte, orçamento, produção e IA**, operado numa **VPS Hostinger com k3s**, com **TypeScript** nos serviços de domínio e **Python** no serviço de IA.

> **Regra de ouro:** nenhuma linha de código de produto antes de a fase anterior passar no seu gate. Ver [processo e gates](00-governanca/processo-e-gates.md).

## Fluxo obrigatório

```mermaid
flowchart LR
  R[01 Requisitos] --> S[02 SDD] --> Z[03 Notação Z] --> A[04 Arquitetura] --> C4[05 C4] --> DP[06 Patterns]
  DP --> API[07 OpenAPI + AsyncAPI] --> MS[08 Microserviços] --> T[09 TDD] --> SEC[09 SAST + SBOM] --> QG[09 Quality Gates]
  QG --> CI[10 CI/CD] --> DAST[10 DAST] --> GO[10 GitOps] --> K[11 VPS / k3s] --> OT[12 OpenTelemetry] --> OB[12 Observabilidade]
  OB --> FB[13 Feedback] --> MC[13 Melhoria contínua] -->|novos RF/RNF/ADR| R
```

## Índice

| # | Fase | Documentos |
|---|---|---|
| 00 | Governança | [processo-e-gates](00-governanca/processo-e-gates.md) · [glossário](00-governanca/glossario.md) · [convenções](00-governanca/convencoes.md) |
| 01 | Requisitos | [visão do produto](01-requisitos/visao-produto.md) · [funcionais](01-requisitos/requisitos-funcionais.md) · [não funcionais](01-requisitos/requisitos-nao-funcionais.md) · [casos de uso e BDD](01-requisitos/casos-de-uso-e-bdd.md) |
| 02 | Spec-Driven Development | [método](02-spec-driven/sdd-metodo.md) · [SPEC-001](02-spec-driven/specs/SPEC-001-modulo-parametrico.md) · [SPEC-002](02-spec-driven/specs/SPEC-002-plano-de-corte.md) · [SPEC-003](02-spec-driven/specs/SPEC-003-orcamento-custos.md) · [SPEC-004](02-spec-driven/specs/SPEC-004-catalogo-e-conectores.md) · [SPEC-005](02-spec-driven/specs/SPEC-005-exportacoes-producao.md) · [SPEC-006](02-spec-driven/specs/SPEC-006-assistente-ia.md) · [SPEC-007](02-spec-driven/specs/SPEC-007-identidade-tenancy.md) · [SPEC-008](02-spec-driven/specs/SPEC-008-realidade-aumentada.md) |
| 03 | Notação Z | [especificação formal](03-notacao-z/especificacao-formal.md) |
| 04 | Arquitetura | [visão arquitetural](04-arquitetura/visao-arquitetural.md) · [bounded contexts](04-arquitetura/bounded-contexts.md) · [ADRs 0001–0012](04-arquitetura/adr/README.md) |
| 05 | C4 Model | [C1 contexto](05-c4/c1-contexto.md) · [C2 containers](05-c4/c2-containers.md) · [C3 componentes](05-c4/c3-componentes.md) · [C4 código](05-c4/c4-codigo.md) |
| 06 | Design Patterns | [catálogo de padrões](06-design-patterns/catalogo-de-padroes.md) |
| 07 | OpenAPI + AsyncAPI | [guia OpenAPI](07-contratos/openapi-guia.md) · [guia AsyncAPI](07-contratos/asyncapi-guia.md) · [versionamento](07-contratos/versionamento-e-compatibilidade.md) · contratos: [`esquadro-api.yaml`](contracts/openapi/esquadro-api.yaml), [`esquadro-events.yaml`](contracts/asyncapi/esquadro-events.yaml) |
| 08 | Microserviços | [serviços](08-microservicos/servicos.md) · [dados e consistência](08-microservicos/dados-e-consistencia.md) · [front-end](08-microservicos/frontend.md) · [IA: agentes, RAG, GraphRAG, MCP](08-microservicos/ia-agentes.md) |
| 09 | TDD · SAST + SBOM · Quality Gates | [estratégia de testes](09-qualidade/tdd-estrategia.md) · [SAST e SBOM](09-qualidade/sast-sbom.md) · [quality gates](09-qualidade/quality-gates.md) |
| 10 | CI/CD · DAST · GitOps | [CI/CD](10-entrega/ci-cd.md) · [DAST](10-entrega/dast.md) · [GitOps](10-entrega/gitops.md) |
| 11 | Cloud / Kubernetes | [VPS Hostinger + k3s](11-plataforma/vps-hostinger-k3s.md) |
| 12 | OpenTelemetry · Observabilidade | [OpenTelemetry](12-observabilidade/opentelemetry.md) · [SLOs, dashboards e alertas](12-observabilidade/observabilidade.md) |
| 13 | Feedback · Melhoria contínua | [feedback](13-melhoria-continua/feedback.md) · [melhoria contínua](13-melhoria-continua/melhoria-continua.md) |
| 14 | Roadmap | [fases F0–F6](14-roadmap/roadmap-fases.md) |
| 15 | Referências externas | [índice e síntese](15-referencias-externas/README.md) · [3D Model Anything](15-referencias-externas/3d-model-anything.md) · [Machine Skill](15-referencias-externas/machine-skill.md) |

## Stack em uma tabela

| Camada | Escolha |
|---|---|
| Front | Vite + TypeScript + Three.js (ESM) + PWA offline, `@esquadro/core` em Web Worker |
| Domínio compartilhado | `@esquadro/core` — TS puro, determinístico, validado por Notação Z + fast-check |
| Serviços | Node 22 + Fastify (bff, projeto, engenharia, catálogo, comercial, produção) |
| IA | Python 3.12 + FastAPI + LangGraph + API Claude + RAG (pgvector) + GraphRAG + servidor MCP |
| Dados | PostgreSQL 16 (CloudNativePG, RLS, pgvector), NATS JetStream, Valkey, MinIO |
| Identidade | Keycloak (OIDC, organizações, OAuth 2.1 para MCP) + padrão BFF |
| Entrega | GitHub Actions, GHCR, Cosign/SLSA/Syft, Argo CD, Argo Rollouts, Kyverno |
| Plataforma | VPS Hostinger KVM 8, Ubuntu 24.04, k3s, Traefik, cert-manager, Tailscale |
| Observabilidade | OpenTelemetry → Collector → Prometheus, Loki, Tempo, Grafana; SLOs com Sloth |

## Matriz de rastreabilidade

Cada requisito "Must" percorre a cadeia **RF/RNF → SPEC → Z → ADR → contrato → teste → SLO/métrica**. O script `trace-check` do CI verifica que nenhuma célula obrigatória fica vazia.

| Requisitos | SPEC | Notação Z | ADR | Contrato (OpenAPI `operationId` / AsyncAPI canal) | Testes | SLO / métrica |
|---|---|---|---|---|---|---|
| RF-001…006 | 001 | — | 0003, 0005 | `criarProjeto`, `obterProjeto`, `salvarProjeto`, `listarRevisoes` / `projetoAtualizado` | T-SPEC-001-*, UC-01 | Latência de escrita |
| RF-010…013 | 001 | Z1–Z6 | 0005 | `calcularPecas`, `validarModulos` | T-SPEC-001-01…07, propriedades Z1–Z6, determinismo | `core.gerar_pecas` |
| RF-020…026 | 002 | Z7–Z14 | 0004, 0005 | `calcularPlanoDeCorte` / `corteSolicitado`, `corteCalculado` | T-SPEC-002-01…06, propriedades Z7–Z14 | SLO corte; `corte_aproveitamento_ratio`; `invariante_violada = 0` |
| RF-030…034 | 003 | Z15–Z21, T1–T2 | 0005, 0012 | `criarOrcamento`, `emitirOrcamento` / `orcamentoEmitido` | T-SPEC-003-01…06, modelo de status | `orcamento_emitido_total` |
| RF-040…045 | 004 | — | 0003, 0012 | `buscarItemPorReferencia`, `listarItens`, `listarConectores`, `criarConector` / `precoAlterado` | T-SPEC-004-01…06, DAST SSRF | `conector_erros_total` |
| RF-050…056 | 005 | pré-condição `sobra = ∅` | 0004 | `solicitarExportacao`, `obterJob` / `arquivoGerado`, `ordemCriada`, `ordemBloqueada` | T-SPEC-005-01…06, golden de arquivos | SLO exportação |
| RF-060…064 | 006 | — | 0010, 0011 | `gerarLayoutIa`, MCP / `propostaIaGerada` | T-SPEC-006-01…06, evals | SLO IA validade e latência; custo |
| RF-070…074 | 007 | Z22 | 0009, 0003 | `cookieAuth`/`bearerAuth`, link público / `orcamentoAprovado` | T-SPEC-007-01…06, isolamento de tenant, DAST | Disponibilidade |
| RF-090…092 | 008 | Z45, Z46 | 0005, 0029, 0030 | — (gerado no navegador; usa a `cena` do link público) | T-SPEC-008-01…11, validador glTF da Khronos, conferência com trena | — |
| RF-080…081 | 001 | determinismo | 0005, 0006 | `salvarProjeto` (op-log) | Playwright offline, importação `esquadro:v1:*` | RUM |
| RNF-001…004 | 001, 002 | — | 0005, 0006 | — | k6, Vitest bench, Lighthouse | SLOs de latência e corte |
| RNF-010…014 | — | — | 0002, 0003, 0012 | — | DR trimestral, caos | Disponibilidade, sonda externa |
| RNF-020…025 | 004, 006, 007 | Z22 | 0009, 0011 | `securitySchemes` | SAST, DAST, evals adversariais, teste de RLS | — |
| RNF-030…033 | — | — | 0008 | — | Syft, Cosign, Kyverno, Grype | — |
| RNF-040…043 | todas | — | 0001, 0005 | — | quality gates | — |
| RNF-050…053 | 001 | — | 0006 | — | axe, Playwright offline | Web Vitals |
| RNF-060…062 | todas (§ Observabilidade) | — | 0007 | headers `traceparent` | teste de propagação e redaction | — |
| RNF-070…073 | 006 | — | 0002, 0011 | — | k6, orçamento de recursos no CI | `ia_custo_centavos_total` |
| RNF-080…082 | 005, 007 | — | 0006 | diff de contratos | Playwright matriz, golden DXF/CSV, oasdiff | — |

## Como usar estes documentos com agentes de código

Ao delegar implementação a um agente (ex.: Claude Code), entregue **a SPEC, o plano da SPEC, a tarefa e o contrato** — nunca um pedido solto. O agente deve: (1) escrever primeiro o teste `T-SPEC-*` falhando, (2) implementar o mínimo, (3) rodar os quality gates localmente, (4) abrir PR com o ID da SPEC. Este fluxo é o mesmo exigido de pessoas.
