#!/usr/bin/env bash
# F8.2 (rb-exclusao-teste, secao 2): cria o Secret esquadro/cadastro-interno na VPS sem mostrar o valor e reinicia os
# dois servicos, um por vez (a VPS tem 2 nucleos). Pode rodar de novo: mantem o Secret existente.
# So ASCII de proposito: o PowerShell 5.1 estraga acentos ao mandar o script pelo ssh. No Windows:
#   (Get-Content -Raw infra\k3s-compartilhado\criar-segredo-interno.sh) -replace "`r","" | ssh 2.25.140.67 bash -s
principal() {
  set -euo pipefail
  [ "$(id -u)" = 0 ] || { echo "ERRO: precisa ser root na VPS"; exit 1; }
  local k="k3s kubectl -n esquadro" s tam
  $k get namespace esquadro >/dev/null || { echo "ERRO: k3s nao respondeu"; exit 1; }
  if [ -n "$($k get secret cadastro-interno --ignore-not-found -o name)" ]; then
    echo "OK: Secret ja existe (mantido)"
  else
    openssl rand -hex 32 | tr -d '\n' | $k create secret generic cadastro-interno --from-file=SEGREDO=/dev/stdin >/dev/null
    echo "OK: Secret criado"
  fi
  tam=$($k get secret cadastro-interno -o jsonpath='{.data.SEGREDO}' | base64 -d | wc -c)
  [ "$tam" = 64 ] || { echo "ERRO: tamanho do segredo = $tam (esperado 64); nada foi reiniciado"; exit 1; }
  echo "OK: tamanho 64"
  for s in cadastro-svc projeto-svc; do
    $k rollout restart "deploy/$s" >/dev/null
    $k rollout status "deploy/$s" --timeout=300s
  done
  echo "--- configuracao da exclusao (esperado: habilitada false) ---"
  $k logs deploy/projeto-svc | grep exclusao_teste.configuracao || { echo "ERRO: linha nao encontrada (versao antiga no ar?)"; exit 1; }
  echo "TUDO CERTO"
}
principal </dev/null
