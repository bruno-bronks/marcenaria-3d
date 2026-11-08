# Contratos síncronos — OpenAPI 3.1

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 07 — OpenAPI + AsyncAPI |
| Entradas | [SPECs](../02-spec-driven/sdd-metodo.md#6-índice-das-specs), [padrões](../06-design-patterns/catalogo-de-padroes.md) |
| Saídas | [`contracts/openapi/esquadro-api.yaml`](../contracts/openapi/esquadro-api.yaml), clientes e validadores gerados |
| Critério de saída | `redocly lint` sem erro; exemplos válidos; revisão por consumidores (front, ia-svc) |

## 1. Abordagem *contract-first*

1. O contrato é escrito e aprovado **antes** do código (este gate).
2. Do contrato geramos: tipos TS (`openapi-typescript`), cliente do front (`openapi-fetch`), schemas Zod/Fastify do servidor, modelos Pydantic do `ia-svc` (`datamodel-code-generator`), documentação (Redocly/Scalar), *mock server* (Prism) para o front avançar em paralelo.
3. O servidor é testado **contra** o contrato: Schemathesis (*property-based* a partir do OpenAPI) + testes de contrato Pact entre consumidor e provedor.

## 2. Convenções

| Tema | Regra |
|---|---|
| Versão | Prefixo de caminho `/v1`; versão menor no `info.version` (SemVer) |
| Nomes | Recursos em português no plural, *kebab-case* (`/v1/projetos/{id}/revisoes`); campos em *camelCase* |
| Medidas | Inteiros em mm; dinheiro inteiro em centavos (`format: int64`, sufixo `Centavos` quando ambíguo) |
| IDs | UUID v7 (`format: uuid`) |
| Erros | **RFC 9457** `application/problem+json`, com `type = https://esquadro.app/erros/<CODIGO>` e `codigo` estável das SPECs |
| Paginação | Cursor: `?cursor=&limite=` (máx. 100), resposta com `proximoCursor` |
| Concorrência | `ETag` = `rev`; escrita exige `If-Match` → `412` ou `409 PROJETO_CONFLITO` |
| Idempotência | `Idempotency-Key` obrigatório em `POST` de emissão, aprovação e jobs |
| Assíncrono | `202 Accepted` + `Location: /v1/jobs/{id}` |
| Segurança | `cookieAuth` (front via BFF) e `bearerAuth` (serviço a serviço, MCP) com escopos |
| Tenant | Nunca no caminho nem no corpo; sempre derivado do token |
| Streaming | SSE (`text/event-stream`) para IA |

## 3. Recursos (visão geral)

| Recurso | Operações | Serviço | SPEC |
|---|---|---|---|
| `/v1/projetos` | listar, criar, obter, salvar (`PUT` com `If-Match`), arquivar, revisões, restaurar, importar do protótipo | projeto-svc | 001 |
| `/v1/engenharia/pecas` | calcular peças e ferragens de um projeto/rev | engenharia-svc | 001 |
| `/v1/engenharia/validar` | validar módulos (usado pela IA) | engenharia-svc | 001, 006 |
| `/v1/corte/planos` | calcular plano (rápido/otimizado) | engenharia-svc | 002 |
| `/v1/catalogo/itens` | CRUD, importar (pré-visualizar/confirmar) | catalogo-svc | 004 |
| `/v1/catalogo/buscar` | busca em cascata por `ref` | catalogo-svc | 004 |
| `/v1/conectores` | CRUD, testar, sincronizar | catalogo-svc | 004 |
| `/v1/orcamentos` | simular, criar rascunho, emitir, enviar, obter, versões | comercial-svc | 003 |
| `/v1/publico/propostas/{token}` | ver, aprovar, pedir ajuste | comercial-svc | 007 |
| `/v1/exportacoes` | CSV, DXF, etiquetas, book, CNC (jobs) | producao-svc | 005 |
| `/v1/jobs/{id}` | status e URL do arquivo | producao/comercial | 005 |
| `/v1/ia/gerar`, `/v1/ia/revisar`, `/v1/ia/perguntar` | SSE | ia-svc | 006 |

O arquivo [`esquadro-api.yaml`](../contracts/openapi/esquadro-api.yaml) contém o contrato v1 dos caminhos críticos (projetos, catálogo, corte, orçamentos, exportações, IA). Os demais caminhos são adicionados no mesmo arquivo seguindo estas convenções antes da implementação de cada um (gate da fase).

## 4. Validação no CI

```bash
npx @redocly/cli lint contracts/openapi/esquadro-api.yaml
npx oasdiff breaking origin/main:contracts/openapi/esquadro-api.yaml contracts/openapi/esquadro-api.yaml --fail-on ERR
schemathesis run contracts/openapi/esquadro-api.yaml --url http://engenharia:8080 --checks all   # ambiente efêmero
```
