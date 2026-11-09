#!/usr/bin/env bash
# Cria a chave de cifragem da sessão do BFF (ADR-0016). Idempotente: não troca uma chave existente.
# Uso (root, na VPS):  bash /root/esquadro-infra/preparar-bff.sh
# Rotação: mover a chave atual para SESSION_KEY_ANTERIOR e gerar outra (sessões abertas continuam válidas).
set -euo pipefail
K="k3s kubectl -n esquadro"
if $K get secret bff-sessao >/dev/null 2>&1; then
  echo "OK: Secret esquadro/bff-sessao já existe (mantido)"
else
  CHAVE=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')
  printf '%s' "$CHAVE" | $K create secret generic bff-sessao --from-file=SESSION_KEY=/dev/stdin >/dev/null
  unset CHAVE
  echo "OK: Secret esquadro/bff-sessao criado"
fi
$K get secret bff-oidc >/dev/null 2>&1 && echo "OK: Secret esquadro/bff-oidc presente" || echo "FALTA: rode configurar-zitadel-oidc.py"
