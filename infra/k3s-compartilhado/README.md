# Runbook — k3s mínimo na VPS compartilhada (ADR-0013)

Servidor: `2.25.140.67` (produção compartilhada com outros projetos). **Nada que já existe é alterado**: sem trocar a porta SSH, sem reescrever o UFW e sem mexer nos vhosts atuais. A versão para VPS dedicada está em [../README.md](../README.md).

## Passo 1 — instalar o k3s (≈ 3 min)

```bash
ssh 2.25.140.67
cd /root/esquadro-infra && bash instalar.sh
```

O script:
- aborta se a memória disponível for < 1,8 GB, o disco > 88 %, alguma porta (6443/10250/10256) estiver ocupada, alguma rede Docker colidir com 10.42/10.43 ou o UFW estiver inativo;
- **fotografa o estado dos outros projetos** (contêineres, portas públicas, código HTTP de cada vhost) antes e depois, e mostra a diferença;
- só **acrescenta** duas regras UFW para as redes internas do k3s.

Desfazer tudo: `bash instalar.sh --desfazer`.

## Passo 2 — token do GHCR

No GitHub: *Settings → Developer settings → Personal access tokens (classic)* → novo token **só com `read:packages`**, validade de 90 dias. Ele permite ao cluster puxar a imagem privada `ghcr.io/bruno-bronks/esquadro-projeto-svc`.

## Passo 3 — bootstrap do GitOps

```bash
# o repositório é copiado para /root/marcenaria-3d via SSH (git archive), sem credencial no servidor
bash /root/marcenaria-3d/infra/k3s-compartilhado/bootstrap-gitops.sh   # pede o token sem exibir
```

O script instala o Argo CD *core* v3.5.6 com limites, gera a **deploy key** e imprime a chave pública, que deve ser cadastrada como *deploy key* **somente leitura** do repositório. Em seguida cria o namespace `esquadro` (Pod Security `restricted` + quota) e o *pull secret*, e aplica o App of Apps. Ao final, o `projeto-svc` responde em `http://127.0.0.1:30081` (apenas em localhost).

### Renovar o token do GHCR (a cada 90 dias), sem exibir na tela

```bash
read -rsp "Token: " T; echo
k3s kubectl -n esquadro create secret docker-registry ghcr --docker-server=ghcr.io   --docker-username=bruno-bronks --docker-password="$T" --dry-run=client -o yaml | k3s kubectl apply -f -
unset T
```

## Passo 4 — domínio

1. DNS: registro **A** `marcenaria.bronks.ia.br → 2.25.140.67`.
2. `cp nginx-marcenaria.conf /etc/nginx/sites-available/marcenaria.bronks.ia.br && ln -s ../sites-available/marcenaria.bronks.ia.br /etc/nginx/sites-enabled/ && nginx -t && systemctl reload nginx`
3. `certbot --nginx -d marcenaria.bronks.ia.br`

## Verificação (gate da fase)

- [ ] `diff` de `instalar.sh` vazio (outros projetos intactos).
- [ ] `ss -tlnp | grep -E ':(6443|10250|3008[0-9])'`: 6443/10250 bloqueadas pelo UFW; NodePorts só em `127.0.0.1`.
- [ ] `systemctl show k3s -p MemoryMax` → `1073741824`; `k3s kubectl top` indisponível (metrics-server desligado) → usar `systemd-cgtop`.
- [ ] `k3s kubectl -n argocd get applications` → `Synced / Healthy`.
- [ ] `curl https://marcenaria.bronks.ia.br/v1/info` → 200.

## Acesso administrativo do seu computador (sem expor a API)

```bash
ssh -N -L 6443:127.0.0.1:6443 2.25.140.67 &
scp 2.25.140.67:/etc/rancher/k3s/k3s.yaml ~/.kube/esquadro.yaml   # server: https://127.0.0.1:6443
KUBECONFIG=~/.kube/esquadro.yaml kubectl get nodes
```

## Passo 5 — identidade (Zitadel, ADR-0015)

1. DNS **A** `auth.bronks.ia.br → 2.25.140.67`; `bash preparar-zitadel.sh` (banco, papel e Secrets) e `bash ativar-auth.sh` (vhost + certificado).
2. Primeiro login em `https://auth.bronks.ia.br/ui/console` como `bruno@esquadro.auth.bronks.ia.br` (senha inicial em `/root/.esquadro/zitadel.env`), troca de senha e MFA.
3. Service user `esquadro-automacao` (Access Token Type **Bearer**, papel **Org Owner**) e PAT gravado sem passar pelo chat:
   ```bash
   read -rsp "Token: " PAT; echo; printf %s "$PAT" | k3s kubectl -n identidade create secret generic zitadel-automacao --from-file=pat=/dev/stdin; unset PAT
   ```
4. `python3 configurar-zitadel-oidc.py` — idempotente: projeto **Esquadro**, papéis `dono`/`projetista`/`producao`/`leitura` (SPEC-007 R5), aplicação OIDC `esquadro-bff` (code + PKCE + client secret, access token JWT) e papel `dono` para o admin. Grava o Secret `esquadro/bff-oidc` (`ZITADEL_ISSUER`, `ZITADEL_PROJECT_ID`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`).

Nos tokens: `tenant_id` = claim `urn:zitadel:iam:user:resourceowner:id` (pedir o escopo `urn:zitadel:iam:user:resourceowner`); papéis = `urn:zitadel:iam:org:project:roles`; `aud` contém o id do projeto.
