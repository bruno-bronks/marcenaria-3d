#!/usr/bin/env bash
# Instala o k3s mínimo na VPS compartilhada SEM afetar os projetos existentes (ADR-0013).
# Idempotente. Uso (como root, a partir de uma cópia desta pasta no servidor):
#   bash instalar.sh            # verifica, fotografa o estado, instala, compara
#   bash instalar.sh --desfazer # remove o k3s e as regras UFW acrescentadas
set -euo pipefail
cd "$(dirname "$0")"
K3S_VERSAO="v1.36.5+k3s1"
ESTADO=/root/.esquadro; mkdir -p "$ESTADO"; chmod 700 "$ESTADO"

log() { printf '\n== %s\n' "$*"; }

foto() { # estado dos outros projetos: contêineres, portas públicas, vhosts
  {
    echo "# containers"; docker ps --format '{{.Names}} {{.Status}}' | sed -E 's/Up [^()]*/Up/' | sort
    echo "# portas 0.0.0.0"; ss -tlnH | awk '{print $4}' | grep -E '^(0\.0\.0\.0|\*|\[::\]):' | sort -u
    echo "# vhosts"; for h in $(grep -h server_name /etc/nginx/sites-enabled/* 2>/dev/null | awk '{for(i=2;i<=NF;i++) print $i}' | tr -d ';' | grep '\.' | sort -u); do
      printf '%s %s\n' "$h" "$(curl -sk -o /dev/null -w '%{http_code}' --max-time 8 --resolve "$h:443:127.0.0.1" "https://$h/" || echo erro)"
    done
  } > "$1"
}

if [[ "${1:-}" == "--desfazer" ]]; then
  log "removendo k3s"; [[ -x /usr/local/bin/k3s-uninstall.sh ]] && /usr/local/bin/k3s-uninstall.sh || true
  rm -rf /etc/systemd/system/k3s.service.d; systemctl daemon-reload
  log "removendo regras UFW do k3s"; for r in 10.42.0.0/16 10.43.0.0/16; do ufw delete allow from "$r" >/dev/null 2>&1 || true; done
  exit 0
fi

log "pré-verificações"
[[ $(id -u) -eq 0 ]] || { echo "rode como root"; exit 1; }
disp=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
echo "memória disponível: ${disp} MB"; (( disp >= 1800 )) || { echo "ABORTADO: menos de 1,8 GB disponível"; exit 1; }
usado=$(df --output=pcent / | tail -1 | tr -dc 0-9); echo "disco: ${usado}%"; (( usado <= 88 )) || { echo "ABORTADO: disco acima de 88 %"; exit 1; }
for p in 6443 10250 10256; do ss -tlnH | grep -q ":$p " && [[ ! -x /usr/local/bin/k3s ]] && { echo "ABORTADO: porta $p em uso"; exit 1; }; done
docker network inspect $(docker network ls -q) --format '{{range .IPAM.Config}}{{.Subnet}} {{end}}' | grep -qE '10\.4[23]\.' && { echo "ABORTADO: rede Docker colide com 10.42/10.43"; exit 1; }
ufw status | grep -q "Status: active" || { echo "ABORTADO: UFW inativo — a API do Kubernetes ficaria exposta"; exit 1; }

log "fotografando estado ANTES"; foto "$ESTADO/antes.txt"; wc -l < "$ESTADO/antes.txt"

log "configuração"
install -d -m 700 /etc/rancher/k3s
install -m 600 config.yaml /etc/rancher/k3s/config.yaml
install -m 600 audit-policy.yaml /etc/rancher/k3s/audit-policy.yaml
install -d /etc/systemd/system/k3s.service.d
install -m 644 k3s-limites.conf /etc/systemd/system/k3s.service.d/limites.conf

log "UFW: liberar só as redes internas do k3s (pods → API/DNS do nó)"
ufw allow from 10.42.0.0/16 comment 'k3s pods (ADR-0013)' >/dev/null
ufw allow from 10.43.0.0/16 comment 'k3s services (ADR-0013)' >/dev/null

if [[ "$(/usr/local/bin/k3s --version 2>/dev/null | head -1 | awk '{print $3}')" != "$K3S_VERSAO" ]]; then
  log "instalando k3s $K3S_VERSAO"
  curl -sfL https://get.k3s.io -o "$ESTADO/k3s-install.sh"
  INSTALL_K3S_VERSION="$K3S_VERSAO" INSTALL_K3S_SKIP_ENABLE=false sh "$ESTADO/k3s-install.sh" server
else
  log "k3s $K3S_VERSAO já instalado"; systemctl daemon-reload; systemctl restart k3s
fi

log "aguardando o nó"
for i in $(seq 1 60); do k3s kubectl get node esquadro-1 2>/dev/null | grep -q " Ready" && break; sleep 3; done
k3s kubectl get node -o wide

log "fotografando estado DEPOIS"; sleep 5; foto "$ESTADO/depois.txt"
if diff -u "$ESTADO/antes.txt" "$ESTADO/depois.txt"; then
  echo "OK: nenhum contêiner, porta pública ou vhost dos outros projetos mudou"
else
  echo "ATENÇÃO: o estado dos outros projetos mudou (diff acima). Avaliar e, se necessário: bash instalar.sh --desfazer"; exit 2
fi
