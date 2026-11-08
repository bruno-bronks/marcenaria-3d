# SPEC-007 — Identidade, empresas, planos e aprovação do cliente

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Requisitos | RF-070…RF-074, RNF-020, RNF-022, RNF-023 |
| Contexto | Identidade (genérico, comprado) + Comercial (planos, aprovação) |
| Serviço | Keycloak (IdP), `bff` (sessão), `comercial-svc` (planos, link público, contrato) |

## 1. Objetivo
Garantir que cada pessoa veja e faça só o que deve, dentro da sua empresa, e que o cliente final aprove a proposta com o mínimo de atrito.

## 2. Regras

### Autenticação (RF-070)
- **R1.** Keycloak como provedor OIDC; *realm* único `esquadro`, **organizações** do Keycloak representam tenants.
- **R2.** Login por e-mail/senha (Argon2, política mínima 12 caracteres + verificação em lista de senhas vazadas), Google, link mágico. MFA TOTP/WebAuthn opcional, obrigatório para o papel `dono`.
- **R3.** Front usa padrão **BFF**: fluxo *Authorization Code + PKCE* executado pelo BFF; o navegador recebe só cookie de sessão `HttpOnly; Secure; SameSite=Lax`. Tokens de acesso nunca ficam no navegador.
- **R4.** Serviços validam JWT emitido pelo Keycloak (assinatura, `aud`, `exp`, `iss`) e leem `tenant_id`, `roles`, `scope`.

### Autorização e multiempresa (RF-071, RNF-022)
- **R5.** Papéis: `dono` (tudo, inclusive cobrança e usuários), `projetista` (projetos, catálogo, orçamentos), `producao` (ler projetos, exportações de produção, etiquetas), `leitura`.
- **R6.** Toda tabela de negócio tem `tenant_id NOT NULL`; **Row-Level Security** do Postgres com `current_setting('app.tenant_id')` definido por transação a partir do token. A aplicação nunca monta filtro de tenant manualmente como única defesa.
- **R7.** Teste obrigatório no CI: para cada endpoint, requisição com token do tenant A tentando ler/alterar recurso do tenant B → 404 (sem revelar existência).
- **R8.** Decisões de autorização finas (ex.: "projetista só edita projetos onde é responsável", se ativado pelo dono) via política declarativa (Cerbos ou OPA) — fora do código de domínio.

### Planos e cobrança (RF-072)
- **R9.** Planos `Inicial`, `Oficina`, `Indústria` com limites: usuários, projetos ativos, gerações de IA/mês, conectores de fornecedor. Limites avaliados no BFF/serviço com contador no Valkey + verdade no Postgres.
- **R10.** Cobrança recorrente por provedor brasileiro com Pix e cartão (ex.: Asaas, Pagar.me ou Stripe BR) via adaptador `CobrancaPort`; *webhooks* assinados e idempotentes atualizam o status da assinatura.
- **R11.** Inadimplência: 7 dias de carência → modo somente leitura (exportações continuam) → nunca apagar dados sem aviso de 30 dias.

### Aprovação do cliente (RF-074) e contrato (RF-073)
- **R12.** Link público por orçamento `enviado`: token aleatório de 256 bits, armazenado com hash, validade = validade do orçamento, revogável.
- **R13.** A página pública mostra 3D somente leitura, módulos, valores, condições e botões "Aprovar" / "Pedir ajuste". Aprovação registra data/hora, IP, *user agent* e aceite das condições (evidência), e publica `esquadro.comercial.orcamento.aprovado.v1`.
- **R14.** Contrato: gerado do orçamento aprovado com template da empresa; assinatura eletrônica por provedor via `AssinaturaPort` (ex.: Clicksign, D4Sign, ZapSign); PDF assinado guardado no storage com hash.

### LGPD (RNF-023)
- **R15.** Dados pessoais de clientes finais (nome, telefone, endereço) em colunas dedicadas, cifradas em repouso (pgcrypto ou cifra na aplicação) e nunca em logs, traces ou prompts de IA (substituídos por `[cliente]`).
- **R16.** Endpoints de titular: exportar e excluir dados de um cliente final; exclusão anonimiza orçamentos (mantém valores para fins fiscais).
- **R17.** Registro de operações de tratamento e DPA disponível ao tenant.

## 3. Exemplos

| ID | Entrada | Esperado |
|---|---|---|
| T-SPEC-007-01 | Token do tenant A, `GET /v1/projetos/{id do B}` | 404 |
| T-SPEC-007-02 | SQL direto com `app.tenant_id = A` em `SELECT * FROM projeto` | Só linhas de A (teste de RLS no banco) |
| T-SPEC-007-03 | Papel `producao`, `POST /v1/orcamentos/{id}/emitir` | 403 |
| T-SPEC-007-04 | Link público após aprovação | Nova tentativa de aprovar → 409; visualização continua |
| T-SPEC-007-05 | Webhook de cobrança repetido 3× | Um único efeito (idempotência por `event_id`) |
| T-SPEC-007-06 | Log de criação de projeto com cliente "Marina" | Nenhuma ocorrência de "Marina" no Loki |

## Histórico
- v1.0 (2026-11-08) — Especificação inicial.
