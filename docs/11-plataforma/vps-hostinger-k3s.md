# Plataforma — VPS Hostinger com k3s

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 11 — Cloud / Kubernetes |
| Entradas | [ADR-0002](../04-arquitetura/adr/ADR-0002-k3s-vps-hostinger.md), [orçamento de recursos](../08-microservicos/servicos.md#3-orçamento-de-recursos-na-vps-kvm-8-8-vcpu--32-gb), [GitOps](../10-entrega/gitops.md) |
| Saídas | VPS provisionada e endurecida, cluster k3s, plano de DR ensaiado |
| Critério de saída | Hardening verificado (CIS); restauração completa testada dentro do RTO |

## 1. Dimensionamento

| Ambiente | Plano Hostinger | vCPU | RAM | Disco | Uso |
|---|---|---|---|---|---|
| Produção | **KVM 8** | 8 | 32 GB | 400 GB NVMe | cluster de produção |
| Staging + efêmeros | KVM 4 | 4 | 16 GB | 200 GB NVMe | staging, namespaces `pr-*`, Sonar, Dependency-Track |
| (futuro) Produção HA | 3 × KVM 4 ou KVM 8 | — | — | — | k3s HA com etcd embutido (gatilho no ADR-0002) |

Escolha um datacenter Hostinger o mais próximo possível do público (América do Sul, se disponível no momento da contratação; senão o de menor latência medida para São Paulo). Backups e réplicas **fora** da Hostinger (Backblaze B2 ou Cloudflare R2).

## 2. Provisionamento (infraestrutura como código)

- Sistema: **Ubuntu Server 24.04 LTS** (imagem limpa, sem painel).
- **cloud-init** versionado (`esquadro-deploy/infra/cloud-init.yaml`) aplica: usuário, chaves SSH, pacotes, hardening, instalação do k3s e bootstrap do Argo CD. A API da Hostinger / Terraform provider (quando disponível) cria a VPS; caso contrário, o *cloud-init* é colado na criação e o restante é idempotente via **Ansible** (`infra/ansible/site.yml`).
- DNS (Cloudflare): `app.`, `api.`, `auth.`, `mcp.`, `p.`, `files.`, `grafana.` (este último atrás de Cloudflare Access / SSO).

## 3. Hardening do host

| Controle | Configuração |
|---|---|
| SSH | Somente chave (Ed25519), `PermitRootLogin no`, `PasswordAuthentication no`, porta não padrão, `AllowUsers deploy` |
| Acesso administrativo | **Tailscale/WireGuard** — SSH e API do Kubernetes (6443) só pela VPN; nunca expostos à internet |
| Firewall | **UFW** + firewall da Hostinger: entrada só 80/443 (e a porta da VPN); saída restrita |
| Proteção de força bruta | `fail2ban` (SSH) + rate limit no Traefik |
| Atualizações | `unattended-upgrades` (segurança) + reinício agendado em janela; k3s atualizado pelo *system-upgrade-controller* via GitOps |
| Kernel/sysctl | `net.ipv4.conf.all.rp_filter=1`, desabilitar IP forwarding desnecessário fora do CNI, `kernel.unprivileged_bpf_disabled=1` |
| Auditoria | `auditd` + logs do k3s (audit policy) enviados ao Loki |
| CIS | `kube-bench` (perfil k3s) mensal; Lynis no host |
| Disco | LUKS não é viável em VPS sem console de boot confiável → cifra na aplicação (PII) e nos backups |

## 4. k3s

```bash
# instalado pelo cloud-init/Ansible (exemplo)
curl -sfL https://get.k3s.io | INSTALL_K3S_CHANNEL=stable sh -s - server \
  --secrets-encryption \
  --protect-kernel-defaults \
  --kube-apiserver-arg=audit-log-path=/var/log/k3s-audit.log \
  --kube-apiserver-arg=audit-policy-file=/etc/rancher/k3s/audit-policy.yaml \
  --tls-san=<ip-tailscale> \
  --disable=servicelb
```

| Componente | Escolha |
|---|---|
| Ingress | **Traefik** (embutido no k3s) com middlewares: HSTS, cabeçalhos de segurança, rate limit, IP allowlist para `grafana.` |
| TLS | **cert-manager** + Let's Encrypt (DNS-01 via Cloudflare) |
| Load balancer | Não necessário em nó único (Traefik em `hostPort` 80/443); MetalLB/kube-vip entra no multi-nó |
| Storage | `local-path` (embutido) para nó único; **Longhorn** quando houver 3 nós |
| CNI | Flannel (padrão) + **NetworkPolicy** (k3s inclui controlador de políticas) |
| Admissão | Kyverno + Pod Security Admission `restricted` nos namespaces de aplicação |
| Autoscaling | HPA (metrics-server embutido) para `engenharia-svc` e `bff` |
| Namespaces | `plataforma`, `dados`, `observabilidade`, `esquadro`, `argocd` |

## 5. Limites e proteção do nó

- `kubelet` com `--system-reserved=cpu=500m,memory=1Gi` e `--kube-reserved=cpu=500m,memory=1Gi`; *eviction* em `memory.available<1Gi`.
- `PriorityClass`: `dados` (Postgres, NATS) > `plataforma` > `esquadro` > `jobs`. Em pressão de memória, *jobs* e efêmeros saem primeiro.
- `ResourceQuota` e `LimitRange` por namespace; política de orçamento (≤ 70 %) no CI do `esquadro-deploy`.

## 6. Backups

| O quê | Como | Frequência | Retenção | Destino |
|---|---|---|---|---|
| PostgreSQL | CloudNativePG (Barman Cloud): WAL contínuo + base backup | contínuo + diário 02:00 | 30 dias | B2/R2 (bucket com *object lock*) |
| MinIO | `mc mirror --remove=false` cifrado | a cada 1 h | 30 dias + versionamento | B2/R2 |
| Estado do cluster | Git (`esquadro-deploy`) | contínuo | histórico | GitHub |
| Chave do Sealed Secrets, chave mestra do cofre de credenciais | export cifrado (age) | a cada rotação | permanente | cofre offline (2 cópias) |
| NATS | não é fonte da verdade (outbox reconstrói) | — | — | — |
| Snapshot da VPS (Hostinger) | painel/API | semanal | 2 | Hostinger (complementar, não substitui os externos) |

## 7. Recuperação de desastre (DR)

**Cenário:** perda total da VPS de produção. **Meta:** RTO ≤ 4 h, RPO ≤ 15 min (RNF-011/012).

1. Criar VPS nova (mesmo plano) com o `cloud-init` versionado — ~10 min.
2. k3s + Argo CD sobem pelo bootstrap; restaurar a chave do Sealed Secrets — ~20 min.
3. Argo CD sincroniza plataforma; CloudNativePG cria cluster com `bootstrap.recovery` do backup externo (PITR até o último WAL) — ~30–60 min conforme volume.
4. Restaurar MinIO do bucket externo — paralelo ao passo 3.
5. Argo CD sincroniza aplicações; *smoke tests*; trocar DNS (TTL 60 s) — ~20 min.
6. Reconciliar eventos: relays de outbox republicam pendentes; consumidores idempotentes.

**Ensaio trimestral** na VPS de staging, cronometrado e registrado em `docs/11-plataforma/dr-ensaios/AAAA-MM-DD.md`. Falha no ensaio = incidente com postmortem.

## 8. Custos estimados (referência; confirmar preços vigentes)

| Item | Ordem de grandeza mensal |
|---|---|
| VPS KVM 8 (produção) | conforme tabela Hostinger vigente (contrato anual reduz o valor) |
| VPS KVM 4 (staging) | idem |
| Storage externo (B2/R2, ~200 GB) | baixo (poucos dólares) |
| Cloudflare (DNS, proxy, Access até 50 usuários) | plano gratuito |
| Provedor de LLM | variável, limitado por plano (RNF-072) |

Restrição da visão do produto: infraestrutura ≤ R$ 300/mês no início — se o KVM 8 ultrapassar, começar com **KVM 4 em produção** desligando o ambiente de staging separado (efêmeros no próprio cluster com quotas) e subir para KVM 8 ao atingir 50 tenants.
