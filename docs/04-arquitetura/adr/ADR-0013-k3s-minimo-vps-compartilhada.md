# ADR-0013 — k3s mínimo na VPS compartilhada (fase inicial)

- Status: Aceito
- Data: 2026-11-08
- Substitui parcialmente: [ADR-0002](ADR-0002-k3s-vps-hostinger.md), até o gatilho de migração abaixo
- Requisitos: RNF-010, RNF-070, RNF-071

## Contexto e problema
A VPS disponível (`2.25.140.67`, Hostinger) **não é dedicada**. Ela é o servidor de produção de outros projetos: mais de 25 contêineres Docker, nginx nas portas 80/443 com certbot, UFW ativo, **2 vCPU, ~2,7 GB de RAM disponíveis e disco 83 % ocupado**. O plano do ADR-0002 (Traefik do k3s nas portas 80/443, UFW *default deny* refeito, troca da porta SSH, stack de ~12 GB) derrubaria esses serviços. O produto decidiu manter Kubernetes e GitOps nessa máquina, numa forma mínima.

## Decisão
**k3s single-node mínimo, coexistindo com Docker e nginx, sem alterar nada que já existe:**

| Aspecto | Decisão |
|---|---|
| Versão | k3s `v1.36.5+k3s1` (≥ 7 dias, canal estável N−1) |
| Componentes desligados | `traefik`, `servicelb`, `metrics-server` |
| Borda | **nginx existente** como proxy reverso: novo vhost `marcenaria.bronks.ia.br` → `127.0.0.1:<NodePort>`; TLS por certbot, igual aos outros vhosts |
| NodePorts | `kube-proxy --nodeport-addresses=127.0.0.1/32`: escutam **só em localhost** |
| API do Kubernetes e kubelet | Fechadas pelo UFW já existente (`INPUT DROP`); acesso administrativo por **túnel SSH** |
| UFW | Só **acrescenta** regras para as redes internas do k3s (`10.42.0.0/16`, `10.43.0.0/16`); nenhuma regra existente é alterada |
| Memória | `k3s.service` com `MemoryHigh=800M`/`MemoryMax=1G` (systemd); pods com `ResourceQuota` por namespace; despejo pelo kubelet em `memory.available<300Mi` |
| Disco | Limpeza de imagens do kubelet em 90 %/85 %; despejo só com < 5 % livre (o disco é compartilhado) |
| GitOps | **Argo CD v3.5.6 *core*** (sem UI/API server, sem Dex, sem notificações), com limites de recurso |
| Admissão | **Pod Security Admission `restricted`** (embutido, custo zero) no lugar do Kyverno até haver memória; as políticas Kyverno ficam versionadas para a migração |
| Dados (Postgres/NATS/observabilidade) | **Fora desta fase**: entram quando um serviço precisar deles, cada um com orçamento próprio, ou já na VPS dedicada |
| Orçamento total | Consumo esperado ≈ 1,1 GB (k3s ~600 MB + Argo CD *core* ~350 MB + serviços); **teto rígido ≈ 2 GB** (k3s `MemoryMax` 1 GB + limites do Argo CD 800 Mi + quota do namespace `esquadro` 896 Mi — eram 768 Mi até a F3.4c, que somou o `cadastro-svc` (128 Mi, ADR-0020) e precisa da folga do RollingUpdate do maior pod) |

## Consequências
- (+) Mantém o fluxo obrigatório (Kubernetes, GitOps, imagens assinadas por digest) sem custo novo e sem afetar os outros projetos.
- (+) Os manifests são os mesmos que irão para a VPS dedicada; a migração é trocar o destino do Argo CD.
- (−) Sem isolamento de recursos entre o Esquadro e os outros projetos além dos limites de cgroup; um pico de memória dos outros projetos pode fazer o kubelet despejar pods do Esquadro.
- (−) Sem Kyverno, a verificação de assinatura na admissão fica no pipeline (Cosign no release) e não no cluster.
- (−) Ponto único de falha compartilhado; o RTO de 4 h (RNF-012) só vale depois da migração e dos backups externos.

## Gatilhos de migração para a VPS dedicada (volta ao ADR-0002)
Qualquer um destes: primeiro tenant pagante (F3), necessidade de Postgres gerenciado pelo CloudNativePG, memória disponível do host < 1,5 GB por 7 dias, ou disco do host > 90 %.

## Confirmação
- Antes e depois da instalação: lista de contêineres e vhosts idêntica; `curl` nos vhosts existentes com o mesmo código HTTP.
- `ss -tlnp`: nenhuma porta nova em `0.0.0.0` além do que o UFW já bloqueia; NodePorts só em `127.0.0.1`.
- `systemctl show k3s -p MemoryMax` = 1G; consumo do Esquadro (k3s + Argo + pods) ≤ 1,5 GB.

## Resultado da implantação (2026-11-08)
| Verificação | Resultado |
|---|---|
| Outros projetos (contêineres, portas públicas, código HTTP de cada vhost) | Idênticos antes/depois da instalação e após o deploy |
| Portas 6443, 10250 e NodePort 30081 vistas da internet | Fechadas (UFW + `nodeport-addresses=127.0.0.1/32`) |
| Host → `projeto-svc` (`127.0.0.1:30081`) através da NetworkPolicy | `/healthz`, `/readyz` e `/v1/info` → 200 |
| Pod Security `restricted` | Pod privilegiado recusado na admissão |
| Imagem | Puxada do GHCR **pelo digest assinado** (`sha256:cd931861…`) |
| Argo CD | `esquadro-raiz` e `projeto-svc` `Synced/Healthy`; AppProject restrito `esquadro` (o *core* não cria o `default`) |
| Memória | k3s 721 MB (teto 1 GB) + pods 493 MB ≈ **1,2 GB**; disponível no host caiu de ~2,7 GB para **~1,8 GB** |

O consumo ficou ~0,1 GB acima da estimativa. O gatilho de migração "memória disponível do host < 1,5 GB por 7 dias" passa a ser monitorado.

