# ADR-0014 — Postgres nativo da VPS para o projeto-svc (fase inicial)

- Status: Aceito
- Data: 2026-11-09
- Substitui parcialmente: [ADR-0003](ADR-0003-postgres-cloudnativepg.md) enquanto valer o [ADR-0013](ADR-0013-k3s-minimo-vps-compartilhada.md)
- Requisitos: RF-006, RNF-011, RNF-022, RNF-071

## Contexto
A F2.2 leva os projetos para o servidor. A VPS compartilhada já tem um **PostgreSQL 16.15 nativo** praticamente ocioso: só o banco `evolution` (9 MB) e nenhuma conexão ativa na inspeção. Um Postgres dentro do k3s (CloudNativePG) custaria de 150 a 250 MB a mais. Decisão do produto: usar o nativo.

Restrição técnica encontrada: o Postgres escuta só em `localhost`, que os pods não alcançam. `hostNetwork` e `hostPath` são proibidos pelo Pod Security `restricted`.

## Decisão
| Aspecto | Decisão |
|---|---|
| Rede | `listen_addresses = '*'`. A porta 5432 **continua fechada para a internet** pelo UFW (`INPUT DROP`; 5432 não está liberada), e o acesso a partir dos pods chega pelo gateway da rede de pods (`10.42.0.1`), já liberado no UFW pelo ADR-0013. `'*'` em vez de `10.42.0.1` porque a interface `cni0` só existe depois que o k3s sobe: no boot, o bind falharia. |
| `pg_hba.conf` | Uma única linha nova: `host esquadro esquadro_app,esquadro_dono 10.42.0.0/16 scram-sha-256`. Nenhuma regra existente é alterada. |
| Banco e papéis | Banco `esquadro`, dono `esquadro_dono` (migrações); a aplicação usa `esquadro_app`, que **não é dono das tabelas, não tem `BYPASSRLS`** e tem só `SELECT/INSERT/UPDATE/DELETE`. `CONNECT` revogado de `PUBLIC`. |
| Multiempresa | Row-Level Security com `FORCE` em toda tabela com `tenant_id` (SPEC-007 R6, dados-e-consistencia §2). |
| Segredos | Senhas geradas **no próprio servidor** (`openssl rand`), gravadas em `/root/.esquadro/postgres.env` (0600) e no Secret `esquadro/postgres-projeto`. Nunca passam pelo Git nem pelo chat. |
| NetworkPolicy | `projeto-svc` ganha saída somente para `10.42.0.1/32:5432`. |
| Backup | `pg_dump` diário do banco `esquadro` (cron do host, retenção de 7 dias — um arquivo por dia da semana) até existir o bucket externo; depois, cópia externa cifrada (RNF-011). |
| Mudança única | Um **reinício do Postgres** (segundos) para aplicar `listen_addresses`. |

## Consequências
- (+) Custo de memória zero; a mesma tecnologia (Postgres 16) da arquitetura final.
- (−) O banco é compartilhado com o host: manutenção do Postgres afeta os dois. Mitigado por papéis separados e por nenhum acesso cruzado.
- (−) Sem PITR nesta fase (só dump diário): o RPO é de 24 h até o backup contínuo (gatilho: primeiro tenant pagante, F3).

## Confirmação
- `ss -tlnp | grep 5432` mostra `0.0.0.0:5432`, e um teste de fora da VPS na porta 5432 **falha** (UFW).
- Um pod temporário conecta com `esquadro_app` em `10.42.0.1:5432`; o mesmo usuário vindo de `127.0.0.1` sem senha é recusado.
- Teste automatizado de RLS (T-SPEC-007-02) no CI, com Postgres 16 em Testcontainers.
