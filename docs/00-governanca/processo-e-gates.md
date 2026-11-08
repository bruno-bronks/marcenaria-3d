# Processo de engenharia e gates de fase

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | Governança (transversal) |
| Entradas | Pedido do produto, [ROTEIRO.md](../../ROTEIRO.md), protótipo [esquadro.html](../../esquadro.html) |
| Saídas | Regras que todas as fases seguem |
| Critério de saída | — (documento normativo) |

## 1. Regra de ouro

> **Nenhuma linha de código de produto é escrita antes que a fase anterior tenha passado no seu gate.**
> A única exceção é o *spike* exploratório, que vive num branch `spike/*`, tem prazo de no máximo 3 dias e é **descartado** — o aprendizado volta como ADR ou SPEC.

O fluxo é obrigatório e sequencial na primeira passada. Depois que o sistema existe, cada mudança percorre o mesmo fluxo em miniatura (ver §4).

```mermaid
flowchart TD
  R[01 Requisitos] --> S[02 Spec-Driven Development]
  S --> Z[03 Notação Z]
  Z --> A[04 Arquitetura]
  A --> C4[05 C4 Model]
  C4 --> DP[06 Design Patterns]
  DP --> API[07 OpenAPI + AsyncAPI]
  API --> MS[08 Microserviços]
  MS --> TDD[09 TDD]
  TDD --> SEC[09 SAST + SBOM]
  SEC --> QG[09 Quality Gates]
  QG --> CI[10 CI/CD]
  CI --> DAST[10 DAST]
  DAST --> GO[10 GitOps]
  GO --> K8S[11 VPS Hostinger / k3s]
  K8S --> OTEL[12 OpenTelemetry]
  OTEL --> OBS[12 Observabilidade]
  OBS --> FB[13 Feedback]
  FB --> MC[13 Melhoria contínua]
  MC -->|novos requisitos| R
```

## 2. Gates por fase

Cada gate tem um **artefato verificável**. "Achamos que está bom" não passa gate.

| # | Fase | Artefato obrigatório | Critério de saída (gate) | Aprovador |
|---|---|---|---|---|
| 1 | Requisitos | `01-requisitos/*` | Todo RF tem critério de aceite em Gherkin; todo RNF é mensurável (número + unidade + método de medição) | Produto |
| 2 | SDD | `02-spec-driven/specs/SPEC-*` | Toda SPEC referencia RFs, define entradas/saídas, erros e exemplos; zero RF órfão | Tech lead |
| 3 | Notação Z | `03-notacao-z/especificacao-formal.md` | Invariantes do domínio de engenharia (peças, corte, custo) formalizadas; cada invariante mapeada para uma propriedade de teste | Tech lead |
| 4 | Arquitetura | `04-arquitetura/*` + ADRs | Atributos de qualidade priorizados; toda decisão estrutural com ADR "Aceito" | Arquiteto |
| 5 | C4 | `05-c4/*` | Níveis 1–3 completos; nível 4 para o core | Arquiteto |
| 6 | Design Patterns | `06-design-patterns/*` | Cada padrão justificado por um problema real da SPEC (sem padrão "porque sim") | Arquiteto |
| 7 | Contratos | `contracts/openapi/*.yaml`, `contracts/asyncapi/*.yaml` | Lint sem erro (Redocly, AsyncAPI CLI); exemplos válidos contra o schema; revisão de consumidor | Arquiteto + consumidores |
| 8 | Microserviços | `08-microservicos/*` | Cada serviço tem dono, dados próprios, contratos, SLO e orçamento de recurso na VPS | Arquiteto |
| 9 | TDD | testes no repositório | Testes escritos **antes** do código (commit de teste vermelho visível no histórico do PR) | Revisor do PR |
| 10 | SAST + SBOM | relatórios no pipeline | 0 crítico/alto aberto; SBOM CycloneDX gerado e assinado | Segurança |
| 11 | Quality Gates | `09-qualidade/quality-gates.md` | Todos os limites atendidos (cobertura, mutação, complexidade, duplicação) | Automático |
| 12 | CI/CD | `.github/workflows/*` | Pipeline verde de ponta a ponta; artefato imutável e assinado | Automático |
| 13 | DAST | relatório ZAP/Nuclei | 0 alerta alto; médios com justificativa registrada | Segurança |
| 14 | GitOps | repo `esquadro-deploy` | Ambiente reconstruível a partir do Git; zero `kubectl apply` manual | Plataforma |
| 15 | Cloud/K8s | `11-plataforma/*` | Hardening aplicado; backup testado com restauração real | Plataforma |
| 16 | OpenTelemetry | instrumentação | Trace atravessa front → BFF → serviço → NATS → consumidor sem quebrar | Plataforma |
| 17 | Observabilidade | dashboards + alertas | SLOs publicados; todo alerta tem runbook | Plataforma |
| 18 | Feedback | `13-melhoria-continua/feedback.md` | Canais ativos e métricas DORA coletadas | Produto |
| 19 | Melhoria contínua | backlog priorizado | Achados viram RF/RNF/ADR novos (o ciclo fecha) | Produto + Tech lead |

## 3. Definição de Pronto (DoD) de uma tarefa

- [ ] Ligada a um RF/RNF e a uma SPEC (ID no título do PR, ex.: `feat(corte): SPEC-002 respeitar veio [RF-031]`).
- [ ] Teste falhando commitado antes da implementação.
- [ ] Contrato atualizado (se a interface mudou) e versão incrementada conforme [versionamento](../07-contratos/versionamento-e-compatibilidade.md).
- [ ] Spans/métricas OpenTelemetry nos caminhos novos.
- [ ] Pipeline verde com todos os quality gates.
- [ ] Documentação e matriz de rastreabilidade ([README](../README.md#matriz-de-rastreabilidade)) atualizadas.

## 4. Fluxo em miniatura para mudanças

Para cada mudança depois da primeira entrega:

1. **Requisito** — issue com RF/RNF novo ou alterado.
2. **Spec** — delta na SPEC (seção "Histórico").
3. **Z** — só se tocar invariantes do domínio de engenharia ou orçamento.
4. **ADR** — só se mudar estrutura, tecnologia ou contrato público.
5. **Contrato → teste → código → pipeline → deploy GitOps → observar**.

Mudanças triviais (texto de UI, cor, typo) pulam 2–4, mas nunca pulam teste e pipeline.

## 5. Registro de desvios

Desvio de qualquer gate exige um registro em `docs/00-governanca/desvios/AAAA-MM-DD-titulo.md` com: gate afetado, motivo, risco, prazo de correção e aprovador. Desvio sem prazo é proibido.
