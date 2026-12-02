#!/usr/bin/env python3
"""Cria no Zitadel o aplicativo OIDC "esquadro-mcp", o cliente pré-registrado do servidor MCP (SPEC-006 R13, ADR-0026 §2).

Idempotente: pode rodar de novo sem duplicar nada (a configuração é reaplicada). Nenhum segredo é impresso nem passado por
argumento de processo: o PAT é lido do Secret e só vai no cabeçalho das chamadas à API local do Zitadel.
Uso (root, na VPS):  python3 /root/esquadro-infra/configurar-zitadel-mcp.py

Pré-requisitos:
- Secret identidade/zitadel-automacao (chave "pat"), o mesmo do configurar-zitadel-oidc.py;
- projeto "Esquadro" já criado pelo configurar-zitadel-oidc.py (com os papéis e a asserção de papéis).

O aplicativo é PÚBLICO (sem client secret): tipo user agent, authMethod NONE (o Zitadel exige PKCE S256), grants
authorization_code + refresh_token, token de acesso JWT com os papéis ("assert roles") e os redirect URIs do Claude.
Saída: Secret esquadro/ia-mcp com IA_MCP_CLIENT_ID (o client id NÃO é segredo; fica num Secret só porque o chart lê
variáveis opcionais de Secrets). No fim, o client id é impresso: é o que se cola no conector do Claude.
"""
import base64
import json
import subprocess
import sys
import urllib.error
import urllib.request

API = "http://127.0.0.1:30082"            # NodePort só em localhost; Host fixo = domínio externo
PROJETO = "Esquadro"
APLICACAO = "esquadro-mcp"
# Clientes MCP aceitos (ADR-0026 §2). Outro cliente = outro redirect aqui (e rodar o script de novo).
REDIRECTS = [
    "https://claude.ai/api/mcp/auth_callback",
    "https://claude.com/api/mcp/auth_callback",
]


def kubectl(*args, entrada=None):
    r = subprocess.run(["k3s", "kubectl", *args], input=entrada, capture_output=True, text=True, timeout=30)
    return r.returncode, r.stdout, r.stderr


def ler_pat():
    rc, out, _ = kubectl("-n", "identidade", "get", "secret", "zitadel-automacao", "-o", "jsonpath={.data.pat}")
    if rc != 0 or not out:
        sys.exit("ABORTADO: Secret identidade/zitadel-automacao ausente (crie com read -rsp, ver README)")
    return base64.b64decode(out).decode().strip()


PAT = ler_pat()


def chamar(metodo, caminho, corpo=None, aceitar=()):
    req = urllib.request.Request(
        API + caminho,
        method=metodo,
        data=json.dumps(corpo if corpo is not None else {}).encode() if metodo != "GET" else None,
        headers={
            "Authorization": "Bearer " + PAT,
            "Content-Type": "application/json",
            "Host": "auth.bronks.ia.br",
            "X-Forwarded-Proto": "https",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        if e.code in aceitar:
            return e.code, {}
        msg = json.loads(e.read() or b"{}").get("message", "")
        sys.exit(f"ERRO {e.code} em {metodo} {caminho}: {msg}")


# 1) Projeto (criado pelo configurar-zitadel-oidc.py; aqui só é procurado)
_, r = chamar("POST", "/management/v1/projects/_search",
              {"queries": [{"nameQuery": {"name": PROJETO, "method": "TEXT_QUERY_METHOD_EQUALS"}}]})
if not r.get("result"):
    sys.exit(f"ABORTADO: projeto {PROJETO} não existe; rode antes o configurar-zitadel-oidc.py")
projeto_id = r["result"][0]["id"]
print(f"projeto {PROJETO}: encontrado")

# 2) Aplicativo OIDC público do MCP (code + PKCE, sem secret; access token JWT com papéis)
config_oidc = {
    "redirectUris": REDIRECTS,
    "postLogoutRedirectUris": [],
    "responseTypes": ["OIDC_RESPONSE_TYPE_CODE"],
    "grantTypes": ["OIDC_GRANT_TYPE_AUTHORIZATION_CODE", "OIDC_GRANT_TYPE_REFRESH_TOKEN"],
    "appType": "OIDC_APP_TYPE_USER_AGENT",
    "authMethodType": "OIDC_AUTH_METHOD_TYPE_NONE",   # público: o Zitadel exige PKCE (S256) neste método
    "accessTokenType": "OIDC_TOKEN_TYPE_JWT",         # o ia-svc valida o JWT pelo JWKS (sem introspecção)
    "accessTokenRoleAssertion": True,                 # papéis no token de acesso (SPEC-006 R13.3)
    "idTokenRoleAssertion": False,
    "idTokenUserinfoAssertion": False,
    "devMode": False,                                 # só redirects https
    "clockSkew": "0s",
}
_, r = chamar("POST", f"/management/v1/projects/{projeto_id}/apps/_search",
              {"queries": [{"nameQuery": {"name": APLICACAO, "method": "TEXT_QUERY_METHOD_EQUALS"}}]})
if r.get("result"):
    app = r["result"][0]
    app_id, client_id = app["id"], app["oidcConfig"]["clientId"]
    # 400 = "nada mudou" (o Zitadel recusa um PUT idêntico)
    chamar("PUT", f"/management/v1/projects/{projeto_id}/apps/{app_id}/oidc_config", config_oidc, aceitar=(400,))
    print(f"aplicação {APLICACAO}: já existe (configuração reaplicada)")
else:
    _, a = chamar("POST", f"/management/v1/projects/{projeto_id}/apps/oidc", {"name": APLICACAO, **config_oidc})
    client_id = a["clientId"]
    print(f"aplicação {APLICACAO}: criada")

# 3) Secret do ia-svc (por stdin; idempotente)
manifesto = {
    "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
    "metadata": {"name": "ia-mcp", "namespace": "esquadro",
                 "labels": {"app.kubernetes.io/part-of": "esquadro", "app.kubernetes.io/managed-by": "configurar-zitadel-mcp"}},
    "stringData": {"IA_MCP_CLIENT_ID": client_id},
}
rc, _, err = kubectl("apply", "-f", "-", entrada=json.dumps(manifesto))
if rc != 0:
    sys.exit(f"ERRO ao gravar Secret esquadro/ia-mcp: {err.strip()}")
print("Secret esquadro/ia-mcp: gravado")

# 4) A variável vem de Secret na partida do pod: se o ia-svc já roda, reinicia para ler o client id.
if kubectl("-n", "esquadro", "get", "deployment", "ia-svc")[0] == 0:
    rc, _, err = kubectl("-n", "esquadro", "rollout", "restart", "deployment/ia-svc")
    print("ia-svc: reiniciado para ler o client id" if rc == 0 else f"AVISO: não reiniciou o ia-svc: {err.strip()}")
else:
    print("ia-svc: ainda não está no cluster (o pod lê o Secret quando subir)")

print(f"OK. client id do conector MCP (não é segredo): {client_id}")
