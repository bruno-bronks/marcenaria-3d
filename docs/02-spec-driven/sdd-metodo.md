# Spec-Driven Development (SDD)

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 02 — Spec-Driven Development |
| Entradas | [Requisitos](../01-requisitos/) |
| Saídas | [specs/](specs/), [Notação Z](../03-notacao-z/especificacao-formal.md), [contratos](../07-contratos/) |
| Critério de saída | Toda SPEC "Aprovada"; zero RF "M" sem SPEC; cada SPEC com exemplos que viram testes |

## 1. Princípio

**A especificação é a fonte da verdade; o código é uma derivação dela.** Testes, contratos e tipos são gerados ou verificados a partir das specs, nunca o contrário. Isso vale para humanos e para agentes de IA de codificação: um agente recebe a SPEC + o plano + a tarefa, nunca "faça a feature X".

```mermaid
flowchart LR
  RF[RF / RNF] --> SPEC[SPEC-NNN<br/>comportamento]
  SPEC --> Z[Esquema Z<br/>invariantes]
  SPEC --> CT[Contrato<br/>OpenAPI / AsyncAPI]
  SPEC --> PL[Plano técnico<br/>por SPEC]
  PL --> TK[Tarefas atômicas]
  Z --> PBT[Testes de propriedade]
  CT --> CTT[Testes de contrato<br/>Pact / Schemathesis]
  SPEC --> EX[Exemplos] --> UT[Testes de unidade<br/>e aceitação]
  TK --> CODE[Código]
  PBT & CTT & UT --> CODE
```

## 2. Artefatos por SPEC

Cada SPEC vive em `docs/02-spec-driven/specs/SPEC-NNN-nome.md` e, durante a implementação, ganha dois irmãos:

| Arquivo | Conteúdo | Quem escreve |
|---|---|---|
| `SPEC-NNN-nome.md` | **O quê** e **por quê**: comportamento, regras, exemplos, erros | Produto + tech lead |
| `SPEC-NNN-nome.plano.md` | **Como**: serviço, módulos, padrões, contratos, migrações, riscos | Engenharia |
| `SPEC-NNN-nome.tarefas.md` | Lista ordenada de tarefas de ≤ 1 dia, cada uma com o teste que a prova | Engenharia (ou agente) |

Ferramentas compatíveis com este formato: GitHub Spec Kit (`/specify`, `/plan`, `/tasks`), Kiro, ou agentes de código (Claude Code) lendo a pasta `docs/`.

## 3. Modelo de SPEC

```markdown
# SPEC-NNN — Título
| Status | Rascunho | Requisitos | RF-…, RNF-… | Contexto | <bounded context> | Serviço | <svc> |

## 1. Objetivo           — uma frase de resultado para o usuário
## 2. Escopo             — dentro / fora
## 3. Modelo de dados    — tipos com unidades e limites
## 4. Regras             — R1, R2… numeradas, testáveis, sem ambiguidade
## 5. Entradas e saídas  — assinatura das operações
## 6. Erros              — código, condição, mensagem pt-BR
## 7. Exemplos           — tabelas que viram testes (T-SPEC-NNN-NN)
## 8. Requisitos de qualidade — RNF aplicáveis com alvo
## 9. Observabilidade    — spans, métricas, eventos de log
## 10. Questões abertas  — devem estar vazias para "Aprovado"
## Histórico
```

## 4. Regras de escrita

1. **Toda regra é testável.** "O sistema deve ser rápido" é proibido; "p95 < 2 s para 300 peças" é aceito.
2. **Use os termos do [glossário](../00-governanca/glossario.md)** e as [convenções](../00-governanca/convencoes.md) (mm, eixos, fita).
3. **Comportamento atual do protótipo é especificação até prova em contrário.** Quando uma regra herdada parecer errada, registre em "Questões abertas" — não corrija em silêncio.
4. **Exemplos com números reais**, extraídos das configurações padrão (`DEF_SETTINGS`, `TYPES`, `CATALOG_BASE`).
5. **Erros têm código estável** (`CORTE_PECA_NAO_CABE`), usado na API (RFC 9457 `type`) e na UI.

## 5. Ciclo de vida

`Rascunho` → `Em revisão` (PR na pasta `docs/`) → `Aprovado` (merge) → `Implementada` (todos os testes rastreáveis verdes) → `Substituída`.
Mudanças em SPEC aprovada entram como novo item no "Histórico" com versão SemVer da SPEC.

## 6. Índice das SPECs

| SPEC | Título | Contexto | Requisitos |
|---|---|---|---|
| [SPEC-001](specs/SPEC-001-modulo-parametrico.md) | Módulo paramétrico, peças e ferragens | Projeto + Engenharia | RF-001…RF-013, RF-080, RF-081 |
| [SPEC-002](specs/SPEC-002-plano-de-corte.md) | Plano de corte | Engenharia | RF-020…RF-026 |
| [SPEC-003](specs/SPEC-003-orcamento-custos.md) | Orçamento e custos | Comercial | RF-030…RF-034 |
| [SPEC-004](specs/SPEC-004-catalogo-e-conectores.md) | Catálogo e conectores de fornecedor | Catálogo | RF-040…RF-045 |
| [SPEC-005](specs/SPEC-005-exportacoes-producao.md) | Exportações e produção | Produção | RF-050…RF-056 |
| [SPEC-006](specs/SPEC-006-assistente-ia.md) | Assistente de IA, RAG, GraphRAG e MCP | IA | RF-060…RF-064 |
| [SPEC-007](specs/SPEC-007-identidade-tenancy.md) | Identidade, empresas, planos e aprovação | Identidade + Comercial | RF-070…RF-074 |
