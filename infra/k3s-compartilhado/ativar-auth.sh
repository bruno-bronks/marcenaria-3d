#!/usr/bin/env bash
# Ativa o vhost auth.bronks.ia.br (Zitadel) e emite o certificado. Backup + nginx -t + rollback.
# Uso (root, na VPS):  bash /root/esquadro-infra/ativar-auth.sh
set -euo pipefail
DOM=auth.bronks.ia.br
ALVO=/etc/nginx/sites-available/$DOM
NOVO="$(dirname "$0")/nginx-auth.conf"
[[ -f "$NOVO" ]] || { echo "nginx-auth.conf ausente"; exit 1; }
[[ "$(dig +short A $DOM @1.1.1.1)" == "2.25.140.67" ]] || { echo "ABORTADO: o DNS de $DOM ainda não aponta para esta VPS"; exit 1; }

if [[ -e "$ALVO" ]]; then cp -p "$ALVO" "/root/.esquadro/vhost-auth.$(date +%Y%m%d-%H%M%S).bak"; fi
cp "$NOVO" "$ALVO"
ln -sf "$ALVO" "/etc/nginx/sites-enabled/$DOM"
if nginx -t >/dev/null 2>&1; then
  systemctl reload nginx; echo "OK: vhost $DOM ativo (HTTP)"
else
  rm -f "/etc/nginx/sites-enabled/$DOM"; nginx -t; echo "nginx -t FALHOU: vhost desativado, nada mudou"; exit 1
fi

if [[ ! -d "/etc/letsencrypt/live/$DOM" ]]; then
  certbot --nginx -d "$DOM" --non-interactive --agree-tos --redirect
fi
nginx -t >/dev/null 2>&1 && systemctl reload nginx
echo "OK: https://$DOM com certificado ($(openssl x509 -enddate -noout -in /etc/letsencrypt/live/$DOM/fullchain.pem | cut -d= -f2))"
