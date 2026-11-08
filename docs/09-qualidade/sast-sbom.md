# Segurança estática (SAST) e SBOM / cadeia de suprimentos

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 09 — SAST + SBOM |
| Entradas | [RNF-020…033](../01-requisitos/requisitos-nao-funcionais.md), [TDD](tdd-estrategia.md) |
| Saídas | Relatórios SARIF no GitHub Security, SBOMs assinados, [quality-gates.md](quality-gates.md) |
| Critério de saída | 0 achado crítico/alto aberto; SBOM CycloneDX gerado, assinado e anexado a cada imagem |

## 1. Modelo de ameaças (STRIDE resumido)

| Ameaça | Alvo | Controle | Verificação |
|---|---|---|---|
| **S**poofing | Sessão, tokens MCP | OIDC + PKCE, cookie `__Host-`, MFA para `dono`, `aud` por serviço | DAST autenticado, testes de token |
| **T**ampering | Orçamento emitido, arquivos de produção | Snapshot imutável + trigger, `sha256` dos arquivos, imagens assinadas | Testes de domínio, Kyverno |
| **R**epudiation | Aprovação do cliente | Evidência (IP, UA, data) + log de auditoria *append-only* | Teste de aceitação |
| **I**nformation disclosure | Dados de outro tenant, credenciais de fornecedor, PII | RLS, cofre de credenciais, PII cifrada e fora de logs | Teste de isolamento, Gitleaks, teste de logs |
| **D**enial of service | Corte otimizado, IA | Limites de plano, work queue, *timeouts*, rate limit no BFF/Traefik | k6, caos |
| **E**levation of privilege | Papéis, MCP | Política declarativa (Cerbos/OPA), escopos MCP mínimos | Testes de autorização por papel |

Revisado a cada ADR novo e trimestralmente (Threat Dragon, arquivo em `docs/09-qualidade/ameacas.json`).

## 2. SAST e análise de código

| Ferramenta | Alvo | Quando | Bloqueia |
|---|---|---|---|
| **Semgrep** (regras `p/typescript`, `p/nodejs`, `p/python`, `p/owasp-top-ten` + regras próprias) | TS, Python | todo PR | crítico/alto |
| **CodeQL** (`security-extended`) | TS, Python | PR + semanal | crítico/alto |
| **Bandit** | Python | PR | alto |
| **ESLint security** (`eslint-plugin-security`, `no-unsanitized`) | TS | PR (pré-commit também) | erro |
| **Gitleaks** | todo o repo + histórico | pré-commit + PR | qualquer segredo |
| **Trivy config** / **Checkov** | Dockerfile, Helm, Kustomize, Terraform/cloud-init | PR | crítico/alto |
| **kube-score / Kyverno CLI** | manifests | PR no `esquadro-deploy` | violação de política |
| **SonarQube Community** (self-hosted em staging) ou SonarCloud | qualidade + *hotspots* | PR | quality gate |

**Regras Semgrep próprias** (em `.semgrep/esquadro.yml`):
- Proibir `fetch`/`undici` para URL dinâmica fora do `catalogo-svc/adapters/out` (SSRF).
- Proibir consultas SQL sem passar pelo repositório com `SET LOCAL app.tenant_id`.
- Proibir log de campos `cliente.*`, `credencial`, `authorization`.
- Proibir `dangerouslySetInnerHTML`/`innerHTML` sem DOMPurify.
- Proibir chamada ao provedor de LLM fora do `ia-svc`.

## 3. SCA (dependências)

- **Renovate**: PRs agrupados semanais; *automerge* de *patch* com testes verdes; `minimumReleaseAge: 7 days` (defesa contra pacotes comprometidos recém-publicados).
- **Trivy fs** / **osv-scanner** no PR; **Grype** sobre o SBOM da imagem.
- `pnpm` com `onlyBuiltDependencies` (scripts de instalação só para pacotes aprovados), lockfile obrigatório e `--frozen-lockfile` no CI; `uv lock` com *hashes*.
- Licenças: `license-checker`/`pip-licenses` — proibidas AGPL/SSPL em dependências de runtime dos serviços.

## 4. SBOM e proveniência

```mermaid
flowchart LR
  B[Build da imagem<br/>buildx, reproduzível] --> S[Syft → SBOM CycloneDX 1.6]
  B --> P[Atestação SLSA<br/>slsa-github-generator]
  S --> C[Cosign attest<br/>keyless OIDC/Fulcio]
  P --> C
  B --> SG[Cosign sign]
  C --> R[(GHCR)]
  SG --> R
  R --> K[Kyverno verifyImages<br/>no cluster]
  S --> G[Grype scan]
  S --> DT[Dependency-Track<br/>monitoramento contínuo]
```

- **SBOM CycloneDX** por imagem (Syft) e por release do front (`@cyclonedx/cyclonedx-npm`); anexado como atestação Cosign e publicado no **Dependency-Track** (self-hosted em staging) para alertas de CVE novas após o deploy.
- **Assinatura keyless** (Sigstore Cosign + OIDC do GitHub Actions); o cluster só admite imagens assinadas pelo *workflow* do repositório `esquadro` (Kyverno `verifyImages` com `subject` e `issuer` fixos).
- **SLSA Build L3**: build em *runner* efêmero, atestação de proveniência gerada pelo gerador reutilizável.
- **VEX** (OpenVEX) para registrar CVEs não exploráveis, com justificativa e prazo de revisão.
- Imagens base **distroless** (Node: `gcr.io/distroless/nodejs22-debian12:nonroot`; Python: `cgr.dev/chainguard/python` ou distroless) fixadas por *digest*.
