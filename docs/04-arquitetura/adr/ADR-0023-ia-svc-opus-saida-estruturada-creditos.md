# ADR-0023 — `ia-svc` em Python com Claude Opus 5.5, saída estruturada, validação no `producao-svc` e créditos no `projeto-svc`

- Status: Aceito
- Data: 2026-11-29
- Refina: [ADR-0011](ADR-0011-ia-langgraph-mcp.md) (LangGraph, Claude via API, MCP) e [ADR-0001](ADR-0001-stack-ts-python.md) (Python para a IA)
- Substitui, para a IA: a chamada ao `engenharia-svc` em [SPEC-006](../../02-spec-driven/specs/SPEC-006-assistente-ia.md) R3 e o Keycloak em R13
- Requisitos: RF-060…RF-064, RNF-014, RNF-072, RNF-073; RSK-02

## Contexto
1. A IA do protótipo roda no navegador, pelo ambiente do claude.ai (RSK-02). A F5 leva a IA para um serviço próprio, com a chave só no servidor.
2. O `engenharia-svc` não existe ([ADR-0022](ADR-0022-corte-otimizado-no-core.md)): o core TypeScript roda no editor, no `projeto-svc` e no `producao-svc`.
3. O Bronks escolheu (2026-11-29): Claude Opus 5.5 com esforço baixo, Python como planejado, escopo completo e créditos por plano.
4. A VPS tem 2 núcleos e é compartilhada; um banco novo no Postgres do host exige o dono da VPS ([ADR-0014](ADR-0014-postgres-nativo-vps.md)).

## Decisão
1. **Serviço `ia-svc`** em Python 3.12: FastAPI + Uvicorn (1 *worker* assíncrono), LangGraph para os grafos, SDK oficial `anthropic`. Dependências gerenciadas com `uv` e travadas em `uv.lock`. Imagem distroless (usuário 65532, sistema de arquivos só leitura), assinada no `release.yml` como as demais.
2. **Modelo** `claude-opus-5-5` com `output_config.effort = "low"`, lidos de `IA_MODELO` e `IA_ESFORCO`. A troca exige rodar os evals e registrar a decisão.
3. **Saída estruturada** com `output_config.format` (schema Pydantic gerado do contrato), lida pelo `messages.parse` do SDK. Sem `tool_choice` forçado e sem *prefill* (o Opus 5.5 rejeita os dois). Até 2 reparos com o erro de validação.
4. **Recusa do modelo:** toda resposta verifica `stop_reason`. O *fallback* do servidor fica ligado (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). Se a cadeia inteira recusar, o crédito é devolvido e a resposta é `422 IA_RECUSADA`.
5. **Validação determinística** numa rota interna do `producao-svc`, `POST /interno/engenharia/validar`, que já carrega o core: recebe módulos e ambiente, devolve violações de `validarModulo` e `validarEstrutura`, mais o resumo de corte e preço simulado de `consolidar`. A rota exige o token do usuário, como as demais.
6. **Créditos no `projeto-svc`**, no contexto da assinatura: `GET /v1/creditos-ia` (público, todos os papéis) e `POST /interno/creditos-ia/consumos` (débito com `execucaoId`, idempotente) e `DELETE /interno/creditos-ia/consumos/{execucaoId}` (estorno quando o modelo falha ou recusa). O débito acontece **antes** de chamar o modelo, numa transação com trava por empresa (Z38). Os valores ficam em décimos de crédito, inteiros.
7. **Rotas internas** ficam sob `/interno/*`. O BFF só repassa `/v1/*`, e NetworkPolicies admitem só o `ia-svc` nessas rotas.
8. **Identidade:** o `ia-svc` valida o mesmo access token do Zitadel (JWKS, `iss`, `aud`, RS256) e calcula o tenant pela mesma regra UUIDv5 do `@esquadro/identidade`. O teste de contrato compara com vetores gerados pelo pacote TypeScript.
9. **Sem banco no `ia-svc` até a F5.3.** A base de conhecimento ganha esquema `ia` próprio quando chegar.
10. **Degradação:** sem chave (`ANTHROPIC_API_KEY` ausente), com o provedor fora (*circuit breaker* aberto) ou sem créditos, `GET /v1/ia/estado` responde `disponivel: false` com o motivo, e o editor esconde as ações de IA. O resto do sistema não depende do `ia-svc`.

## Consequências
- (+) A chave da Anthropic fica só num Secret do cluster; nenhuma chamada de IA sai do navegador (RSK-02).
- (+) A validação usa exatamente o mesmo core do editor e dos arquivos de produção.
- (+) Sem banco novo nem pedido ao dono da VPS na F5.0.
- (−) Mais um runtime (Python) no cluster: CI, SAST (Bandit), SBOM e imagem próprios.
- (−) A regra do tenant existe em dois lugares (TS e Python); o teste com vetores compartilhados evita divergência.
- (−) O custo por geração com Opus 5.5 pode passar da meta do RNF-072 (R$ 0,40). É medido nos evals da F5.1 e decidido pelo Bronks.

## Confirmação
- Z38 por teste de concorrência no `projeto-svc` (T-SPEC-006-07…09).
- T-SPEC-006-10: `/interno/*` responde 404 pelo BFF.
- Testes do `ia-svc` com respostas gravadas do modelo (sem custo) e vetores de tenant gerados pelo `@esquadro/identidade`.
