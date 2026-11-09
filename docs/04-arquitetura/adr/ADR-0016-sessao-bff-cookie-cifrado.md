# ADR-0016 — Sessão do BFF em cookie cifrado

- Status: Aceito
- Data: 2026-11-09
- Refina: [ADR-0009](ADR-0009-keycloak-bff.md) (padrão BFF) e [ADR-0015](ADR-0015-zitadel.md) (Zitadel)
- Requisitos: RF-070, RF-071, RNF-020, RNF-061, SPEC-007 R2–R5

## Contexto
O ADR-0009 previa o BFF com sessão no servidor (Valkey). Na VPS compartilhada (ADR-0013) cada serviço novo pesa no orçamento de memória, e uma sessão em memória do processo se perderia a cada reinício ou deploy.

## Opções consideradas
1. **Valkey**: revogação imediata no servidor, mas é mais um serviço para operar, com backup e memória próprios.
2. **Memória do processo**: zero infraestrutura, mas todos saem a cada deploy.
3. **Cookie cifrado (AES-256-GCM)**: sem estado no servidor; o cookie leva o access token, o refresh token e o perfil, cifrados com uma chave que só o BFF conhece.

## Decisão
Opção 3.
- Cookie `__Host-esq-sessao`: `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/` e sem `Domain`.
- O conteúdo é cifrado e autenticado com AES-256-GCM. O nome do cookie entra como dado associado, de modo que um cookie não serve no lugar do outro. A validade fica dentro do envelope cifrado.
- O login usa authorization code + PKCE S256 + `state` + `nonce`, com cliente confidencial. O pedido de login fica num cookie à parte (`__Host-esq-login`, 10 min, uso único).
- A renovação é automática, 30 s antes do vencimento. Há **uma renovação em voo por refresh token**, porque o Zitadel invalida o refresh usado. A vida máxima da sessão é de 7 dias.
- Proxy `/v1`: descarta `Authorization` e `Cookie` do navegador e anexa `Bearer <access token>`. A escrita só é aceita da própria origem (`Origin`/`Sec-Fetch-Site`), como proteção contra CSRF.
- Rotação de chave: `SESSION_KEY` cifra; `SESSION_KEY_ANTERIOR` só decifra.
- Os serviços continuam validando o JWT por conta própria (assinatura RS256, `iss`, `aud` = id do projeto, `exp`). O BFF não é ponto de confiança para autorização.

## Consequências
- (+) Nenhum serviço novo; as sessões sobrevivem a reinícios e deploys.
- (+) Nenhum token chega ao JavaScript do navegador (SPEC-007).
- (−) Não há revogação imediata da sessão no servidor. O logout apaga o cookie e revoga o refresh token no Zitadel, mas um cookie copiado antes disso vale até o access token vencer. **Mitigação:** duração curta do access token no Zitadel (alvo: 15 min).
- (−) O cookie tem limite de ~4 kB; o BFF recusa gravar acima de 3,9 kB e registra o erro.
- (−) A coordenação da renovação fica em memória, o que exige **1 réplica**. Com mais réplicas, a coordenação vai para o Valkey (revisitar este ADR).

## Confirmação
`services/bff/test/bff.test.ts` (30 testes, contra um IdP OIDC falso por HTTP real) verifica:
- PKCE S256, `state` e `nonce`;
- cookie de login de uso único e com validade;
- nenhum JWT ou refresh token em claro no `Set-Cookie`;
- cookie adulterado ou trocado é recusado;
- renovação única com 5 requisições paralelas;
- vida máxima da sessão;
- CSRF nas escritas e no logout;
- `Authorization`/`Cookie` do navegador não chegam ao serviço;
- open redirect neutralizado no `retorno`.
