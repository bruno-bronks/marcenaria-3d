# ADR-0001 — Stack TypeScript + Python para IA

- Status: Aceito
- Data: 2026-11-08
- Requisitos: RNF-013, RNF-040, RNF-043

## Contexto e problema
O protótipo é JavaScript no navegador. O cálculo de peças/corte/custo precisa rodar no navegador (offline) e no servidor (fonte da verdade). O assistente de IA exige ecossistema maduro de agentes, RAG e avaliação.

## Fatores de decisão
Determinismo entre front e back; reaproveitar o protótipo; equipe pequena; ecossistema de IA.

## Opções consideradas
1. TypeScript em tudo.
2. **TypeScript nos serviços de domínio + Python no serviço de IA.**
3. Go nos serviços + TS no front.

## Decisão
Opção 2. TypeScript (Node 22 LTS, `strict`) em `apps/web`, `bff` e serviços de domínio, com **Fastify** + Zod (validação gerada dos contratos). Python 3.12 + FastAPI + LangGraph + Pydantic v2 no `ia-svc`.

## Consequências
- (+) Um único código de domínio (`@esquadro/core`) no navegador e no servidor.
- (+) Melhor tooling de IA (LangGraph, Ragas/DeepEval, Langfuse SDK).
- (−) Duas toolchains (pnpm/Turborepo e uv) no CI; tipos de contrato gerados para as duas linguagens a partir de OpenAPI/AsyncAPI.
- (−) Python **não** reimplementa o core: valida chamando `engenharia-svc` (evita divergência).

## Confirmação
O CI gera clientes tipados de `contracts/` para TS (`openapi-typescript`) e Python (`datamodel-code-generator`); revisão de código bloqueia regra de cálculo fora do core.
