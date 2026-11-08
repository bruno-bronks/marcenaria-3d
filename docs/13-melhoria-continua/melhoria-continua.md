# Melhoria contínua

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 13 — Melhoria contínua |
| Entradas | [feedback.md](feedback.md), postmortems, SLOs, evals, DAST, auditorias |
| Saídas | Novos RF/RNF/ADR → volta para a fase 01 ([Requisitos](../01-requisitos/requisitos-funcionais.md)) |
| Critério de saída | Todo achado vira item rastreável no backlog com dono e prazo |

## 1. O ciclo fecha em Requisitos

```mermaid
flowchart LR
  OBS[Observabilidade<br/>SLOs · alertas] --> FB[Feedback<br/>usuários · produto · DORA]
  FB --> AN[Análise<br/>ritos abaixo]
  AN --> BK[Backlog priorizado<br/>RF · RNF · ADR · débito]
  BK --> RQ[01 Requisitos]
  RQ --> SDD[02 SDD …]
  SDD --> ETC[… fluxo completo …]
  ETC --> OBS
```

Nenhuma melhoria pula o fluxo: um achado de desempenho vira RNF com métrica; uma reclamação de usuário vira RF com cenário Gherkin; uma mudança estrutural vira ADR.

## 2. Ritos

| Rito | Frequência | Entradas | Saídas |
|---|---|---|---|
| **Triagem** | semanal (30 min) | feedback in-app, suporte, alertas não críticos | issues classificadas (bug, RF, RNF, débito) |
| **Revisão de SLO e orçamento de erro** | quinzenal | dashboards de SLO | decisão: seguir com features ou priorizar confiabilidade (*error budget policy*) |
| **Postmortem sem culpa** | após todo incidente crítico ou SLO violado | linha do tempo, traces, logs | documento em `docs/13-melhoria-continua/postmortems/AAAA-MM-DD-titulo.md` com ações rastreáveis |
| **Revisão de produto** | mensal | métricas §2 do feedback, entrevistas, NPS | priorização do próximo ciclo; atualização da visão |
| **Revisão de IA** | mensal | evals noturnas, 👍/👎, custo | ajustes de prompt/modelo/regras (via PR + evals) |
| **Revisão de arquitetura** | trimestral | ADRs, gatilhos (ex.: multi-nó, Qdrant), débito técnico, custo | ADRs novos ou "Substituído por" |
| **Revisão de segurança** | trimestral | DAST, SCA, modelo de ameaças, pentest | RNF de segurança, correções |
| **Ensaio de DR** | trimestral | plano de DR | relatório cronometrado; ajustes |
| **Retrospectiva** | quinzenal | o time | melhorias de processo (inclusive deste conjunto de documentos) |

## 3. Modelo de postmortem

```markdown
# Postmortem — <título>   (sem culpa)
- Data / duração / severidade / SLO afetado / orçamento de erro consumido
## Resumo
## Impacto (tenants, usuários, dados)
## Linha do tempo (UTC) — detecção, resposta, mitigação, resolução
## Causa raiz e fatores contribuintes (5 porquês)
## O que funcionou / o que não funcionou
## Ações — cada uma com ID (RF/RNF/ADR/issue), dono e prazo
```

## 4. Priorização

- **WSJF** (*Weighted Shortest Job First*) para o backlog: (valor ao usuário + criticidade de tempo + redução de risco) ÷ tamanho.
- Itens de segurança alta/crítica e violações de invariante (`InvarianteViolada`) entram **acima** de qualquer feature.
- Débito técnico: 20 % da capacidade de cada ciclo reservada.

## 5. Evolução deste conjunto de documentos

- Os documentos em `docs/` são código: mudam por PR, com revisão, e têm status.
- Métrica de saúde da documentação: % de RF com rastreabilidade completa na [matriz](../README.md#matriz-de-rastreabilidade) (meta 100 %), verificada pelo script `trace-check` no CI.
