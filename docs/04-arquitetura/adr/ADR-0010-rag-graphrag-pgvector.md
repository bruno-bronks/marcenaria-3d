# ADR-0010 — RAG e GraphRAG sobre Postgres

- Status: Aceito
- Data: 2026-11-08
- Requisitos: RF-061, RF-062, RNF-022, RNF-071

## Opções consideradas
1. Banco vetorial dedicado (Qdrant/Weaviate) + Neo4j para grafo.
2. **Postgres: `pgvector` (HNSW) + busca *full-text* (`tsvector` em português) + tabelas de nós/arestas** (Apache AGE opcional para Cypher).

## Decisão
Opção 2: nenhum banco novo na VPS; a RLS por tenant vale também para vetores e grafo. Embeddings multilíngues (provedor via API ou modelo aberto `bge-m3` servido localmente se a CPU permitir), dimensão fixada por coleção. GraphRAG em duas camadas: **grafo curado** (compatibilidade de ferragens e regras técnicas, construído do catálogo e de regras) e **grafo extraído** de fichas técnicas por LLM, que só vira curado após revisão humana.

## Consequências
- (+) Uma fonte de verdade, backup único, isolamento por RLS.
- (−) Escala de vetores limitada (adequada até alguns milhões de *chunks*); gatilho de migração para Qdrant documentado.

## Confirmação
Evals de recuperação (Ragas: *context precision* e *context recall* ≥ 0,8) no CI do `ia-svc`.
