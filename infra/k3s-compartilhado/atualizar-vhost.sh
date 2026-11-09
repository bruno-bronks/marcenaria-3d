#!/usr/bin/env bash
# Substitui o vhost do Esquadro com segurança: backup, nginx -t, reload; restaura sozinho se falhar.
# Uso (root, na VPS):  bash /root/esquadro-infra/atualizar-vhost.sh
set -euo pipefail
ALVO=/etc/nginx/sites-available/marcenaria.bronks.ia.br
NOVO="$(dirname "$0")/nginx-marcenaria.conf"
BKP="/root/.esquadro/vhost-marcenaria.$(date +%Y%m%d-%H%M%S).bak"

[[ -f "$ALVO" && -f "$NOVO" ]] || { echo "arquivo ausente"; exit 1; }
cp -p "$ALVO" "$BKP"
cp "$NOVO" "$ALVO"
if nginx -t 2>&1 | tail -2 && nginx -t >/dev/null 2>&1; then
  systemctl reload nginx
  echo "OK: vhost atualizado e nginx recarregado (backup em $BKP)"
else
  cp -p "$BKP" "$ALVO"
  echo "nginx -t FALHOU: vhost anterior restaurado, nada mudou"; exit 1
fi
