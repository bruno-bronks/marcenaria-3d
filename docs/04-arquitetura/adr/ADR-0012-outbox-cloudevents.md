# ADR-0012 — Outbox transacional + CloudEvents

- Status: Aceito
- Data: 2026-11-08
- Requisitos: RNF-013, RNF-014, RNF-060

## Contexto e problema
Gravar no banco e publicar evento em operações separadas perde eventos (falha entre as duas) ou publica eventos de transações desfeitas.

## Decisão
Cada serviço grava o evento na tabela `outbox` **na mesma transação** da mudança de estado. Um *relay* (no próprio serviço, `LISTEN/NOTIFY` + varredura a cada 1 s) publica no NATS com `Nats-Msg-Id = event.id` (deduplicação do JetStream) e marca como enviado. Consumidores são **idempotentes** (tabela `inbox` com os `event.id` processados). Formato **CloudEvents 1.0** (*binary mode*, atributos em headers NATS), `type = esquadro.<contexto>.<entidade>.<fato>.v<N>`, `traceparent` como extensão.

## Consequências
- (+) Entrega *at-least-once* com efeito *exactly-once* no consumidor.
- (−) Latência de publicação de até ~1 s; tabela `outbox` com limpeza diária.

## Confirmação
Teste de integração que derruba o NATS entre o *commit* e a publicação e verifica a entrega posterior.
