#!/usr/bin/env bash
# Bootstrap do GitOps no k3s mínimo (ADR-0013). Única operação manual; depois tudo vem do Git.
# Pré-requisito: instalar.sh concluído. Rodar como root na VPS, a partir de uma cópia do repositório:
#   bash infra/k3s-compartilhado/bootstrap-gitops.sh     # pede o token sem mostrar na tela
# Token = Personal Access Token (classic) só com o escopo read:packages. Não é exibido nem gravado em disco.
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
K="k3s kubectl"
CHAVE=/root/.esquadro/argocd-deploy-key
REPO_SSH="git@github.com:bruno-bronks/marcenaria-3d.git"

if [[ -z "${GHCR_TOKEN:-}" ]]; then
  read -rsp "Token do GHCR (read:packages, não aparece na tela): " GHCR_TOKEN; echo
fi
[[ "$GHCR_TOKEN" == ghp_* ]] || { echo "token inválido (esperado ghp_...)"; exit 1; }

echo "== 1. Argo CD core v3.5.6"
$K create namespace argocd --dry-run=client -o yaml | $K apply -f -
$K apply -k "$RAIZ/deploy/bootstrap/argocd-core" --server-side --force-conflicts >/dev/null
$K -n argocd rollout status statefulset/argocd-application-controller --timeout=300s
$K -n argocd rollout status deployment/argocd-repo-server --timeout=300s
$K apply -f "$RAIZ/deploy/bootstrap/projeto-esquadro.yaml"   # core não cria o projeto "default"

echo "== 2. deploy key (somente leitura) para o repositório privado"
if [[ ! -f "$CHAVE" ]]; then ssh-keygen -q -t ed25519 -N "" -C "argocd@esquadro-1" -f "$CHAVE"; fi
echo "chave pública (cadastrar como deploy key SOMENTE LEITURA no GitHub, se ainda não estiver):"; cat "$CHAVE.pub"
$K -n argocd create secret generic repo-marcenaria-3d \
  --from-literal=type=git --from-literal=url="$REPO_SSH" --from-file=sshPrivateKey="$CHAVE" \
  --dry-run=client -o yaml | $K label --local -f - argocd.argoproj.io/secret-type=repository -o yaml | $K apply -f -

echo "== 3. namespace da aplicação (PSA restricted + quota) e pull secret do GHCR"
$K apply -f "$RAIZ/deploy/bootstrap/namespace-esquadro.yaml"
$K -n esquadro create secret docker-registry ghcr --docker-server=ghcr.io \
  --docker-username=bruno-bronks --docker-password="$GHCR_TOKEN" --dry-run=client -o yaml | $K apply -f -
unset GHCR_TOKEN

echo "== 4. App of Apps"
$K apply -n argocd -f "$RAIZ/deploy/bootstrap/root-app.yaml"

echo "== 5. aguardando projeto-svc Synced/Healthy"
for i in $(seq 1 60); do
  s=$($K -n argocd get application projeto-svc -o jsonpath='{.status.sync.status}/{.status.health.status}' 2>/dev/null || true)
  [[ "$s" == "Synced/Healthy" ]] && break; sleep 5
done
$K -n argocd get applications
curl -s -w ' [%{http_code}]\n' http://127.0.0.1:30081/v1/info
