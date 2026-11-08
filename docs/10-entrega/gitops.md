# GitOps

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 10 — GitOps |
| Entradas | [CI/CD](ci-cd.md), [ADR-0008](../04-arquitetura/adr/ADR-0008-gitops-argocd.md) |
| Saídas | Repositório `esquadro-deploy`, Argo CD configurado |
| Critério de saída | Ambiente inteiro reconstruível a partir do Git; zero `kubectl apply` manual em produção |

## 1. Princípios (OpenGitOps)

1. **Declarativo** — todo o estado desejado do cluster está em YAML.
2. **Versionado e imutável** — Git é a fonte da verdade; imagens referenciadas por *digest*.
3. **Puxado automaticamente** — Argo CD puxa do Git; o CI nunca tem credencial de produção.
4. **Reconciliado continuamente** — *drift* é detectado e corrigido (`selfHeal: true`).

## 2. Repositório `esquadro-deploy`

```
esquadro-deploy/
  bootstrap/
    argocd/                 instalação do Argo CD (Helm) + app-of-apps
    root-app.yaml
  plataforma/               componentes de cluster (ordem por sync-wave)
    cert-manager/           wave -10
    sealed-secrets/         wave -10
    kyverno/ + politicas/   wave -9   (verifyImages, non-root, requests obrigatórios, NetworkPolicy padrão)
    cloudnative-pg/         wave -8
    nats/                   wave -7
    valkey/ minio/          wave -7
    keycloak/               wave -6
    observabilidade/        wave -5   (otel-collector, prometheus, loki, tempo, grafana)
    argo-rollouts/          wave -5
  apps/
    _chart/                 chart Helm comum "esquadro-servico" (Deployment/Rollout, Service, HPA, PDB, NetworkPolicy, ServiceMonitor)
    bff/ projeto/ engenharia/ catalogo/ comercial/ producao/ ia/ web/
      values.yaml           comum
  ambientes/
    staging/  kustomization.yaml + values-<svc>.yaml (digest da imagem, réplicas, limites)
    producao/ kustomization.yaml + values-<svc>.yaml
  applicationsets/
    efemeros.yaml           gerador pull-request → namespaces pr-<sha> no staging
```

## 3. Fluxo de promoção

```mermaid
sequenceDiagram
  participant CI as GitHub Actions (esquadro)
  participant G as esquadro-deploy (Git)
  participant A as Argo CD (staging)
  participant P as Argo CD (produção)
  CI->>G: PR "engenharia@1.4.0 → staging" (digest + SBOM + atestação)
  Note over G: Checks: kubeconform, kube-score, Kyverno CLI, orçamento de recursos
  G->>G: merge automático se checks verdes
  A->>G: pull (poll 3 min / webhook)
  A->>A: sync + smoke tests (PostSync hook)
  CI->>G: PR "staging → produção" (após 30 min de SLO saudável)
  Note over G: Aprovação humana obrigatória (CODEOWNERS)
  P->>G: pull
  P->>P: Rollout canary 10% → 50% → 100% com AnalysisTemplate (Prometheus)
  P-->>G: falha na análise → rollback automático; PR de revert aberto
```

## 4. Segredos

- **Sealed Secrets** (ou SOPS + age, alternativa registrada): segredos cifrados com a chave pública do cluster e versionados no Git.
- A chave privada do controlador é exportada cifrada para o cofre offline (necessária para o DR).
- Rotação: credenciais de banco geradas pelo CloudNativePG; chaves do provedor de LLM e de cobrança rotacionadas a cada 90 dias (lembrete por alerta).

## 5. Políticas de admissão (Kyverno)

| Política | Efeito |
|---|---|
| `verificar-assinatura` | Só imagens `ghcr.io/<org>/esquadro-*` assinadas pelo workflow `release.yml` |
| `exigir-digest` | Tag mutável (`:latest`) proibida |
| `nao-root` / `readonly-rootfs` / `sem-privilegio` | Pod Security *restricted* |
| `exigir-requests-limits` | Todo container com `requests` e `limits` |
| `networkpolicy-padrao` | Gera `default-deny` em todo namespace novo |
| `rotulos-obrigatorios` | `app.kubernetes.io/name`, `version`, `part-of=esquadro`, `owner` |

## 6. Rollback

- **Aplicação**: `git revert` do PR de promoção (Argo CD reconcilia) ou rollback automático do Rollout.
- **Banco**: migrações *expand/contract* tornam a versão anterior compatível; PITR só em incidente de dados.
- **Cluster inteiro**: reconstrução ([vps-hostinger-k3s §7](../11-plataforma/vps-hostinger-k3s.md#7-recuperação-de-desastre-dr)).
