# ADR-0004 — NATS JetStream como barramento de eventos

- Status: Aceito
- Data: 2026-11-08
- Requisitos: RNF-014, RNF-060, RNF-071

## Opções consideradas
1. Kafka (Strimzi) — robusto, mas ≥ 2–3 GB de RAM e operação pesada.
2. RabbitMQ — bom, porém sem *log* persistente reprocessável no mesmo nível.
3. **NATS JetStream** — binário único, ~50–150 MB de RAM, persistência, *consumers* duráveis, *work queues*, KV e *object store*.
4. Redis Streams — mistura responsabilidades com cache.

## Decisão
NATS JetStream (Helm oficial), *streams* por contexto (`PROJETO`, `ENGENHARIA`, `CATALOGO`, `COMERCIAL`, `PRODUCAO`, `IA`), retenção de 7 dias / 2 GB, *consumers* duráveis com *ack* explícito, `max_deliver = 5` e DLQ (`<STREAM>_DLQ`). Mensagens em **CloudEvents 1.0** (ADR-0012), descritas em AsyncAPI 3.0. Também é a *work queue* do corte otimizado.

## Consequências
- (+) Leve, suportado pelo AsyncAPI, com propagação de *trace context* em *headers*.
- (−) Menos ferramentas de ecossistema que Kafka; aceitável no porte atual.

## Confirmação
Contratos AsyncAPI validados no CI; testes de integração com Testcontainers NATS.
