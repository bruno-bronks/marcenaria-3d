# Observabilidade — SLOs, dashboards e alertas

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 12 — Observabilidade |
| Entradas | [opentelemetry.md](opentelemetry.md), [RNF](../01-requisitos/requisitos-nao-funcionais.md) |
| Saídas | SLOs publicados, dashboards versionados, alertas com runbooks, [feedback](../13-melhoria-continua/feedback.md) |
| Critério de saída | Todo SLO com SLI implementado; todo alerta com runbook; dashboards como código |

## 1. SLIs e SLOs (janela de 28 dias)

| SLO | SLI | Alvo | Origem |
|---|---|---|---|
| Disponibilidade da API | requisições não-5xx ÷ total (exclui 4xx), medido no Traefik | **99,5 %** | RNF-010 |
| Latência de leitura | % de `GET` com duração < 300 ms | 95 % | RNF-004 |
| Latência de escrita | % de mutações com duração < 800 ms | 95 % | RNF-004 |
| Corte | % de `corte.calcular` (servidor, ≤ 300 peças) < 2 s | 95 % | RNF-001 |
| Exportação | % de jobs concluídos com sucesso em < 60 s | 99 % | SPEC-005 |
| Eventos | % de eventos da outbox publicados em < 5 s | 99,9 % | ADR-0012 |
| IA — validade | % de propostas que passam no core | 95 % | SPEC-006 R14 |
| IA — latência | % de gerações concluídas em < 20 s | 95 % | RNF-073 |
| Front | % de sessões com LCP < 2,5 s (RUM) | 75 % (p75) | RNF-003 |
| Sonda externa | verificação sintética de fora da Hostinger (GitHub Actions, a cada 5 min; F6.3, [status/README.md](../../status/README.md)) do site, da API, do login e do conector | 99,5 % | RNF-010 |

SLOs definidos como código com **Sloth** (ou Pyrra) → regras Prometheus de *recording* e *burn rate*.

## 2. Alertas (somente sintomas, baseados em SLO)

| Alerta | Condição | Severidade | Ação |
|---|---|---|---|
| `SLOQueimaRapida` | *burn rate* > 14,4 em 1 h e 5 min | crítica — notificação imediata (Telegram/WhatsApp + e-mail) | runbook `rb-slo-queima` |
| `SLOQueimaLenta` | *burn rate* > 1 em 3 dias e 6 h | aviso — horário comercial | revisar tendência |
| `InvarianteViolada` | `esquadro_invariante_violada_total` aumentou | crítica | `rb-invariante` (resultado otimizado já foi descartado; investigar entrada) |
| `OutboxAtrasada` | `esquadro_outbox_pendentes > 100` por 10 min | alta | `rb-outbox` |
| `DLQComMensagens` | qualquer mensagem em `*_DLQ` | alta | `rb-dlq` |
| `BackupFalhou` | último backup CNPG > 26 h ou WAL archiving falhando | crítica | `rb-backup` |
| `NoSemFolga` | memória disponível do nó < 2 GiB por 15 min | alta | `rb-capacidade` |
| `CertificadoExpirando` | < 14 dias | aviso | `rb-cert` |
| `CustoIAAnormal` | custo/hora > 3× a média de 7 dias | alta | `rb-custo-ia` (corta por limite de plano se necessário) |
| `ArgoOutOfSync` | > 10 min | aviso | `rb-gitops` |

Runbooks em `docs/12-observabilidade/runbooks/rb-*.md` com: sintoma, impacto, diagnóstico (consultas prontas LogQL/PromQL/TraceQL), mitigação, escalonamento.

## 3. Dashboards (como código)

Versionados como JSON (Grafana *provisioning* / Grafonnet) no `esquadro-deploy/plataforma/observabilidade/dashboards/`:

1. **Visão executiva** — SLOs e orçamento de erro, tenants ativos, orçamentos emitidos/aprovados, conversão, aproveitamento médio de chapa (objetivo de negócio ≥ 82 %).
2. **RED por serviço** — *Rate, Errors, Duration* por rota (gerado de *span metrics*), mapa de serviços (Tempo *service graph*).
3. **USE do nó** — CPU, memória, disco, rede, saturação; uso vs. orçamento por namespace.
4. **Dados** — Postgres (conexões, *locks*, replicação, tamanho, *slow queries* via `pg_stat_statements`), NATS (consumidores, pendentes, DLQ), Valkey, MinIO.
5. **Engenharia** — distribuição de duração e aproveitamento por estratégia; ganho da otimizada vs. rápida.
6. **IA** — custo por plano/modelo, tokens, latência por nó do grafo, taxa de proposta válida, *recall* das evals noturnas.
7. **Front (RUM)** — Web Vitals (LCP, INP, CLS) por página, erros JS, fps do viewer (amostrado).
8. **Entrega (DORA)** — ver [feedback.md](../13-melhoria-continua/feedback.md).

## 4. Retenção e custo

| Sinal | Retenção | Observação |
|---|---|---|
| Métricas | 30 dias (Prometheus local); agregados mensais exportados para storage externo | |
| Logs | 14 dias (Loki, *chunks* em MinIO) | auditoria de aprovação/contrato fica no banco, não no Loki |
| Traces | 7 dias (Tempo, MinIO) | *tail sampling*: 100 % erros/lentos/IA + 20 % do restante |
| Perfis (opcional) | 3 dias | Pyroscope |

## 5. Correlação

- Log → trace: campo `trace_id` com *derived field* no Grafana.
- Trace → logs e métricas: *trace to logs/metrics* configurado no datasource Tempo.
- Erro na UI exibe o `traceId` (do `Problema`) para o usuário copiar no suporte.
