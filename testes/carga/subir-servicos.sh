#!/usr/bin/env bash
# Sobe projeto-svc, producao-svc e bff (dist/main.js já compilados) para o ensaio de carga (F6.1).
#
# No CI (LIMITAR_CPU=1, padrão): cada serviço roda num escopo systemd com a cota de CPU do pod de produção
# (deploy/apps/*/values.yaml: projeto-svc 500m, producao-svc 500m, bff 300m), e os três ficam numa fatia (slice)
# com teto de 2 núcleos (CPUQuota=200%), o tamanho da VPS. O Postgres fica no service container com --cpus 0.7,
# de modo que serviços + banco somam no máximo 2 núcleos, como na VPS. Exige sudo sem senha (ubuntu-latest tem).
# Local (LIMITAR_CPU=0): sobe os três sem limite, em segundo plano (Git Bash no Windows ou Linux sem systemd).
#
# Variáveis: CARGA_DIR (saída do emissor: tls.crt, sessao.chave), PGHOST/PGPORT, AUDIENCIA, PORTA_BFF/PROJETO/PRODUCAO,
#            CPU_TOTAL, CPU_PROJETO, CPU_PRODUCAO, CPU_BFF, LOG_LEVEL.
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CARGA_DIR="${CARGA_DIR:-$RAIZ/testes/carga/.saida}"
LIMITAR_CPU="${LIMITAR_CPU:-1}"
PGHOST="${PGHOST:-127.0.0.1}"
PGPORT="${PGPORT:-5432}"
AUDIENCIA="${AUDIENCIA:-100000000000000001}"
PORTA_BFF="${PORTA_BFF:-8080}"
PORTA_PROJETO="${PORTA_PROJETO:-8081}"
PORTA_PRODUCAO="${PORTA_PRODUCAO:-8082}"
CPU_TOTAL="${CPU_TOTAL:-200%}"
CPU_PROJETO="${CPU_PROJETO:-50%}"
CPU_PRODUCAO="${CPU_PRODUCAO:-50%}"
CPU_BFF="${CPU_BFF:-30%}"
LOG_LEVEL="${LOG_LEVEL:-info}"   # o mesmo da produção: o custo do log faz parte do ensaio
FATIA="esquadrocarga.slice"       # sem hífen: no systemd, "a-b.slice" seria filha de "a.slice"
NODE="$(command -v node)"

[[ -f "$CARGA_DIR/tls.crt" && -f "$CARGA_DIR/sessao.chave" ]] || { echo "::error::rode o emissor antes (faltam tls.crt e sessao.chave em $CARGA_DIR)"; exit 1; }
for s in projeto-svc producao-svc bff; do
  [[ -f "$RAIZ/services/$s/dist/main.js" ]] || { echo "::error::services/$s/dist/main.js não existe: rode o build"; exit 1; }
done

# Arquivos de ambiente (só valores de teste: banco descartável sem senha, emissor local, chave de sessão do ensaio).
comum() {
  printf 'NODE_ENV=production\nHOST=127.0.0.1\nLOG_LEVEL=%s\nSERVICE_VERSION=carga\nNODE_EXTRA_CA_CERTS=%s\n' "$LOG_LEVEL" "$CARGA_DIR/tls.crt"
  printf 'OIDC_ISSUER=https://localhost\nOIDC_AUDIENCE=%s\n' "$AUDIENCIA"
}
{ comum
  printf 'PORT=%s\n' "$PORTA_PROJETO"
  printf 'DATABASE_URL=postgres://esquadro_app@%s:%s/esquadro\n' "$PGHOST" "$PGPORT"
  printf 'MIGRATION_DATABASE_URL=postgres://esquadro_dono@%s:%s/esquadro\n' "$PGHOST" "$PGPORT"
  printf 'COBRANCA_HABILITADA=false\n'
} > "$CARGA_DIR/projeto-svc.env"
{ comum
  printf 'PORT=%s\nAPP_URL=https://carga.esquadro.invalid\nUPSTREAM_PROJETO=http://127.0.0.1:%s\n' "$PORTA_PRODUCAO" "$PORTA_PROJETO"
} > "$CARGA_DIR/producao-svc.env"
{ comum
  printf 'PORT=%s\nAPP_URL=http://127.0.0.1:%s\nZITADEL_ISSUER=https://localhost\nZITADEL_PROJECT_ID=%s\n' "$PORTA_BFF" "$PORTA_BFF" "$AUDIENCIA"
  printf 'SESSION_KEY=%s\n' "$(tr -d '\r\n' < "$CARGA_DIR/sessao.chave")"
  # Sem IdP real: o BFF não faz login no ensaio (as sessões nascem no emissor). Cliente fictício, sem segredo.
  printf 'OIDC_CLIENT_ID=carga\nOIDC_CLIENT_SECRET=nao-usado-no-ensaio\n'
  printf 'UPSTREAM_PROJETO=http://127.0.0.1:%s\nUPSTREAM_PRODUCAO=http://127.0.0.1:%s\n' "$PORTA_PROJETO" "$PORTA_PRODUCAO"
  # Cadastro e IA ficam fora do ensaio (a IA gasta crédito): porta fechada → 502 se alguém chamar por engano.
  printf 'UPSTREAM_CADASTRO=http://127.0.0.1:9\nUPSTREAM_IA=http://127.0.0.1:9\n'
} > "$CARGA_DIR/bff.env"
chmod 600 "$CARGA_DIR"/*.env 2>/dev/null || true

# Executa um serviço com o ambiente do arquivo, sem herdar variáveis do job.
LANCADOR='set -a; . "$1"; set +a; cd "$2"; exec "$3" dist/main.js'

if [[ "$LIMITAR_CPU" == "1" ]]; then
  USUARIO="$(id -un)"
  printf '[Unit]\nDescription=Esquadro 3D - ensaio de carga (teto de CPU da VPS)\n\n[Slice]\nCPUAccounting=yes\nCPUQuota=%s\n' "$CPU_TOTAL" \
    | sudo tee "/run/systemd/system/$FATIA" > /dev/null
  sudo systemctl daemon-reload
  sudo systemctl start "$FATIA"
fi

subir() {   # nome, cota de CPU
  local nome="$1" cota="$2"
  if [[ "$LIMITAR_CPU" == "1" ]]; then
    # --scope: o processo roda aqui mesmo (herda stdout), mas dentro do cgroup com a cota. runuser devolve o usuário do job.
    nohup sudo systemd-run --scope --quiet --unit="carga-$nome" --slice="$FATIA" -p CPUAccounting=yes -p CPUQuota="$cota" \
      -- runuser -u "$USUARIO" -- bash -c "$LANCADOR" _ "$CARGA_DIR/$nome.env" "$RAIZ/services/$nome" "$NODE" \
      > "$CARGA_DIR/$nome.log" 2>&1 &
  else
    nohup bash -c "$LANCADOR" _ "$CARGA_DIR/$nome.env" "$RAIZ/services/$nome" "$NODE" > "$CARGA_DIR/$nome.log" 2>&1 &
  fi
  echo $! > "$CARGA_DIR/$nome.pid"
}

esperar() {   # nome, url
  local nome="$1" url="$2"
  for _ in $(seq 1 90); do
    if curl -fsS -o /dev/null "$url"; then echo "$nome pronto ($url)"; return 0; fi
    sleep 1
  done
  echo "::error::$nome não ficou pronto em 90 s"; tail -n 50 "$CARGA_DIR/$nome.log" || true; return 1
}

subir projeto-svc "$CPU_PROJETO"   # aplica as migrações na partida
esperar projeto-svc "http://127.0.0.1:$PORTA_PROJETO/readyz"
subir producao-svc "$CPU_PRODUCAO"
subir bff "$CPU_BFF"
esperar producao-svc "http://127.0.0.1:$PORTA_PRODUCAO/readyz"
esperar bff "http://127.0.0.1:$PORTA_BFF/readyz"   # o readyz do BFF lê a descoberta do emissor por HTTPS

if [[ "$LIMITAR_CPU" == "1" ]]; then
  # Prova de que o limite está valendo: sem cota aplicada, o ensaio não vale (falha em vez de medir sem limite).
  conferir() {   # unidade, cota esperada (ex.: 50%) — lida do cgroup v2 (cpu.max = "<cota> <período>")
    local cg max cota periodo
    cg="$(systemctl show "$1" -p ControlGroup --value)"
    max="$(cat "/sys/fs/cgroup${cg}/cpu.max" 2>/dev/null || echo "? ?")"
    read -r cota periodo <<< "$max"
    echo "$1: cgroup ${cg:-?} · cpu.max = $max (esperado ${2})"
    if [[ ! "$cota" =~ ^[0-9]+$ || ! "$periodo" =~ ^[0-9]+$ ]] || (( cota * 100 / periodo != ${2%\%} )); then
      echo "::error::$1 sem a cota de CPU esperada (${2})"; exit 1
    fi
  }
  conferir "$FATIA" "$CPU_TOTAL"
  conferir carga-projeto-svc.scope "$CPU_PROJETO"
  conferir carga-producao-svc.scope "$CPU_PRODUCAO"
  conferir carga-bff.scope "$CPU_BFF"
fi
