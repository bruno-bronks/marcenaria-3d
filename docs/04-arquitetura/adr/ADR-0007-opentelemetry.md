# ADR-0007 — OpenTelemetry + Grafana LGTM self-hosted

- Status: Aceito
- Data: 2026-11-08
- Requisitos: RNF-060…RNF-062

## Decisão
Instrumentação **somente** com OpenTelemetry (SDK Node e Python; *auto-instrumentation* + spans de domínio). Um **OTel Collector** (modo *gateway*) no cluster recebe OTLP e exporta para a stack Grafana *self-hosted*: **Tempo** (traces), **Loki** (logs), **Prometheus** (métricas; Mimir é desnecessário em nó único), **Grafana** (dashboards e alertas) e **Pyroscope** opcional (*profiling*). RUM no navegador com `@opentelemetry/sdk-trace-web` (amostrado).

## Opções consideradas
SaaS (Grafana Cloud free tier, Datadog, New Relic). Grafana Cloud free é o **plano B** se a VPS ficar sem folga de memória — o Collector permite trocar o destino sem tocar nos serviços.

## Consequências
- (+) Sem *lock-in*; custo zero de licença.
- (−) ~3–4 GB de RAM para a stack; retenção limitada (traces 7 dias, logs 14 dias, métricas 30 dias).

## Confirmação
Teste de propagação de trace (RNF-060) no CI de integração; *lint* que exige `@esquadro/otel` no *bootstrap* de cada serviço TS e `esquadro_otel` no Python.
