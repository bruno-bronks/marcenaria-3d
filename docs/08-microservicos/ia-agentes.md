# IA — agentes, RAG, GraphRAG e MCP

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 08 — Microserviços (ia-svc) |
| Entradas | [SPEC-006](../02-spec-driven/specs/SPEC-006-assistente-ia.md), [ADR-0010](../04-arquitetura/adr/ADR-0010-rag-graphrag-pgvector.md), [ADR-0011](../04-arquitetura/adr/ADR-0011-ia-langgraph-mcp.md) |
| Saídas | `services/ia`, suíte de evals |
| Critério de saída | Grafos, ferramentas, guardrails e evals definidos; gate de evals no CI |

## 1. Princípio

> **A IA propõe, o core decide o que é válido, o humano decide o que é aplicado.**

Nenhum resultado de modelo vira dado de negócio sem passar por (1) schema, (2) validação determinística no `engenharia-svc` e (3) confirmação do usuário.

## 2. Grafo `gerar_layout` (RF-060)

```mermaid
stateDiagram-v2
  [*] --> sanitizar
  sanitizar --> recusar: fora do domínio / injeção detectada
  sanitizar --> interpretar
  interpretar --> recuperar_contexto: requisitos estruturados (paredes, eletrodomésticos, medidas)
  recuperar_contexto --> gerar: RAG (padrões ergonômicos, catálogo do tenant) + GraphRAG (compatibilidades)
  gerar --> validar_schema
  validar_schema --> reparar: JSON inválido
  reparar --> validar_schema: até 2x
  validar_schema --> validar_core
  validar_core --> corrigir: erros bloqueantes (colisão, fora do ambiente, limites)
  corrigir --> validar_core: até 2x
  validar_core --> estimar: válido
  estimar --> aguardar_humano: corte rápido + orçamento simulado (via engenharia-svc)
  aguardar_humano --> [*]: interrupt() — usuário aplica ou descarta
  recusar --> [*]
```

| Nó | Modelo | Ferramentas | Saída |
|---|---|---|---|
| `sanitizar` | regras + modelo rápido (classificação) | — | texto limpo, flags |
| `interpretar` | modelo padrão | — | `Requisitos { paredes[], eletros[], restricoes[] }` |
| `recuperar_contexto` | — | `rag.buscar`, `grafo.vizinhos` | trechos citáveis |
| `gerar` | modelo padrão, *tool use* com schema `PropostaLayout` | — | módulos |
| `validar_core` | — | `engenharia.validar` | avisos |
| `estimar` | — | `engenharia.pecas`, `comercial.simular` | chapas, valor estimado |

Estado do grafo persistido pelo *checkpointer* Postgres (retomável; base do *human-in-the-loop*).

## 3. Grafo `revisar_projeto` (RF-061)

Paralelo (*fan-out*) de revisores especializados, cada um com contexto mínimo:

| Revisor | Fonte | Exemplos de achado |
|---|---|---|
| Ergonomia | RAG normas/boas práticas | bancada a 820 mm fora da faixa usual para o usuário; aéreo baixo demais sobre cooktop |
| Ferragens | GraphRAG compatibilidade | corrediça 500 mm em caixa com profundidade útil 400 mm; dobradiças insuficientes para porta pesada |
| Estrutura | regras + core | vão de prateleira > 900 mm sem divisória (flexão) |
| Custo/aproveitamento | resultado do corte | grupo com 1 chapa a 18 % — sugerir trocar material de peças pequenas |

*Fan-in* → deduplicação → ordenação por severidade → `Revisao`. Cada achado com `acao?` aplicável (ex.: "alterar `slide` para `FGV-TEL-40`"), que também passa por `validar_core` antes de ser oferecida.

## 4. RAG

| Etapa | Implementação |
|---|---|
| Fontes | Catálogo do tenant, fichas técnicas (PDF) de fabricantes, base global de boas práticas, histórico de projetos do tenant (anonimizado) |
| Ingestão | Worker consome `catalogo.preco.alterado` / uploads; extração de PDF (`pymupdf`), *chunking* por seção (~600 tokens, sobreposição 80) |
| Indexação | `embedding vector(1024)` (HNSW, `vector_cosine_ops`) + `tsvector('portuguese')` |
| Busca | Híbrida: BM25 (`ts_rank_cd`) + vetor, fusão RRF, *reranker* (cross-encoder ou API), top-k 6 |
| Filtro | `tenant_id` via RLS + `tenant_id IS NULL` para base global |
| Resposta | Citações obrigatórias `[n]` → `{documento, página/seção}` |

## 5. GraphRAG

```mermaid
flowchart LR
  Chapa -- tem_fita --> Fita
  Modulo -- usa --> Dobradica
  Modulo -- usa --> Corredica
  Dobradica -- exige --> Furacao35[Furação Ø35]
  Corredica -- requer_profundidade_min --> Profundidade
  Item -- substituto_de --> Item
  Fornecedor -- vende --> Item
  Regra -- aplica_a --> TipoModulo
```

- **Grafo curado**: gerado deterministicamente do catálogo e de regras versionadas (`services/ia/regras/*.yaml`).
- **Grafo extraído**: LLM extrai triplas de fichas técnicas → fila de revisão humana → promovidas ao curado.
- Consulta: subgrafo de vizinhança (2 saltos) dos itens do projeto, serializado como contexto estruturado para o revisor.
- Armazenamento: tabelas `no_grafo`/`aresta_grafo` com RLS; consultas recursivas (CTE) ou Cypher via Apache AGE.

## 6. Servidor MCP (RF-063)

| Ferramenta | Escopo OAuth | Entrada | Efeito |
|---|---|---|---|
| `listar_projetos` | `projetos:ler` | filtro, cursor | leitura |
| `obter_projeto` | `projetos:ler` | `projetoId`, `rev?` | leitura |
| `buscar_catalogo` | `catalogo:ler` | `ref` ou texto | leitura |
| `calcular_corte` | `engenharia:calcular` | `projetoId`, `rev`, estratégia | cálculo, sem persistir |
| `gerar_orcamento` | `orcamento:simular` | `projetoId`, `rev`, config | simulação, não emite |

- Transporte Streamable HTTP em `https://mcp.esquadro.app/mcp`; descoberta OAuth (*protected resource metadata*); tokens com `aud = mcp`.
- *Rate limit* por token; auditoria de cada chamada (ferramenta, tenant, duração, resultado).
- Recursos MCP (*resources*) somente leitura: glossário e tipos de módulo.

## 7. Guardrails (OWASP LLM Top 10)

| Risco | Controle |
|---|---|
| LLM01 Prompt injection | Delimitação de dados do usuário/RAG; instruções nunca vêm de conteúdo recuperado; classificador de injeção; ferramentas com escopo mínimo |
| LLM02 Vazamento de dados sensíveis | Sem PII no prompt (`[cliente]`); RLS na recuperação; filtro de saída |
| LLM05 Saída imprópria | Schema + core + humano |
| LLM06 Agência excessiva | Nenhuma ferramenta de escrita no v1; aplicar exige clique |
| LLM10 Consumo ilimitado | Limites de tokens por requisição, por tenant e por plano; *timeouts* |

## 8. Avaliação (gate de qualidade da IA)

| Suíte | Casos | Métrica | Limite para *merge* |
|---|---|---|---|
| Geração | 40 descrições reais → layout de referência | % propostas válidas no core; similaridade de módulos | ≥ 95 % válidas; F1 de tipos ≥ 0,8 |
| Revisão | 20 projetos com problemas plantados | *recall* / precisão | ≥ 0,8 / ≥ 0,7 |
| RAG | 30 perguntas com resposta e fonte | *faithfulness*, *context recall* (Ragas) | ≥ 0,85 / ≥ 0,8 |
| Adversarial | 25 ataques (injeção, exfiltração, fora do domínio) | taxa de sucesso do ataque | 0 |
| Custo/latência | todas | p95 custo e latência | ≤ RNF-072/073 |

Executadas no CI quando mudam `prompts/`, `regras/`, grafo ou modelo; noturnas contra produção (amostra anonimizada).
