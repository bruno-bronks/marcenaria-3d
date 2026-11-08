# Runbook — provisionar a VPS Hostinger

Referência: [docs/11-plataforma/vps-hostinger-k3s.md](../docs/11-plataforma/vps-hostinger-k3s.md). Executar primeiro em **staging (KVM 4)** e só depois em produção (KVM 8).

## Pré-requisitos (uma vez, no seu computador)

1. Gerar a chave SSH: `ssh-keygen -t ed25519 -C deploy@esquadro`.
2. Colar a **chave pública** (`~/.ssh/id_ed25519.pub`) em [`cloud-init.yaml`](cloud-init.yaml), no lugar de `SUBSTITUIR_PELA_SUA_CHAVE_PUBLICA`.
3. Criar a conta Tailscale e gerar um *auth key* de uso único (não versionar).
4. Criar o bucket externo de backup (Backblaze B2 ou Cloudflare R2), com versionamento e *object lock*.

## 1. Criar a VPS (painel Hostinger)

- Sistema: **Ubuntu 24.04**, sem painel de controle.
- Datacenter: o de menor latência para São Paulo.
- Campo de script de inicialização / cloud-init: conteúdo de `cloud-init.yaml`.
- Firewall da Hostinger: liberar apenas 80, 443, 2222/tcp e 41641/udp (espelha o UFW).

## 2. Primeiro acesso e VPN

```bash
ssh -p 2222 deploy@<ip-publico>
cloud-init status --wait                 # deve terminar em "done"
sudo tailscale up --ssh --auth-key=<auth-key-de-uso-unico>
sudo k3s kubectl get nodes               # nó Ready
```

A partir daqui, todo acesso administrativo passa pelo IP Tailscale. A porta 6443 nunca fica exposta.

## 3. Bootstrap do GitOps (única operação manual no cluster)

```bash
kubectl create namespace argocd
helm repo add argo https://argoproj.github.io/argo-helm
helm install argocd argo/argo-cd -n argocd --version <fixar> -f deploy/bootstrap/argocd-values.yaml
kubectl apply -n argocd -f deploy/bootstrap/root-app.yaml
```

Depois disso, cert-manager, Sealed Secrets, Kyverno, CloudNativePG, NATS, observabilidade e serviços sobem pelo Git ([gitops.md](../docs/10-entrega/gitops.md)). **Exporte e guarde cifrada** a chave do Sealed Secrets: sem ela não há recuperação de desastre.

## 4. Verificação (gate da fase)

- [ ] `ssh -p 22` recusado; login por senha recusado; `root` recusado.
- [ ] `nmap` externo mostra apenas 80/443/2222.
- [ ] `kube-bench run --benchmark k3s-cis-1.24` sem FAIL crítico.
- [ ] Argo CD `Synced/Healthy` em todas as aplicações.
- [ ] **Restauração de backup do Postgres testada** em namespace efêmero (ADR-0003).
