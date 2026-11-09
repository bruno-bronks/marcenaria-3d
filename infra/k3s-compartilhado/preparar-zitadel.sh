#!/usr/bin/env bash
# Prepara banco, namespace e segredos do Zitadel (ADR-0015). Idempotente. NÃO reinicia o Postgres
# (o listen_addresses já foi aberto pelo preparar-postgres.sh; aqui basta recarregar o pg_hba).
# Uso (root, na VPS):  bash /root/esquadro-infra/preparar-zitadel.sh
set -euo pipefail
EST=/root/.esquadro; ENV="$EST/zitadel.env"; mkdir -p "$EST"; chmod 700 "$EST"
PSQL="sudo -u postgres psql -v ON_ERROR_STOP=1 -Atq"
HBA=$($PSQL -c "show hba_file")
LINHA_HBA="host zitadel zitadel 10.42.0.0/16 scram-sha-256"
K="k3s kubectl"
NS=identidade

log() { printf '\n== %s\n' "$*"; }

log "pré-verificações"
[[ "$($PSQL -c "show listen_addresses")" == "*" ]] || { echo "ABORTADO: rode antes o preparar-postgres.sh"; exit 1; }
ufw status | grep -qE "^5432(/tcp)?\s" && { echo "ABORTADO: o UFW libera 5432 para fora"; exit 1; }

log "segredos (gerados aqui; nunca saem do servidor)"
if [[ ! -f "$ENV" ]]; then
  umask 077
  {
    printf 'ZITADEL_DB_SENHA=%s\n' "$(openssl rand -hex 24)"
    printf 'ZITADEL_MASTERKEY=%s\n' "$(tr -dc A-Za-z0-9 </dev/urandom | head -c 32)"
    # senha inicial do administrador: forte, com maiúscula/minúscula/número/símbolo; troca obrigatória no 1º acesso
    printf 'ZITADEL_ADMIN_SENHA_INICIAL=%s\n' "Esq-$(openssl rand -base64 18 | tr -d '/+=' | head -c 20)-9a"
  } > "$ENV"
fi
# shellcheck disable=SC1090
source "$ENV"

log "papel e banco zitadel (sem superusuário)"
$PSQL <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'zitadel') THEN CREATE ROLE zitadel LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB; END IF;
END \$\$;
ALTER ROLE zitadel PASSWORD '${ZITADEL_DB_SENHA}';
SQL
$PSQL -c "select 1 from pg_database where datname='zitadel'" | grep -q 1 || sudo -u postgres createdb -O zitadel zitadel
$PSQL -d zitadel -c "REVOKE CONNECT ON DATABASE zitadel FROM PUBLIC; GRANT CONNECT ON DATABASE zitadel TO zitadel; ALTER SCHEMA public OWNER TO zitadel;"

log "pg_hba: uma linha para a rede de pods (reload, sem reinício)"
grep -qxF "$LINHA_HBA   # Zitadel (ADR-0015)" "$HBA" || echo "$LINHA_HBA   # Zitadel (ADR-0015)" >> "$HBA"
$PSQL -c "select pg_reload_conf()" >/dev/null

log "namespace $NS com Pod Security restricted"
$K apply -f - <<YAML
apiVersion: v1
kind: Namespace
metadata:
  name: $NS
  labels:
    pod-security.kubernetes.io/enforce: restricted
    pod-security.kubernetes.io/enforce-version: latest
    pod-security.kubernetes.io/warn: restricted
YAML

log "Secrets do Zitadel"
$K -n $NS create secret generic zitadel-masterkey --from-literal=masterkey="$ZITADEL_MASTERKEY" --dry-run=client -o yaml | $K apply -f - >/dev/null
$K -n $NS create secret generic zitadel-env \
  --from-literal=ZITADEL_DATABASE_POSTGRES_DSN="postgres://zitadel:${ZITADEL_DB_SENHA}@10.42.0.1:5432/zitadel?sslmode=disable" \
  --from-literal=ZITADEL_FIRSTINSTANCE_ORG_HUMAN_PASSWORD="$ZITADEL_ADMIN_SENHA_INICIAL" \
  --dry-run=client -o yaml | $K apply -f - >/dev/null
echo "  identidade/zitadel-masterkey e identidade/zitadel-env aplicados"

log "teste de conexão do pod com o banco zitadel"
$K run pg-teste-z --rm -i --restart=Never -n default --image=postgres:16.15-alpine --env="PGPASSWORD=${ZITADEL_DB_SENHA}" \
  --command -- psql -h 10.42.0.1 -U zitadel -d zitadel -Atc "select 'conexão OK como ' || current_user" 2>&1 | grep -E "conexão OK|error|FATAL"

log "backup diário também do banco zitadel"
grep -q "zitadel" /etc/cron.d/esquadro-pgdump 2>/dev/null || \
  echo '45 3 * * * postgres pg_dump -Fc zitadel > /var/lib/postgresql/zitadel-$(date +\%u).dump 2>> /var/log/esquadro-pgdump.log' >> /etc/cron.d/esquadro-pgdump

log "OK — guarde a senha inicial do administrador (troca obrigatória no primeiro acesso):"
echo "  usuário: bruno   senha inicial: $ZITADEL_ADMIN_SENHA_INICIAL"
echo "  (também em $ENV, só root)"
