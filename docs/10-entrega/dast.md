# DAST — testes dinâmicos de segurança

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 10 — DAST |
| Entradas | [CI/CD](ci-cd.md) (ambiente efêmero), [OpenAPI](../contracts/openapi/esquadro-api.yaml), [modelo de ameaças](../09-qualidade/sast-sbom.md#1-modelo-de-ameaças-stride-resumido) |
| Saídas | Relatórios SARIF/HTML, issues automáticas |
| Critério de saída | 0 alerta alto; médios com justificativa registrada |

## 1. Varreduras

| Varredura | Ferramenta | Alvo | Quando | Duração |
|---|---|---|---|---|
| Baseline passiva | OWASP **ZAP** baseline | front, página pública, BFF | toda release (efêmero) | ~5 min |
| API ativa | ZAP **API scan** importando o OpenAPI | `/v1/*` com sessão de teste | toda release | ~15 min |
| Autenticada completa | ZAP *full scan* com contexto de login (Keycloak) e 2 usuários de tenants diferentes | todos os fluxos | noturno | ~1 h |
| *Fuzzing* de contrato | **Schemathesis** (`--checks all`, *stateful*) | API | toda release | ~10 min |
| Modelos conhecidos | **Nuclei** (templates de CVE, *misconfig*, *exposures*) | domínios públicos | noturno | ~10 min |
| TLS | `testssl.sh` | `app.`, `api.`, `auth.`, `mcp.`, `p.` | semanal | ~5 min |
| Cabeçalhos | ZAP + verificação própria | CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` | toda release | — |
| IA | Garak / suíte adversarial própria | `/v1/ia/*`, `/mcp` | noturno | ~20 min |

## 2. Casos específicos do domínio (scripts ZAP/Playwright)

1. **Isolamento de tenant** (IDOR): para cada recurso criado pelo tenant A, o usuário do tenant B tenta `GET/PUT/DELETE` → esperado 404.
2. **Escalada de papel**: usuário `producao` tenta emitir orçamento, criar conector, alterar plano → 403.
3. **SSRF em conectores**: criar conector apontando para `127.0.0.1`, `10.0.0.0/8`, `169.254.169.254`, `kubernetes.default.svc`, DNS *rebinding* → rejeitado.
4. **Link público**: força bruta de tokens (rate limit), reutilização após aprovação, acesso após expiração.
5. **Upload de importação**: CSV com fórmulas (`=HYPERLINK(...)`, *CSV injection*), JSON gigante, *zip bomb* → rejeitado/neutralizado; exportações CSV escapam células iniciadas por `= + - @`.
6. **XSS armazenado** via nome de item/projeto/cliente renderizado na proposta PDF e nas etiquetas.
7. **MCP**: token sem escopo, token de outro `aud`, ferramenta inexistente, *prompt injection* via nome de item de catálogo.

## 3. Política de bloqueio

| Severidade | Ação |
|---|---|
| Alta/crítica | Bloqueia promoção; issue automática com label `seguranca` |
| Média | Promove; issue com prazo de 14 dias ou justificativa (falso positivo / risco aceito) em `.zap/rules.tsv` |
| Baixa/informativa | Registrada; revisão mensal |

## 4. Teste de intrusão

Pentest externo antes do lançamento público e anualmente (escopo: app, API, MCP, Keycloak, VPS). Achados entram como RNF/issues e retornam ao fluxo pelo [ciclo de melhoria](../13-melhoria-continua/melhoria-continua.md).
