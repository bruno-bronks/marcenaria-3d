# C4 — Nível 2: Containers

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 05 — C4 Model |
| Entradas | [c1-contexto.md](c1-contexto.md), [bounded-contexts.md](../04-arquitetura/bounded-contexts.md) |
| Saídas | [c3-componentes.md](c3-componentes.md), [servicos.md](../08-microservicos/servicos.md) |
| Critério de saída | Todo container com tecnologia, responsabilidade e protocolos |

```mermaid
C4Container
  title Esquadro 3D — Containers (VPS Hostinger · k3s)

  Person(marc, "Marceneiro / Projetista")
  Person(cli, "Cliente final")
  Person_Ext(agente, "Agente de IA externo")

  System_Boundary(esq, "Esquadro 3D") {
    Container(web, "Editor web (PWA)", "Vite, TypeScript, Three.js, @esquadro/core", "Editor 3D local-first, cálculo offline")
    Container(pub, "Página pública da proposta", "Vite, TS, Three.js (leitura)", "Visualização e aprovação pelo cliente")
    Container(bff, "BFF / API Gateway", "Node 22, Fastify", "Sessão OIDC, agregação, rate limit, limites de plano")
    Container(kc, "Keycloak", "Java", "Identidade, organizações, OAuth 2.1")
    Container(pj, "projeto-svc", "Node, Fastify", "Projetos, módulos, revisões, sync offline")
    Container(en, "engenharia-svc", "Node, Fastify, @esquadro/core", "Peças, ferragens, validação, corte otimizado")
    Container(ca, "catalogo-svc", "Node, Fastify", "Catálogo, importação, conectores, preços")
    Container(co, "comercial-svc", "Node, Fastify", "Orçamentos, proposta PDF, aprovação, planos, contratos")
    Container(pr, "producao-svc", "Node, Fastify", "CSV, DXF, etiquetas, book, exportadores CNC")
    Container(ia, "ia-svc", "Python 3.12, FastAPI, LangGraph", "Geração, revisão, RAG, GraphRAG, servidor MCP")
    Container(pdf, "Gotenberg", "Chromium headless", "HTML → PDF/A")
    ContainerQueue(nats, "NATS JetStream", "NATS", "Eventos de domínio e work queues")
    ContainerDb(pg, "PostgreSQL 16", "CloudNativePG, pgvector", "Um database por serviço, RLS")
    ContainerDb(vk, "Valkey", "Redis-compatível", "Sessões, cache, contadores de limite")
    ContainerDb(s3, "MinIO", "S3 API", "PDFs, DXFs, imagens, arquivos gerados")
  }

  System_Ext(forn, "APIs de fornecedores")
  System_Ext(llm, "Provedor de LLM")

  Rel(marc, web, "Usa", "HTTPS")
  Rel(cli, pub, "Usa", "HTTPS")
  Rel(web, bff, "Chama", "HTTPS / JSON, SSE")
  Rel(pub, bff, "Chama", "HTTPS / JSON")
  Rel(bff, kc, "OIDC code + PKCE")
  Rel(bff, pj, "REST")
  Rel(bff, en, "REST")
  Rel(bff, ca, "REST")
  Rel(bff, co, "REST")
  Rel(bff, pr, "REST")
  Rel(bff, ia, "REST / SSE")
  Rel(agente, ia, "MCP", "Streamable HTTP")
  Rel(ia, en, "Valida propostas", "REST")
  Rel(ia, ca, "Consulta catálogo", "REST")
  Rel(ia, llm, "Inferência", "HTTPS")
  Rel(ca, forn, "Busca itens", "HTTPS")
  Rel(co, pdf, "Gera PDF", "HTTP")
  Rel(pr, pdf, "Gera PDF", "HTTP")
  Rel(pj, nats, "Publica/consome", "NATS")
  Rel(en, nats, "Publica/consome", "NATS")
  Rel(co, nats, "Publica/consome", "NATS")
  Rel(pr, nats, "Publica/consome", "NATS")
  Rel(pj, pg, "SQL")
  Rel(co, pg, "SQL")
  Rel(pr, s3, "Grava arquivos", "S3")
```

## Tabela de containers

| Container | Tecnologia | Dados | Exposição | Réplicas (prod) |
|---|---|---|---|---|
| Editor web | Vite, TS, Three.js, Workbox | IndexedDB local | CDN estático no Traefik (`app.`) | — |
| Página pública | Vite, TS | — | `p.` (sem login, token no link) | — |
| BFF | Fastify, `@fastify/session`, `openid-client` | Valkey (sessões) | `api.` | 2 |
| Keycloak | Keycloak 26 | Postgres `keycloak` | `auth.` | 1 |
| projeto-svc | Fastify, Drizzle ORM | Postgres `projeto` | interno | 1–2 |
| engenharia-svc | Fastify, `@esquadro/core`, `worker_threads` | Postgres `engenharia` (cache), NATS work queue | interno | 1–3 (HPA) |
| catalogo-svc | Fastify, Drizzle, `undici` | Postgres `catalogo`, Valkey | interno | 1–2 |
| comercial-svc | Fastify, Drizzle | Postgres `comercial`, MinIO | interno | 1–2 |
| producao-svc | Fastify, `dxf-writer` próprio, `pdf-lib` | Postgres `producao`, MinIO | interno | 1 |
| ia-svc | FastAPI, LangGraph, `anthropic`, `mcp` | Postgres `ia` (+pgvector, checkpoints) | interno + `mcp.` | 1–2 |
| Gotenberg | Gotenberg 8 | — | interno | 1 |
| NATS | NATS 2.10+ JetStream | PVC 10 GB | interno | 1 |
| PostgreSQL | CloudNativePG, PG 16 | PVC 60 GB ×2 | interno | 1 + 1 standby |
| Valkey | Valkey 8 | memória (AOF opcional) | interno | 1 |
| MinIO | MinIO | PVC 80 GB | interno (URLs pré-assinadas via Traefik `files.`) | 1 |
