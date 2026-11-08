# Versionamento e compatibilidade de contratos

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 07 — OpenAPI + AsyncAPI |
| Entradas | [openapi-guia.md](openapi-guia.md), [asyncapi-guia.md](asyncapi-guia.md) |
| Saídas | Regras de CI (`oasdiff`, AsyncAPI diff, Pact) |
| Critério de saída | Pipeline bloqueia quebra não planejada (RNF-082) |

## 1. O que é mudança compatível

| Compatível (versão menor) | Quebra (versão maior) |
|---|---|
| Adicionar endpoint, campo opcional na entrada, campo na saída | Remover/renomear campo ou endpoint |
| Adicionar valor de enum **na entrada** | Adicionar valor de enum **na saída** sem que os consumidores tolerem desconhecidos* |
| Relaxar validação (aumentar `maxLength`) | Endurecer validação, tornar campo obrigatório |
| Novo evento | Mudar significado ou tipo de campo de evento |

\* Regra para consumidores: **todo enum de saída deve ter tratamento para valor desconhecido** (*tolerant reader*). Com isso, novos valores viram compatíveis.

## 2. Processo de quebra

1. Nova versão em paralelo: `/v2/...` ou `...<fato>.v2`.
2. Produtor publica/serve **as duas** versões durante a janela de depreciação (mínimo 90 dias para API pública e MCP; 30 dias para eventos internos).
3. Cabeçalhos `Deprecation` e `Sunset` (RFC 9745 / RFC 8594) na versão antiga; métrica de uso por versão.
4. Remoção só quando o uso da versão antiga for zero por 14 dias.

## 3. Verificações automáticas

| Verificação | Ferramenta | Bloqueia PR? |
|---|---|---|
| Lint de estilo | Redocly CLI (regras em `redocly.yaml`), Spectral para AsyncAPI | Sim |
| Quebra de OpenAPI | `oasdiff breaking --fail-on ERR` | Sim, salvo label `breaking-aprovado` + ADR |
| Quebra de AsyncAPI | `asyncapi diff --type breaking` | Sim |
| Consumidor × provedor | Pact Broker (*self-hosted* ou PactFlow) com `can-i-deploy` | Sim, antes de promover para produção |
| Implementação × contrato | Schemathesis (API), validação de mensagem em teste de integração | Sim |

## 4. Versionamento de artefatos

- Contratos: SemVer em `info.version`; *changelog* gerado.
- Pacotes gerados (`@esquadro/contracts`, `esquadro-contracts` Python) seguem a versão do contrato.
- Core: `CORE_VERSION` exposto pela API; o front compara e avisa se precisar recarregar.
- Esquemas de banco: migrações *expand → migrate → contract* (nunca remover coluna no mesmo deploy que para de usá-la).
