# Feedback — produto, usuários e entrega

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 13 — Feedback |
| Entradas | [observabilidade.md](../12-observabilidade/observabilidade.md), [visão do produto §4](../01-requisitos/visao-produto.md#4-objetivos-e-métricas-de-sucesso-12-meses) |
| Saídas | [melhoria-continua.md](melhoria-continua.md), backlog |
| Critério de saída | Canais ativos, métricas de produto e DORA coletadas e visíveis |

## 1. Canais de feedback

| Canal | Fonte | Frequência | Vai para |
|---|---|---|---|
| **Telemetria de produto** | Eventos de uso (PostHog *self-hosted* ou eventos próprios no Postgres), com consentimento | contínua | dashboard de produto |
| **Feedback no app** | Botão "Sugerir melhoria / relatar problema" com captura de contexto (tela, `traceId`, versão) — sem dados do cliente final | contínua | triagem semanal |
| **Revisão de IA** | 👍/👎 e motivo em cada proposta e achado de revisão | contínua | evals (casos reais viram teste) |
| **NPS / CSAT** | Pesquisa in-app a cada 90 dias por usuário; CSAT após exportar para produção | trimestral | revisão de produto |
| **Entrevistas** | 5 marceneiros/mês (rodízio por plano) | mensal | requisitos |
| **Suporte** | Tickets com `traceId` | contínua | triagem, incidentes |
| **Produção real** | Divergência custo orçado × custo de compra informado (opt-in) | por projeto | calibração de RF-030 |
| **Operacional** | SLOs, alertas, postmortems | contínua | confiabilidade |
| **Entrega (DORA)** | GitHub + Argo CD | contínua | engenharia |

## 2. Métricas de produto (ligadas aos objetivos)

| Objetivo (visão) | Métrica | Como medimos |
|---|---|---|
| Orçar mais rápido | Mediana de tempo `projeto.criado` → `orcamento.enviado` | eventos de domínio |
| Reduzir desperdício | Aproveitamento médio por chapa | `esquadro_corte_aproveitamento_ratio` |
| Precisão de custo | Desvio orçado × real | formulário pós-obra (opt-in) |
| Conversão | `aprovado ÷ enviado` | eventos de domínio |
| Adoção | Tenants ativos semanais, retenção D30/D90 | telemetria de produto |
| Valor da produção | Exportações de produção por projeto aprovado | `esquadro_exportacao_total` |
| Valor da IA | % de propostas aplicadas; % de achados aceitos | eventos + feedback 👍/👎 |

## 3. DORA

| Métrica | Fonte | Alvo (12 meses) |
|---|---|---|
| Frequência de deploy | merges de promoção para produção | diária |
| *Lead time* de mudança | primeiro commit → em produção | < 1 dia |
| Taxa de falha de mudança | deploys com rollback/hotfix ÷ total | < 15 % |
| Tempo de restauração | início do incidente → SLO recuperado | < 1 h |

Coletadas por exportador (GitHub API + webhooks do Argo CD → Prometheus) e exibidas no dashboard "Entrega".

## 4. Privacidade do feedback

- Telemetria de produto só com consentimento do tenant (termo de uso) e opção de desligar por usuário.
- Nenhum dado do cliente final (nome, telefone, endereço, valores individuais) entra em telemetria de produto.
- Feedback de IA que vira caso de eval é anonimizado e revisado por humano antes de entrar no repositório.
