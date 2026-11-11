#!/usr/bin/env bash
# Segredos do cadastro-svc (ADR-0020). Idempotente: não troca um Secret existente sem --trocar.
# Uso (root, na VPS):  bash /root/esquadro-infra/preparar-cadastro.sh [--trocar]
#   1. Chave do usuário de máquina "esquadro-cadastro" (IAM_ORG_MANAGER), o JSON baixado do console do Zitadel,
#      colado numa linha só (o conteúdo não aparece na tela nem fica em arquivo).
#   2. Secret key do widget Cloudflare Turnstile.
set -euo pipefail
K="k3s kubectl -n esquadro"
TROCAR=0; [ "${1:-}" = "--trocar" ] && TROCAR=1

existe() { $K get secret "$1" >/dev/null 2>&1; }

if existe cadastro-zitadel && [ "$TROCAR" = 0 ]; then
  echo "OK: Secret esquadro/cadastro-zitadel já existe (mantido; use --trocar para substituir)"
else
  read -rsp "Cole o JSON da chave do usuário de máquina esquadro-cadastro e tecle Enter: " CHAVE; echo
  # Confere a forma sem imprimir nada do conteúdo.
  printf '%s' "$CHAVE" | python3 -c '
import json, sys
d = json.load(sys.stdin)
falta = [k for k in ("type", "keyId", "key", "userId") if not d.get(k)]
if falta or "PRIVATE KEY" not in d["key"]: sys.exit("ERRO: não parece a chave JSON do Zitadel (faltam: %s)" % ", ".join(falta or ["key PEM"]))
' || { unset CHAVE; exit 1; }
  $K delete secret cadastro-zitadel --ignore-not-found >/dev/null
  printf '%s' "$CHAVE" | $K create secret generic cadastro-zitadel --from-file=ZITADEL_CHAVE=/dev/stdin >/dev/null
  unset CHAVE
  echo "OK: Secret esquadro/cadastro-zitadel gravado"
fi

if existe cadastro-turnstile && [ "$TROCAR" = 0 ]; then
  echo "OK: Secret esquadro/cadastro-turnstile já existe (mantido; use --trocar para substituir)"
else
  read -rsp "Cole a Secret key do Turnstile e tecle Enter: " SEGREDO; echo
  case "$SEGREDO" in 0x*) ;; *) unset SEGREDO; echo "ERRO: a Secret key do Turnstile começa com 0x"; exit 1;; esac
  $K delete secret cadastro-turnstile --ignore-not-found >/dev/null
  printf '%s' "$SEGREDO" | $K create secret generic cadastro-turnstile --from-file=TURNSTILE_SECRET=/dev/stdin >/dev/null
  unset SEGREDO
  echo "OK: Secret esquadro/cadastro-turnstile gravado"
fi

echo "Feito. Os valores não foram exibidos. O cadastro-svc lê os Secrets na próxima subida do pod."
