# ADR-0009 — Keycloak + padrão BFF

- Status: Aceito — **a escolha do Keycloak foi substituída pelo [ADR-0015](ADR-0015-zitadel.md) (Zitadel)**; o padrão BFF continua valendo
- Data: 2026-11-08
- Requisitos: RF-070, RF-071, RF-063, RNF-020, RNF-021

## Opções consideradas
Keycloak (self-hosted), Zitadel (self-hosted, mais leve), Auth0/Clerk (SaaS, custo por usuário), Supabase Auth.

## Decisão
**Keycloak 26** com *Organizations* para multiempresa, usando database próprio no Postgres do cluster. O front fala só com o **BFF** (cookie de sessão), que executa o fluxo OIDC e repassa *access tokens* curtos (5 min) aos serviços. O servidor MCP usa OAuth 2.1 do mesmo Keycloak com escopos dedicados. Zitadel é a alternativa registrada caso o consumo de memória do Keycloak (~700 MB) vire problema.

## Consequências
- (+) Padrões abertos (OIDC, OAuth 2.1, WebAuthn), MFA, sem custo por usuário.
- (−) Operação e atualização do Keycloak ficam com o time.

## Confirmação
DAST autenticado; teste Playwright garantindo que nenhum token aparece em `localStorage`/`sessionStorage`.
