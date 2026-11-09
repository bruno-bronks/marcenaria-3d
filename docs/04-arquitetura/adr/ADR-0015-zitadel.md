# ADR-0015 — Zitadel como provedor de identidade

- Status: Aceito
- Data: 2026-11-09
- Substitui: a escolha de produto do [ADR-0009](ADR-0009-keycloak-bff.md) (o **padrão BFF** do ADR-0009 continua valendo)
- Requisitos: RF-070, RF-071, RF-063, RNF-020, RNF-071

## Contexto
O ADR-0009 escolheu o Keycloak (~700 MB) e registrou o Zitadel como alternativa caso a memória virasse problema. Na VPS compartilhada (ADR-0013), com cerca de 2,7 GB livres, ela virou problema. Decisão do produto: Zitadel.

## Decisão
- **Zitadel** (Go, ~150–250 MB): OIDC/OAuth 2.1, PKCE, MFA (TOTP e passkeys/WebAuthn), **organizações** para multiempresa (SPEC-007 R1), *service users* para os serviços e o servidor MCP.
- Armazenamento no **mesmo Postgres nativo** (ADR-0014), em banco e usuário próprios (`zitadel`), sem banco novo na VPS.
- Mantido do ADR-0009: o navegador fala só com o **BFF** (sessão em cookie `__Host-`, `HttpOnly`, `SameSite=Lax`). Tokens nunca ficam no navegador, e os serviços validam JWT (assinatura, `aud`, `iss`, `exp`) e leem `tenant_id` e papéis das *claims*.
- Versão: a última estável com pelo menos 7 dias de publicação, conferindo os avisos de segurança (mesmo critério do Argo CD).

## Consequências
- (+) Cabe na VPS compartilhada; multiempresa nativa; um banco a menos para operar.
- (−) Ecossistema menor que o do Keycloak; o mapeamento de papéis por organização precisa de teste dedicado (T-SPEC-007-01/03).

## Confirmação
Teste E2E de login (código + PKCE pelo BFF); teste garantindo que nenhum token aparece em `localStorage`/`sessionStorage`; consumo de memória do pod medido e registrado no ADR-0013.
