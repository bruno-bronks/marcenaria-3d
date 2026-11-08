# CI/CD

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 10 — CI/CD |
| Entradas | [quality-gates.md](../09-qualidade/quality-gates.md), [sast-sbom.md](../09-qualidade/sast-sbom.md), [convenções](../00-governanca/convencoes.md#3-repositórios) |
| Saídas | `.github/workflows/*`, imagens assinadas no GHCR, PRs no `esquadro-deploy` |
| Critério de saída | Pipeline verde ponta a ponta; artefato imutável e assinado; promoção só por Git |

## 1. Visão do pipeline

```mermaid
flowchart LR
  subgraph PR["Pull request (G2)"]
    A[affected<br/>turbo --filter] --> L[lint + tipos]
    L --> T[unit · prop · golden]
    T --> I[integração<br/>Testcontainers]
    I --> C[contratos<br/>Pact · oasdiff]
    A --> S[SAST · segredos · SCA · IaC]
    T --> M[mutation incremental]
    C --> Q[Sonar quality gate]
    S --> Q
    M --> Q
  end
  subgraph MAIN["main (G3)"]
    B[build imagens<br/>buildx · distroless] --> SB[SBOM Syft]
    B --> SG[cosign sign + attest<br/>SLSA L3]
    SG --> PU[push GHCR por digest]
    PU --> EF[ambiente efêmero<br/>namespace no staging]
    EF --> E2E[E2E Playwright · k6 · Lighthouse]
    EF --> DAST[DAST ZAP · Nuclei]
    E2E --> CID[Pact can-i-deploy]
    DAST --> CID
    CID --> PRD[PR automático no<br/>esquadro-deploy: staging]
  end
  subgraph GITOPS["GitOps (G4)"]
    ST[Argo CD sync staging] --> SM[smoke + SLO 30 min]
    SM --> PP[PR de promoção prod<br/>aprovação humana]
    PP --> RO[Argo Rollouts canary]
  end
  Q --> B
  PRD --> ST
```

## 2. Ferramentas

| Função | Escolha |
|---|---|
| Orquestração | **GitHub Actions** (runners hospedados; *self-hosted runner* na VPS de staging só para jobs que precisam do cluster) |
| Monorepo | pnpm workspaces + **Turborepo** (cache remoto) para TS; **uv** para Python; execução só dos projetos afetados |
| Imagens | Docker Buildx, multi-stage, distroless, `SOURCE_DATE_EPOCH` (reprodutível), cache GHA |
| Registro | GHCR (`ghcr.io/<org>/esquadro-<svc>@sha256:...`) |
| Versão | Changesets (TS) e python-semantic-release; tags `svc@x.y.z` |
| Segredos de CI | OIDC do GitHub para registros/assinatura; nenhum segredo de produção no CI |

## 3. Workflows

| Arquivo | Gatilho | Conteúdo |
|---|---|---|
| `ci.yml` | `pull_request` | G2 completo para os projetos afetados |
| `release.yml` | `push` em `main` | G3: build, SBOM, assinatura, efêmero, E2E, DAST, PR para staging |
| `nightly.yml` | cron 03:00 BRT | propriedades 10 000 casos, mutation completo, k6, evals de IA, DAST completo, Dependency-Track |
| `promote.yml` | `workflow_dispatch` / label | PR de promoção staging → prod no `esquadro-deploy` |
| `contracts.yml` | mudança em `contracts/**` | lint, diff, geração de clientes, publicação no Pact Broker |
| `z-typecheck.yml` | mudança em `docs/03-notacao-z/**` | `fuzz -t` na transcrição LaTeX |

## 4. Exemplo (trecho) — `ci.yml`

```yaml
name: ci
on: pull_request
permissions: { contents: read, security-events: write, pull-requests: write }
concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }
jobs:
  verificar:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - uses: astral-sh/setup-uv@v5
      - run: pnpm install --frozen-lockfile
      - run: pnpm turbo run lint typecheck test test:prop test:golden --filter='...[origin/main]'
      - run: pnpm turbo run test:integration test:contract --filter='...[origin/main]'
      - run: pnpm stryker run --incremental
        working-directory: packages/core
      - run: npx @redocly/cli lint contracts/openapi/esquadro-api.yaml
      - run: npx @asyncapi/cli validate contracts/asyncapi/esquadro-events.yaml
  seguranca:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: gitleaks/gitleaks-action@v2
      - uses: semgrep/semgrep-action@v1
        with: { config: "p/owasp-top-ten p/typescript p/python .semgrep/esquadro.yml" }
      - uses: aquasecurity/trivy-action@0.28.0
        with: { scan-type: fs, severity: "CRITICAL,HIGH", exit-code: "1", ignore-unfixed: true }
```

As versões das *actions* são fixadas por **SHA de commit** no arquivo real (Renovate atualiza).

## 5. Ambientes

| Ambiente | Onde | Como nasce | Dados |
|---|---|---|---|
| Local | Docker Compose ou k3d | `pnpm dev` / `tilt up` | *seeds* |
| Efêmero (por release) | namespace `pr-<sha>` na VPS de staging | Argo CD ApplicationSet (gerador *pull request*) | *seeds* + projetos de referência |
| Staging | VPS Hostinger KVM 4 | Argo CD | anonimizados |
| Produção | VPS Hostinger KVM 8 | Argo CD + Rollouts | reais |

## 6. Métricas do pipeline (DORA)

Frequência de deploy, *lead time* de mudança, taxa de falha de mudança e tempo de restauração, coletados dos eventos do GitHub e do Argo CD (exportador para Prometheus) — ver [feedback.md](../13-melhoria-continua/feedback.md).
