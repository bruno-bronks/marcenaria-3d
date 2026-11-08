# Esquadro 3D

SaaS de projeto 3D paramétrico, plano de corte, orçamento e arquivos de produção para marcenarias.

- **Especificações (comece por aqui):** [docs/README.md](docs/README.md). O fluxo é obrigatório: Requisitos → SDD → Notação Z → … → Melhoria contínua.
- **Protótipo original:** [esquadro.html](esquadro.html), arquivo único com Three.js. Continua utilizável até a paridade (Fase F2).
- **Roadmap:** [docs/14-roadmap/roadmap-fases.md](docs/14-roadmap/roadmap-fases.md). Relatório da fase concluída: [F0](docs/14-roadmap/F0-relatorio.md).

## Estrutura

```
packages/core/        @esquadro/core — cálculo puro (peças, ferragens, corte, orçamento)
services/projeto-svc/ serviço esqueleto (Fastify) que atravessa o pipeline
tools/caracterizacao/ extrai golden files do protótipo
deploy/               GitOps: chart Helm comum, Argo CD, políticas Kyverno (futuro repo esquadro-deploy)
infra/                cloud-init e runbook da VPS Hostinger (k3s)
.github/workflows/    CI (gates G2), release (imagem assinada + SBOM), nightly
docs/                 especificações de arquitetura e engenharia
```

## Desenvolvimento

Requisitos: Node 22 (`.nvmrc`) e pnpm 9 (`corepack enable`).

```bash
pnpm install
pnpm test                     # todos os pacotes
pnpm typecheck
pnpm test:mutation            # Stryker no core (≥ 70 %)
pnpm caracterizar             # regenera golden files a partir de esquadro.html
pnpm --filter projeto-svc dev # serviço em http://localhost:8080/healthz
docker build -f services/projeto-svc/Dockerfile -t esquadro-projeto-svc .
```
