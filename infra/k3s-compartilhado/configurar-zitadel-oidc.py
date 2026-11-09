#!/usr/bin/env python3
"""Configura no Zitadel o projeto Esquadro, os papéis (SPEC-007 R5) e a aplicação OIDC do BFF (ADR-0009/0015).

Idempotente: pode rodar de novo sem duplicar nada. Nenhum segredo é impresso nem passado por argumento de processo.
Uso (root, na VPS):  python3 /root/esquadro-infra/configurar-zitadel-oidc.py

Pré-requisito: Secret identidade/zitadel-automacao (chave "pat") com o token do service user esquadro-automacao (ORG_OWNER).
Saída: Secret esquadro/bff-oidc com ZITADEL_ISSUER, ZITADEL_PROJECT_ID, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET.
"""
import base64
import json
import subprocess
import sys
import urllib.error
import urllib.request

ISSUER = "https://auth.bronks.ia.br"
API = "http://127.0.0.1:30082"            # NodePort só em localhost; Host fixo = domínio externo
APP_URL = "https://marcenaria.bronks.ia.br"
PROJETO = "Esquadro"
APLICACAO = "esquadro-bff"
ADMIN = "bruno"
PAPEIS = [  # SPEC-007 R5
    ("dono", "Dono", "Tudo, inclusive cobrança e usuários"),
    ("projetista", "Projetista", "Projetos, catálogo e orçamentos"),
    ("producao", "Produção", "Leitura de projetos, exportações de produção e etiquetas"),
    ("leitura", "Leitura", "Somente leitura"),
]


def kubectl(*args, entrada=None):
    r = subprocess.run(["k3s", "kubectl", *args], input=entrada, capture_output=True, text=True, timeout=30)
    return r.returncode, r.stdout, r.stderr


def ler_pat():
    rc, out, err = kubectl("-n", "identidade", "get", "secret", "zitadel-automacao", "-o", "jsonpath={.data.pat}")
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


# 1) Projeto
_, r = chamar("POST", "/management/v1/projects/_search",
              {"queries": [{"nameQuery": {"name": PROJETO, "method": "TEXT_QUERY_METHOD_EQUALS"}}]})
if r.get("result"):
    projeto_id = r["result"][0]["id"]
    print(f"projeto {PROJETO}: já existe")
else:
    _, r = chamar("POST", "/management/v1/projects", {
        "name": PROJETO,
        "projectRoleAssertion": True,   # papéis vão nos tokens
        "projectRoleCheck": True,       # sem papel no projeto, sem login
        "hasProjectCheck": True,        # só a organização dona do projeto (ou com grant) autentica
    })
    projeto_id = r["id"]
    print(f"projeto {PROJETO}: criado")

# 2) Papéis
for chave, nome, grupo in PAPEIS:
    st, _ = chamar("POST", f"/management/v1/projects/{projeto_id}/roles",
                   {"roleKey": chave, "displayName": nome, "group": grupo}, aceitar=(409,))
    print(f"papel {chave}: {'já existe' if st == 409 else 'criado'}")

# 3) Aplicação OIDC do BFF (cliente confidencial: code + PKCE + client secret; access token em JWT)
config_oidc = {
    "redirectUris": [f"{APP_URL}/auth/callback"],
    "postLogoutRedirectUris": [f"{APP_URL}/"],
    "responseTypes": ["OIDC_RESPONSE_TYPE_CODE"],
    "grantTypes": ["OIDC_GRANT_TYPE_AUTHORIZATION_CODE", "OIDC_GRANT_TYPE_REFRESH_TOKEN"],
    "appType": "OIDC_APP_TYPE_WEB",
    "authMethodType": "OIDC_AUTH_METHOD_TYPE_BASIC",
    "accessTokenType": "OIDC_TOKEN_TYPE_JWT",
    "accessTokenRoleAssertion": True,
    "idTokenRoleAssertion": True,
    "idTokenUserinfoAssertion": False,
    "devMode": False,
    "clockSkew": "0s",
}
_, r = chamar("POST", f"/management/v1/projects/{projeto_id}/apps/_search",
              {"queries": [{"nameQuery": {"name": APLICACAO, "method": "TEXT_QUERY_METHOD_EQUALS"}}]})
segredo_existe = kubectl("-n", "esquadro", "get", "secret", "bff-oidc")[0] == 0
client_secret = None
if r.get("result"):
    app = r["result"][0]
    app_id, client_id = app["id"], app["oidcConfig"]["clientId"]
    chamar("PUT", f"/management/v1/projects/{projeto_id}/apps/{app_id}/oidc_config", config_oidc, aceitar=(400,))
    print(f"aplicação {APLICACAO}: já existe (configuração reaplicada)")
    if not segredo_existe:
        _, s = chamar("POST", f"/management/v1/projects/{projeto_id}/apps/{app_id}/oidc_config/_generate_client_secret")
        client_secret = s["clientSecret"]
        print("client secret: regenerado (o Secret do Kubernetes não existia)")
else:
    _, a = chamar("POST", f"/management/v1/projects/{projeto_id}/apps/oidc", {"name": APLICACAO, **config_oidc})
    client_id, client_secret = a["clientId"], a["clientSecret"]
    print(f"aplicação {APLICACAO}: criada")

# 4) Papel "dono" para o administrador
_, r = chamar("POST", "/management/v1/users/_search", {"query": {"limit": 200}})
candidatos = [u for u in r.get("result", [])
              if u.get("userName") == ADMIN or u.get("preferredLoginName", "").split("@")[0] == ADMIN]
if not candidatos:
    sys.exit(f"ERRO: usuário {ADMIN} não encontrado na organização")
admin_id = candidatos[0]["id"]
st, _ = chamar("POST", f"/management/v1/users/{admin_id}/grants",
               {"projectId": projeto_id, "roleKeys": ["dono"]}, aceitar=(409,))
print(f"papel dono para {ADMIN}: {'já atribuído' if st == 409 else 'atribuído'}")

# 5) Secret do BFF (por stdin; nada em argumento de processo)
if client_secret:
    manifesto = {
        "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
        "metadata": {"name": "bff-oidc", "namespace": "esquadro",
                     "labels": {"app.kubernetes.io/part-of": "esquadro", "app.kubernetes.io/managed-by": "configurar-zitadel-oidc"}},
        "stringData": {
            "ZITADEL_ISSUER": ISSUER,
            "ZITADEL_PROJECT_ID": projeto_id,
            "OIDC_CLIENT_ID": client_id,
            "OIDC_CLIENT_SECRET": client_secret,
        },
    }
    rc, _, err = kubectl("apply", "-f", "-", entrada=json.dumps(manifesto))
    if rc != 0:
        sys.exit(f"ERRO ao gravar Secret esquadro/bff-oidc: {err.strip()}")
    print("Secret esquadro/bff-oidc: gravado")
else:
    print("Secret esquadro/bff-oidc: já existe (mantido)")

print(f"OK. issuer={ISSUER} projeto={projeto_id} (use como audience dos JWT nos serviços)")
