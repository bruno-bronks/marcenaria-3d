# ADR-0002 — k3s numa VPS Hostinger

- Status: Aceito — **parcialmente substituído pelo [ADR-0013](ADR-0013-k3s-minimo-vps-compartilhada.md)** na fase inicial (VPS compartilhada); volta a valer nos gatilhos de migração
- Data: 2026-11-08
- Requisitos: RNF-010, RNF-012, RNF-070, RNF-071

## Contexto e problema
A produção será hospedada numa VPS Hostinger (decisão do produto, custo). O fluxo exige Kubernetes e GitOps.

## Opções consideradas
1. Docker Compose na VPS.
2. **k3s single-node** (Kubernetes certificado CNCF, binário leve, Traefik e local-path embutidos).
3. MicroK8s / k0s.
4. Kubernetes gerenciado (EKS/GKE/AKS) — descartado pelo custo.

## Decisão
k3s na VPS **Hostinger KVM 8** (8 vCPU, 32 GB RAM, 400 GB NVMe) para produção e **KVM 2 ou KVM 4** para *staging*. Detalhes em [vps-hostinger-k3s.md](../../11-plataforma/vps-hostinger-k3s.md).

## Consequências
- (+) API Kubernetes padrão: Helm, Argo CD, Kyverno, CloudNativePG e HPA funcionam igual a uma nuvem.
- (+) Migração futura para nuvem gerenciada sem reescrever manifests.
- (−) Ponto único de falha enquanto houver um nó. Mitigado por backups externos (S3-compatível fora da Hostinger), reconstrução automatizada e RTO ≤ 4 h.
- **Gatilho de evolução** para 3 nós (k3s HA com etcd embutido): > 300 tenants, ou SLO de disponibilidade violado em 2 meses seguidos, ou CPU média > 60 % por 30 dias.

## Confirmação
Exercício trimestral de DR cronometrado; política de orçamento de recursos no CI (soma de *requests* ≤ 70 % da VPS).
