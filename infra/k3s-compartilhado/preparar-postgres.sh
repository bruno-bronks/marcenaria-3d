#!/usr/bin/env bash
# Prepara o Postgres nativo da VPS para o projeto-svc (ADR-0014). Idempotente.
# Uso (root, na VPS):  bash /root/esquadro-infra/preparar-postgres.sh
# Efeito único sobre os demais projetos: UM reinício do PostgreSQL (segundos).
set -euo pipefail
EST=/root/.esquadro; ENV="$EST/postgres.env"; mkdir -p "$EST"; chmod 700 "$EST"
PSQL="sudo -u postgres psql -v ON_ERROR_STOP=1 -Atq"
HBA=$($PSQL -c "show hba_file")
CONF_AUTO=$($PSQL -c "show data_directory")/postgresql.auto.conf
LINHA_HBA="host esquadro esquadro_app,esquadro_dono 10.42.0.0/16 scram-sha-256"
K="k3s kubectl"

log() { printf '\n== %s\n' "$*"; }

log "pré-verificações"
systemctl is-active --quiet postgresql || { echo "ABORTADO: postgresql inativo"; exit 1; }
ufw status | grep -q "Status: active" || { echo "ABORTADO: UFW inativo — a 5432 ficaria exposta"; exit 1; }
ufw status | grep -qE "^5432(/tcp)?\s" && { echo "ABORTADO: o UFW libera 5432 para fora"; exit 1; }
docker ps --format '{{.Ports}}' | grep -qE '0\.0\.0\.0:5432->' && { echo "ABORTADO: um contêiner publica 5432 no host"; exit 1; }
echo "conexões ativas agora: $($PSQL -c "select count(*) from pg_stat_activity where backend_type='client backend'")"

log "senhas (geradas aqui; nunca saem do servidor)"
if [[ ! -f "$ENV" ]]; then
  umask 077
  printf 'PG_DONO_SENHA=%s\nPG_APP_SENHA=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > "$ENV"
fi
# shellcheck disable=SC1090
source "$ENV"

log "papéis e banco"
$PSQL <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'esquadro_dono') THEN CREATE ROLE esquadro_dono LOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'esquadro_app')  THEN CREATE ROLE esquadro_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF;
END \$\$;
ALTER ROLE esquadro_dono PASSWORD '${PG_DONO_SENHA}';
ALTER ROLE esquadro_app  PASSWORD '${PG_APP_SENHA}' NOBYPASSRLS;
SQL
$PSQL -c "select 1 from pg_database where datname='esquadro'" | grep -q 1 || sudo -u postgres createdb -O esquadro_dono esquadro
$PSQL -d esquadro <<'SQL'
REVOKE CONNECT ON DATABASE esquadro FROM PUBLIC;
GRANT CONNECT ON DATABASE esquadro TO esquadro_app, esquadro_dono;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO esquadro_app;
ALTER DEFAULT PRIVILEGES FOR ROLE esquadro_dono IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO esquadro_app;
ALTER DEFAULT PRIVILEGES FOR ROLE esquadro_dono IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO esquadro_app;
SQL
$PSQL -d esquadro -c "ALTER SCHEMA public OWNER TO esquadro_dono"

log "rede (listen_addresses + uma linha no pg_hba)"
cp -p "$HBA" "$EST/pg_hba.conf.antes"; cp -p "$CONF_AUTO" "$EST/postgresql.auto.conf.antes" 2>/dev/null || true
grep -qxF "$LINHA_HBA" "$HBA" || echo "$LINHA_HBA   # Esquadro 3D (ADR-0014)" >> "$HBA"
ATUAL=$($PSQL -c "show listen_addresses")
if [[ "$ATUAL" != "*" ]]; then
  $PSQL -c "ALTER SYSTEM SET listen_addresses = '*'"
  log "reiniciando o PostgreSQL (único impacto nos demais projetos)"
  systemctl restart postgresql
  for _ in $(seq 1 20); do sudo -u postgres pg_isready -q && break; sleep 1; done
  if ! sudo -u postgres pg_isready -q; then
    echo "Postgres não voltou: restaurando configuração anterior"
    cp -p "$EST/pg_hba.conf.antes" "$HBA"; cp -p "$EST/postgresql.auto.conf.antes" "$CONF_AUTO" 2>/dev/null || true
    systemctl restart postgresql; exit 1
  fi
else
  $PSQL -c "select pg_reload_conf()" >/dev/null
fi
ss -tlnH | grep -E ':5432 ' | awk '{print "  escutando em", $4}'

log "teste a partir de um pod (rede do k3s → 10.42.0.1:5432)"
$K run pg-teste --rm -i --restart=Never -n default --image=postgres:16.15-alpine --env="PGPASSWORD=${PG_APP_SENHA}" \
  --command -- psql -h 10.42.0.1 -U esquadro_app -d esquadro -Atc "select 'conexão OK como ' || current_user" 2>&1 | grep -E "conexão OK|error|FATAL"

log "Secret do cluster (o pod do projeto-svc lê daqui)"
APP_URL="postgres://esquadro_app:${PG_APP_SENHA}@10.42.0.1:5432/esquadro"
DONO_URL="postgres://esquadro_dono:${PG_DONO_SENHA}@10.42.0.1:5432/esquadro"
$K -n esquadro create secret generic postgres-projeto --from-literal=DATABASE_URL="$APP_URL" --from-literal=MIGRATION_DATABASE_URL="$DONO_URL" \
  --dry-run=client -o yaml | $K apply -f - >/dev/null && echo "  esquadro/postgres-projeto aplicado"

log "backup diário (pg_dump, 7 dias: um arquivo por dia da semana)"
install -d -m 700 /root/.esquadro/backups
cat > /etc/cron.d/esquadro-pgdump <<'CRON'
# Esquadro 3D — dump diário do banco esquadro (ADR-0014). Retenção: 7 dias (um arquivo por dia da semana).
30 3 * * * postgres pg_dump -Fc esquadro > /var/lib/postgresql/esquadro-$(date +\%u).dump 2>> /var/log/esquadro-pgdump.log
CRON
chmod 644 /etc/cron.d/esquadro-pgdump
echo "  /etc/cron.d/esquadro-pgdump (dump em /var/lib/postgresql/esquadro-<dia>.dump)"

log "OK"
