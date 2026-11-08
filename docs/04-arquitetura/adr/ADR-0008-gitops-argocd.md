# ADR-0008 — GitOps com Argo CD

- Status: Aceito
- Data: 2026-11-08
- Requisitos: RNF-031, RNF-012

## Opções consideradas
Argo CD, Flux CD, deploy por `kubectl`/`helm` direto do CI (*push-based*).

## Decisão
**Argo CD** (*pull-based*) no próprio k3s, padrão *App of Apps*, repositório `esquadro-deploy` como fonte da verdade. Promoção de imagem feita por **PR automático do CI** (rastreável e revisável), não por Image Updater. **Argo Rollouts** para *canary* do BFF e do `engenharia-svc`.

## Consequências
- (+) Reconstrução do ambiente a partir do Git — essencial para o DR de VPS única; detecção de *drift*.
- (−) Argo CD consome ~500 MB–1 GB; aceito.

## Confirmação
Nenhum humano tem escrita no cluster de produção além do acesso *break-glass* auditado; alerta de `OutOfSync` por mais de 10 min.
