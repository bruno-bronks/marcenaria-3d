# OpenTelemetry — instrumentação

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 12 — OpenTelemetry |
| Entradas | [ADR-0007](../04-arquitetura/adr/ADR-0007-opentelemetry.md), seções "Observabilidade" das SPECs |
| Saídas | Pacotes `@esquadro/otel` e `esquadro_otel`, Collector configurado |
| Critério de saída | Trace contínuo navegador → BFF → serviço → NATS → consumidor (RNF-060) |

## 1. Arquitetura de telemetria

```mermaid
flowchart LR
  WEB[Navegador<br/>OTel web + Web Vitals] -->|OTLP/HTTP via BFF /otel| BFF
  BFF & SVC[Serviços TS<br/>@esquadro/otel] -->|OTLP gRPC| COL[OTel Collector<br/>gateway]
  IA[ia-svc<br/>esquadro_otel] -->|OTLP gRPC| COL
  K8S[kubelet · cAdvisor · kube-state-metrics] --> PROM
  PG[(Postgres exporter)] --> PROM
  NATS[(NATS exporter)] --> PROM
  COL -->|traces| TEMPO[(Tempo)]
  COL -->|logs| LOKI[(Loki)]
  COL -->|métricas| PROM[(Prometheus)]
  TEMPO -->|service graph + span metrics| PROM
  PROM & LOKI & TEMPO --> GRAF[Grafana]
```

## 2. Bootstrap obrigatório

**TS (`@esquadro/otel`)** — carregado antes de qualquer import (`node --import @esquadro/otel/register`):

- `NodeSDK` com `@opentelemetry/auto-instrumentations-node` (HTTP, Fastify, `pg`, `undici`, `ioredis`), instrumentação NATS própria (injeta/extrai `traceparent` nos headers).
- `Resource`: `service.name`, `service.version`, `service.namespace=esquadro`, `deployment.environment.name`, `k8s.pod.name` (via *downward API*).
- Logs: `pino` com `pino-opentelemetry-transport`, correlação automática `trace_id`/`span_id`.
- *Redaction* central: `cliente.*`, `authorization`, `cookie`, `credencial`, `token` nunca exportados.

**Python (`esquadro_otel`)** — `opentelemetry-distro` + instrumentações FastAPI, `psycopg`, `httpx`, NATS própria e **GenAI** (`opentelemetry-instrumentation-anthropic` ou spans manuais seguindo as convenções `gen_ai.*`).

## 3. Propagação

- W3C **Trace Context** + **Baggage** (apenas `tenant.plano` e `tenant.hash` — nunca o ID cru nem dados pessoais).
- HTTP: automática. NATS: `traceparent`/`tracestate` como headers da mensagem (também extensão CloudEvents). O consumidor cria span `CONSUMER` com *link* para o span produtor e continua o trace.
- Jobs assíncronos (`/v1/jobs/{id}`): o `traceparent` original é persistido com o job e usado como *link* no processamento.

## 4. Convenções de spans de domínio

| Span | Tipo | Atributos (além das convenções semânticas) |
|---|---|---|
| `core.gerar_pecas` | INTERNAL | `esquadro.modulo.tipo`, `esquadro.pecas.qtd` |
| `corte.calcular` | INTERNAL | `esquadro.corte.estrategia`, `esquadro.corte.pecas`, `esquadro.corte.chapas`, `esquadro.corte.aproveitamento_medio`, `esquadro.corte.parcial` |
| `orcamento.calcular` | INTERNAL | `esquadro.orcamento.versao`, `esquadro.orcamento.total_faixa` (faixa, não valor) |
| `fornecedor.chamar` | CLIENT | `esquadro.fornecedor.nome`, `esquadro.circuit.estado` |
| `exportacao.gerar` | INTERNAL | `esquadro.exportacao.tipo`, `esquadro.exportacao.bytes` |
| `ia.grafo.<no>` | INTERNAL | `esquadro.ia.grafo`, `esquadro.ia.tentativa` |
| `gen_ai.chat` | CLIENT | `gen_ai.system`, `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `esquadro.ia.custo_centavos` (conteúdo de prompt **não** registrado por padrão) |
| `ia.rag.recuperar` | INTERNAL | `esquadro.rag.k`, `esquadro.rag.score_min` |
| `publicar <subject>` / `processar <subject>` | PRODUCER / CONSUMER | `messaging.system=nats`, `messaging.destination.name`, `messaging.message.id` |

## 5. Métricas de aplicação

| Métrica | Tipo | Rótulos |
|---|---|---|
| `http.server.request.duration` | histograma (semconv) | `http.route`, `http.response.status_code` |
| `esquadro_corte_duracao_ms` | histograma | `estrategia` |
| `esquadro_corte_aproveitamento_ratio` | histograma | `estrategia` |
| `esquadro_orcamento_emitido_total` / `_aprovado_total` | contador | `plano` |
| `esquadro_exportacao_total` | contador | `tipo` |
| `esquadro_conector_erros_total` | contador | `fornecedor` |
| `esquadro_ia_custo_centavos_total` | contador | `plano`, `modelo` |
| `esquadro_ia_proposta_valida_ratio` | gauge (janela) | `modelo`, `versao_prompt` |
| `esquadro_outbox_pendentes` | gauge | `servico` |
| `esquadro_invariante_violada_total` | contador | `invariante` (Z7…Z14) — **deve ser sempre 0** |

Cardinalidade: proibido `tenant_id`, `projeto_id` ou `ref` como rótulo de métrica (vão para traces/logs).

## 6. Collector (trecho)

```yaml
receivers:
  otlp: { protocols: { grpc: {}, http: {} } }
processors:
  memory_limiter: { check_interval: 1s, limit_mib: 400 }
  batch: {}
  attributes/redact:
    actions:
      - { key: http.request.header.authorization, action: delete }
      - { key: http.request.header.cookie, action: delete }
  tail_sampling:
    policies:
      - { name: erros, type: status_code, status_code: { status_codes: [ERROR] } }
      - { name: lentos, type: latency, latency: { threshold_ms: 1000 } }
      - { name: ia, type: string_attribute, string_attribute: { key: service.name, values: [ia-svc] } }
      - { name: amostra, type: probabilistic, probabilistic: { sampling_percentage: 20 } }
exporters:
  otlp/tempo: { endpoint: tempo:4317, tls: { insecure: true } }
  loki: { endpoint: http://loki:3100/loki/api/v1/push }
  prometheusremotewrite: { endpoint: http://prometheus:9090/api/v1/write }
service:
  pipelines:
    traces:  { receivers: [otlp], processors: [memory_limiter, attributes/redact, tail_sampling, batch], exporters: [otlp/tempo] }
    logs:    { receivers: [otlp], processors: [memory_limiter, attributes/redact, batch], exporters: [loki] }
    metrics: { receivers: [otlp], processors: [memory_limiter, batch], exporters: [prometheusremotewrite] }
```

## 7. Testes de telemetria

- Teste de integração sobe Collector em memória (exporter `file`), executa a jornada "salvar projeto → corte calculado via NATS" e verifica um único `trace_id` com os spans esperados (RNF-060).
- Teste de *redaction*: requisição com nome de cliente "Marina" → nenhuma ocorrência nos arquivos exportados (T-SPEC-007-06).
