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

## Adendo — decisões de implementação do esqueleto (F5.0, 2026-11-30)
1. **Imagem:** a distroless `python3` do Debian 12 traz Python 3.11 (e a do Debian 13, 3.13). O runtime é a distroless `cc-debian12` (glibc + libgcc, sem shell) com o CPython 3.12 do *python-build-standalone*, instalado pelo `uv` no estágio de build (imagem oficial `python:3.12-slim-bookworm`). Todas as imagens base vão fixadas por digest. Usuário 65532, arquivos do root (só leitura), log de acesso do Uvicorn desligado.
2. **Chamada ao modelo:** `client.beta.messages.create` com `output_config.format` (schema estrito: `additionalProperties: false` e `required` com todas as propriedades em todo objeto) e validação com `model_validate_json`, em vez do `messages.parse` citado no §3. Assim o `stop_reason` é conferido antes de qualquer leitura do conteúdo (§4), e o texto lido é o primeiro bloco depois do último bloco `fallback` (antes dele vem a saída parcial do modelo que recusou).
3. **Custo:** tabela de preço por modelo no código; com *fallback*, o custo soma cada iteração (`usage.iterations`) pelo preço do modelo que a serviu. Modelo sem preço na tabela → custo `null` com aviso no log, nunca um valor estimado errado.
4. **Circuit breaker:** em memória (1 réplica), abre após 5 falhas seguidas do provedor (429, 5xx, 529, 401/403, rede, *timeout*) e fica meio-aberto após 30 s, com uma tentativa só. Erros 400/404/422 do provedor são erro nosso e não abrem o circuito; recusa também não.
5. **`GET /v1/ia/estado`:** motivo na ordem chave → circuito → créditos. `sem-creditos` quando restam menos que o menor consumo (0,2, uma pergunta). Se o `projeto-svc` não responder, `creditos` vai `null` e o motivo vem só da chave e do circuito: o débito antes de cada execução (Z38) continua sendo a barreira real. JWKS do Zitadel fora → `503 SERVICO_INDISPONIVEL` (contrato 1.20.1).
6. **Identidade:** igual ao `autenticadorOidc`, com uma diferença deliberada: `exp` é obrigatório. O id da organização aceita só dígitos ASCII (o `\d` do Python aceitaria dígitos Unicode). Os vetores de tenant (`services/ia-svc/tests/vetores_tenant.json`) foram gerados pelo pacote TypeScript, que também os confere (`packages/identidade/test/vetores-tenant.test.ts`).
7. **BFF:** `/v1/ia/*` vai ao `ia-svc` com espera de 90 s (as demais rotas, 25 s). O BFF recusa (404) qualquer caminho que a normalização de URL do `fetch` reescreveria (`..`, `%2e%2e`, `\`): sem isso, `/v1/../interno/x` chegaria ao serviço como `/interno/x`, furando o R17.

## Adendo — grafo `gerar_layout` (F5.1, 2026-11-30)
1. **Uma chamada interpreta e gera** (sem nó `interpretar` separado nem modelo de classificação no `sanitizar`). O schema da saída do modelo (`SaidaGerarLayout`) traz `foraDoDominio`: pedido sem relação com móveis planejados volta como `IA_RECUSADA` (crédito estornado), sem módulos. Os evals adversariais dizem se um classificador dedicado é necessário.
2. **Conversa append-only nos reparos e correções:** a resposta anterior volta com o `content` completo (blocos de raciocínio com assinatura) e o *feedback* vai numa mensagem nova; nada é editado. Até 2 reparos de schema e 2 correções pelo core, com contadores separados (no máximo 5 chamadas).
3. **Posição no ambiente e sobreposição** são conferidas no ia-svc (`geometria.py`, mesma convenção de rotação do editor) e bloqueiam como as violações do core (`IA_FORA_DO_AMBIENTE`, `IA_SOBREPOSICAO`, `IA_SOBREPOE_EXISTENTE`). O core ainda não tem essa regra; quando o editor precisar dela, ela migra para o core.
4. **SSE:** `progresso{etapa, tentativa}` com `tentativa` = rodada de geração (1 = primeira chamada); evento final `proposta` ou `erro` (Problema com `status` 502 `IA_SAIDA_INVALIDA`, 422 `IA_RECUSADA`, 503 `IA_INDISPONIVEL`, 422 `IA_PROPOSTA_INVALIDA`); comentário `: ping` a cada 15 s; prazo da execução de 85 s. O middleware HTTP do ia-svc passou a ser ASGI puro (o `BaseHTTPMiddleware` atrapalha fluxo e desconexão).
5. **Estorno** em qualquer fim sem proposta, inclusive desconexão do cliente (execução cancelada; estorno protegido do cancelamento). Falha de rede no débito também dispara um estorno de melhor esforço (o débito pode ter sido gravado antes do *timeout*).
6. **BFF:** `/v1/ia/*` é repassado em fluxo (`Readable.fromWeb`), com `cache-control: no-cache` para `text/event-stream` e `x-accel-buffering: no`; o fechamento da conexão do navegador cancela o pedido ao ia-svc.
7. **Prompt** em `services/ia-svc/prompts/gerar_layout.md`, copiado para `/app/prompts` na imagem (`IA_PROMPTS_DIR`); a versão é o SHA-256 do texto (12 hex) e vai em cada log.
8. **Dependência:** `langgraph==1.2.24` (e indiretas com no mínimo 7 dias de publicação, conferidas no `uv.lock`). O LangSmith vem como dependência indireta e fica desligado (nenhuma variável `LANGSMITH_*` no chart).
