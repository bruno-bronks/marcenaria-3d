# ADR-0003 — PostgreSQL único com CloudNativePG, schema por serviço e RLS

- Status: Aceito — **parcialmente substituído pelo [ADR-0014](ADR-0014-postgres-nativo-vps.md)** enquanto valer o ADR-0013
- Data: 2026-11-08
- Requisitos: RNF-011, RNF-022, RNF-071

## Contexto e problema
*Database-per-service* é o padrão de microserviços, mas um cluster de banco por serviço não cabe na VPS.

## Opções consideradas
1. Um Postgres por serviço.
2. **Um cluster Postgres 16, um *database* lógico e um usuário por serviço.**
3. Banco gerenciado externo (Supabase/Neon) — latência e custo variáveis; mantido como plano B.

## Decisão
Opção 2, operado pelo **CloudNativePG**: 1 instância primária + 1 réplica *hot standby* no mesmo nó (protege contra falha de processo/disco lógico, não de nó); WAL contínuo e *base backup* diário para storage S3-compatível **externo** (Backblaze B2 ou Cloudflare R2), retenção de 30 dias, cifrado. Extensões: `pgvector`, `pgcrypto`, `pg_stat_statements`. **Row-Level Security** em toda tabela com `tenant_id`.

## Consequências
- (+) Memória e operação mínimas; PITR (*point-in-time recovery*) nativo.
- (−) Acoplamento operacional: manutenção do banco afeta todos. Mitigado por usuários separados, `GRANT` restrito ao próprio database e proibição de acesso cruzado.

## Confirmação
Teste de restauração mensal automatizado (CronJob que restaura em namespace efêmero e roda *smoke tests*); teste de RLS (T-SPEC-007-02) no CI.
