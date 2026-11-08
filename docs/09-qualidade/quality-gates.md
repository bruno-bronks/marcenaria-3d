# Quality gates

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 09 — Quality Gates |
| Entradas | [TDD](tdd-estrategia.md), [SAST + SBOM](sast-sbom.md), [RNF](../01-requisitos/requisitos-nao-funcionais.md) |
| Saídas | Configuração do pipeline [CI/CD](../10-entrega/ci-cd.md) |
| Critério de saída | Todos os limites automatizados; nenhum gate depende de julgamento manual |

Gates são **binários e automáticos**. Exceção só por registro de desvio ([processo-e-gates §5](../00-governanca/processo-e-gates.md#5-registro-de-desvios)) com prazo.

## 1. Gates por estágio

### G1 — Pré-commit (local, < 15 s)
- Prettier, ESLint/ruff, `tsc --noEmit` incremental, Gitleaks, Conventional Commit (commitlint).

### G2 — Pull request (CI, alvo < 15 min)

| Gate | Limite | Ferramenta |
|---|---|---|
| Build e tipos | 0 erro (`tsc`, `mypy --strict`) | Turborepo, uv |
| Lint | 0 erro; avisos não aumentam | ESLint, ruff |
| Testes unitários, propriedade, caracterização, integração, contrato, aceitação | 100 % verdes; 0 teste ignorado novo sem issue | Vitest, pytest, Pact, playwright-bdd |
| Cobertura de linhas/ramos (código novo) | ≥ 80 % por serviço; ≥ 95 % no `@esquadro/core` | V8 coverage / coverage.py → Sonar |
| Mutation score (incremental) | ≥ 70 % no core e domínios críticos | Stryker, mutmut |
| Complexidade cognitiva | ≤ 15 por função | Sonar |
| Duplicação | ≤ 3 % no código novo | Sonar |
| Ciclos de dependência / camadas | 0 violação (domínio não importa adaptador/framework) | dependency-cruiser, import-linter |
| Contratos | lint OK; sem *breaking* não aprovado | Redocly, oasdiff, AsyncAPI CLI |
| SAST | 0 crítico/alto novo | Semgrep, CodeQL, Bandit |
| Segredos | 0 | Gitleaks |
| SCA | 0 crítico/alto *com correção disponível* | Trivy, osv-scanner |
| IaC | 0 crítico/alto | Trivy config, Checkov, kube-score |
| Rastreabilidade | Título do PR com `SPEC-NNN` ou `RF/RNF`; teste com `T-SPEC-*` quando a SPEC é tocada | script `trace-check` |
| Bundle do front | inicial ≤ 350 kB gzip; não cresce > 5 % sem justificativa | `size-limit` |
| Evals de IA (se tocar `services/ia/prompts/` ou `services/ia/regras/`) | limites de [ia-agentes §8](../08-microservicos/ia-agentes.md#8-avaliação-gate-de-qualidade-da-ia) | DeepEval/Ragas |

### G3 — Pós-merge / candidato a release

| Gate | Limite | Ferramenta |
|---|---|---|
| Imagem | assinada, SBOM e proveniência anexados | Cosign, Syft, SLSA |
| Vulnerabilidade da imagem | 0 crítico; alto só com VEX | Grype |
| E2E no ambiente efêmero | 100 % verde em 3 navegadores | Playwright |
| Desempenho | RNF-001 (p95 corte < 2 s), RNF-004 (p95 API) no cenário de carga | k6 |
| Lighthouse | LCP < 2,5 s, a11y ≥ 95, *best practices* ≥ 95 | Lighthouse CI |
| Acessibilidade | 0 violação *serious/critical* | axe-core |
| DAST | 0 alto; médio com justificativa | [dast.md](../10-entrega/dast.md) |
| `can-i-deploy` | consumidores compatíveis com a versão | Pact Broker |

### G4 — Produção (progressivo)
- *Canary* (Argo Rollouts) 10 % → 50 % → 100 % com **análise automática**: taxa de erro 5xx < 1 % e p95 dentro do SLO durante 10 min por etapa; senão *rollback* automático.
- Orçamento de erro: se o SLO do mês estiver consumido > 100 %, apenas correções e melhorias de confiabilidade são promovidas (*error budget policy*).

## 2. Configuração Sonar (resumo)

```properties
sonar.qualitygate.wait=true
# Quality Gate "Esquadro" (código novo):
#  coverage >= 80 ; duplicated_lines_density <= 3
#  new_security_hotspots_reviewed = 100% ; new_reliability_rating = A ; new_security_rating = A
#  new_maintainability_rating = A
```

## 3. Responsabilidades

| Papel | O que faz com os gates |
|---|---|
| Autor do PR | Mantém tudo verde; nunca desabilita um gate no PR |
| Revisor | Verifica rastreabilidade e o ciclo TDD (commit de teste antes do código) |
| Tech lead | Aprova desvios temporários com prazo |
| Plataforma | Mantém ferramentas e limites; revisa limites trimestralmente (a meta só sobe) |
