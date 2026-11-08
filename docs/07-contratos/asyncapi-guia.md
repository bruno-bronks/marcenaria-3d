# Contratos assíncronos — AsyncAPI 3.0

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 07 — OpenAPI + AsyncAPI |
| Entradas | [bounded-contexts.md](../04-arquitetura/bounded-contexts.md), [ADR-0004](../04-arquitetura/adr/ADR-0004-nats-jetstream.md), [ADR-0012](../04-arquitetura/adr/ADR-0012-outbox-cloudevents.md) |
| Saídas | [`contracts/asyncapi/esquadro-events.yaml`](../contracts/asyncapi/esquadro-events.yaml) |
| Critério de saída | `asyncapi validate` sem erro; todo evento com produtor e ao menos um consumidor declarados |

## 1. Regras de modelagem

1. **Evento é fato no passado**, imutável: `orcamento.aprovado`, nunca `aprovarOrcamento`. Comandos assíncronos só em *work queues* explícitas (`corte.solicitado`).
2. **Subject NATS** = `esquadro.<contexto>.<entidade>.<fato>.v<N>` = `ce-type`.
3. **Envelope CloudEvents 1.0 em modo binário**: atributos em headers (`ce-id`, `ce-source`, `ce-type`, `ce-time`, `ce-subject`, `ce-tenantid`), `data` no corpo.
4. **Payload mínimo suficiente** (*event-carried state* só do necessário): IDs, `rev`, valores de resumo. Consumidor que precisa de mais consulta a API do dono — com `rev` fixa, para consistência.
5. **Sem dado pessoal** em eventos (nome/telefone do cliente nunca).
6. **Ordem**: garantida por subject dentro do stream; consumidores toleram reordenação entre subjects (usam `rev`/`versao` para descartar eventos antigos).
7. **Idempotência**: `ce-id` → `Nats-Msg-Id` (deduplicação do JetStream na janela de 2 min) + tabela `inbox` no consumidor.

## 2. Catálogo de eventos

| Evento | Produtor | Consumidores | Uso |
|---|---|---|---|
| `projeto.projeto.atualizado.v1` | projeto-svc | engenharia-svc, ia-svc (reindexa histórico) | Invalidação de cache |
| `engenharia.corte.solicitado.v1` | engenharia-svc (API) | engenharia-svc (workers) | Work queue |
| `engenharia.corte.calculado.v1` | engenharia-svc | comercial-svc, métricas | Aproveitamento, avisos |
| `catalogo.preco.alterado.v1` | catalogo-svc | comercial-svc, ia-svc (reindexa) | Aviso "preços mudaram" |
| `comercial.orcamento.emitido.v1` | comercial-svc | métricas de produto | Funil comercial |
| `comercial.orcamento.aprovado.v1` | comercial-svc | producao-svc | Saga de produção |
| `producao.ordem.criada.v1` | producao-svc | comercial-svc | Timeline do projeto |
| `producao.ordem.bloqueada.v1` | producao-svc | comercial-svc (notifica) | Compensação humana |
| `producao.arquivo.gerado.v1` | producao-svc | bff (notificação SSE) | Download pronto |
| `ia.proposta.gerada.v1` | ia-svc | métricas, avaliação contínua | Qualidade da IA |

## 3. Configuração dos streams (JetStream)

| Stream | Subjects | Retenção | Limites | Réplicas |
|---|---|---|---|---|
| `PROJETO` | `esquadro.projeto.>` | limits | 7 dias / 2 GB | 1 (3 quando multi-nó) |
| `ENGENHARIA` | `esquadro.engenharia.corte.calculado.>` | limits | 7 dias / 1 GB | 1 |
| `ENGENHARIA_WQ` | `esquadro.engenharia.corte.solicitado.>` | workqueue | 1 dia | 1 |
| `CATALOGO` | `esquadro.catalogo.>` | limits | 30 dias / 1 GB | 1 |
| `COMERCIAL` | `esquadro.comercial.>` | limits | 30 dias / 1 GB | 1 |
| `PRODUCAO` | `esquadro.producao.>` | limits | 14 dias / 1 GB | 1 |
| `IA` | `esquadro.ia.>` | limits | 14 dias / 512 MB | 1 |

Consumidores duráveis: `ack_policy: explicit`, `ack_wait: 30s`, `max_deliver: 5`, *backoff* `[1s, 5s, 30s, 2m]`; ao esgotar, o *advisory* de `MAX_DELIVERIES` move a mensagem para `<STREAM>_DLQ` com alerta.

## 4. Geração e testes

- Tipos TS e Pydantic gerados do YAML (`@asyncapi/modelina`).
- Testes de contrato de mensagem com **Pact (message pacts)**: o consumidor define o que espera; o produtor verifica no CI.
- Validação no CI:

```bash
npx @asyncapi/cli validate contracts/asyncapi/esquadro-events.yaml
npx @asyncapi/cli diff origin-main.yaml contracts/asyncapi/esquadro-events.yaml --type breaking
```
