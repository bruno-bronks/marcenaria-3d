# C4 — Nível 3: Componentes

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 05 — C4 Model |
| Entradas | [c2-containers.md](c2-containers.md), [catálogo de padrões](../06-design-patterns/catalogo-de-padroes.md) |
| Saídas | [c4-codigo.md](c4-codigo.md) |
| Critério de saída | Serviços críticos (engenharia, catálogo, IA, editor) com componentes e portas |

Todos os serviços TS seguem a mesma forma hexagonal; abaixo, os quatro containers de maior risco.

## 1. engenharia-svc

```mermaid
C4Component
  title engenharia-svc — componentes
  Container_Boundary(en, "engenharia-svc") {
    Component(http, "HTTP adapter", "Fastify + Zod (gerado do OpenAPI)", "/v1/engenharia/*, /v1/corte/*")
    Component(sub, "Event adapter", "NATS consumer", "projeto.atualizado → invalida cache")
    Component(wq, "Work queue worker", "NATS + worker_threads", "Corte otimizado fora do event loop")
    Component(uc, "Casos de uso", "application/", "ValidarProjeto, CalcularPecas, CalcularPlano")
    Component(core, "@esquadro/core", "domínio puro", "gerarPecas, ferragens, empacotar, orcamento")
    Component(estr, "Estratégias de corte", "Strategy", "MaxRectsBSSF, MultiHeuristica, BuscaLocal")
    Component(val, "ValidadorPlano", "Specification (Z7–Z14)", "Assertion pós-cálculo")
    Component(cache, "Repositório de resultados", "Drizzle", "Cache por (projetoId, rev, hash)")
    Component(pjc, "Cliente projeto-svc", "HTTP + circuit breaker", "Lê projeto por rev")
    Component(out, "Outbox relay", "Postgres → NATS", "corte.calculado")
  }
  Rel(http, uc, "chama")
  Rel(sub, cache, "invalida")
  Rel(uc, core, "usa")
  Rel(uc, estr, "seleciona")
  Rel(wq, estr, "executa")
  Rel(estr, val, "valida resultado")
  Rel(uc, cache, "lê/grava")
  Rel(uc, pjc, "obtém projeto")
  Rel(uc, out, "registra evento")
```

## 2. catalogo-svc

```mermaid
C4Component
  title catalogo-svc — componentes
  Container_Boundary(ca, "catalogo-svc") {
    Component(http, "HTTP adapter", "Fastify", "/v1/catalogo/*, /v1/conectores/*")
    Component(busca, "BuscarPorReferencia", "Chain of Responsibility", "local → conectores → IA")
    Component(imp, "ImportarTabela", "caso de uso", "CSV/JSON → pré-visualização → commit")
    Component(norm, "Normalizador", "Domínio", "normalizeItem (SPEC-004 R2)")
    Component(port, "FornecedorPort", "porta", "buscar(ref), sincronizar()")
    Component(gen, "Adaptador REST genérico", "ACL + mapa de campos", "Conectores configurados pelo usuário")
    Component(nat, "Adaptadores nativos", "ACL", "Um por fornecedor com API própria")
    Component(res, "Resiliência", "undici + opossum", "timeout, retry, circuit breaker, allowlist SSRF")
    Component(sec, "Cofre de credenciais", "envelope AES-256-GCM", "Cifra/decifra segredos de conector")
    Component(repo, "Repositório", "Drizzle + RLS", "Itens, preços históricos, conectores")
    Component(out, "Outbox relay", "", "preco.alterado, importacao.concluida")
  }
  Rel(http, busca, "chama")
  Rel(http, imp, "chama")
  Rel(imp, norm, "usa")
  Rel(busca, repo, "1. local")
  Rel(busca, port, "2. fornecedores")
  Rel(port, gen, "implementa")
  Rel(port, nat, "implementa")
  Rel(gen, res, "usa")
  Rel(gen, sec, "obtém credencial")
  Rel(repo, out, "mesma transação")
```

## 3. ia-svc

```mermaid
C4Component
  title ia-svc — componentes
  Container_Boundary(ia, "ia-svc (Python)") {
    Component(api, "API FastAPI", "REST + SSE", "/v1/ia/gerar, /v1/ia/revisar, /v1/ia/perguntar")
    Component(mcp, "Servidor MCP", "SDK MCP Python, Streamable HTTP", "Ferramentas de leitura e simulação")
    Component(auth, "Verificador OAuth", "JWT Keycloak", "Escopos e tenant")
    Component(graph, "Grafos LangGraph", "StateGraph", "gerar_layout, revisar_projeto, responder")
    Component(guard, "Guardrails", "entrada/saída", "Limites, PII, injeção, schema")
    Component(router, "Roteador de modelo", "ModeloLLMPort", "Escolhe modelo por tarefa; fallback")
    Component(rag, "Recuperador híbrido", "pgvector + tsvector + reranker", "Chunks por tenant")
    Component(kg, "GraphRAG", "arestas no Postgres / AGE", "Compatibilidades e regras")
    Component(tools, "Ferramentas internas", "clientes HTTP", "engenharia.validar, catalogo.buscar")
    Component(ing, "Ingestão", "worker", "Fichas técnicas → chunks → embeddings → grafo extraído")
    Component(cp, "Checkpointer", "Postgres", "Estado do grafo, human-in-the-loop")
    Component(ev, "Avaliação", "pytest + DeepEval/Ragas", "Evals no CI")
  }
  Rel(api, guard, "sanitiza")
  Rel(mcp, auth, "verifica")
  Rel(mcp, tools, "chama")
  Rel(api, graph, "executa")
  Rel(graph, router, "inferência")
  Rel(graph, rag, "recupera")
  Rel(graph, kg, "consulta")
  Rel(graph, tools, "valida com core")
  Rel(graph, cp, "persiste estado")
  Rel(ing, rag, "indexa")
  Rel(ing, kg, "extrai")
```

## 4. Editor web (apps/web)

```mermaid
C4Component
  title apps/web — componentes
  Container_Boundary(web, "Editor web") {
    Component(ui, "ui/", "Lit ou Svelte", "Painéis: módulos, inspetor, catálogo, orçamento, corte, IA")
    Component(store, "Estado do projeto", "store + op-log", "Fonte local da verdade")
    Component(core, "@esquadro/core", "TS puro", "Peças, corte rápido, orçamento")
    Component(worker, "Web Worker de cálculo", "Comlink", "Core fora da thread de UI")
    Component(viewer, "viewer/", "Three.js ESM", "Cena, seleção, cotas, vista explodida")
    Component(exp, "exports/", "TS", "Pré-visualizações; arquivos finais vêm do servidor")
    Component(sync, "Sincronizador", "IndexedDB + fetch", "Envia op-log, resolve conflitos")
    Component(api, "Cliente API", "openapi-fetch (gerado)", "BFF")
    Component(otel, "RUM", "OTel web", "Traces e Web Vitals")
  }
  Rel(ui, store, "despacha ações")
  Rel(store, worker, "recalcula")
  Rel(worker, core, "executa")
  Rel(store, viewer, "atualiza cena")
  Rel(store, sync, "registra operações")
  Rel(sync, api, "envia")
  Rel(exp, api, "solicita arquivos")
```
