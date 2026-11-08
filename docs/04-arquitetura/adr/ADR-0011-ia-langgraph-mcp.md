# ADR-0011 — IA com LangGraph, Claude via API e servidor MCP

- Status: Aceito
- Data: 2026-11-08
- Requisitos: RF-060…RF-064, RNF-025, RNF-072, RNF-073

## Contexto e problema
O protótipo usa `claude.use("sample")`, disponível só dentro do claude.ai. Fora dele, a IA não funciona (RSK-02).

## Decisão
- `ia-svc` em Python com **LangGraph** (grafo explícito, estado tipado, *checkpointing* em Postgres, *human-in-the-loop* nativo).
- Provedor principal: **API da Anthropic (modelos Claude)** via SDK oficial, com *structured outputs / tool use*, *prompt caching* e roteamento por tarefa (modelo rápido para classificação, padrão para geração, maior capacidade para revisão profunda). A porta `ModeloLLMPort` permite um segundo provedor como *fallback*.
- **Servidor MCP** (SDK oficial em Python, transporte Streamable HTTP) expondo ferramentas de leitura e simulação, protegido por OAuth 2.1.
- Observabilidade de LLM via convenções OpenTelemetry GenAI + **Langfuse** *self-hosted* opcional.

## Consequências
- (+) IA funciona em qualquer ambiente; custos e chaves controlados no servidor.
- (−) Custo variável por uso → limites por plano (RNF-072) e alertas de custo.

## Confirmação
Suíte de evals (SPEC-006 R14) como *quality gate*; NetworkPolicy: só o `ia-svc` tem *egress* para o domínio do provedor de modelo.
