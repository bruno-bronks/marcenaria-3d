---
name: roteador-modelos
description: Roteador inteligente de modelos do Claude para o repositório Esquadro 3D. Classifica cada tarefa em simples, média ou complexa (texto do pedido + raio de impacto no grafo de código do graphify + pisos de risco) e delega ao agente certo — executor-simples (Haiku), executor-medio (Sonnet) ou executor-complexo (Opus) —, escalando se o executor pedir. Use SEMPRE que for delegar uma tarefa de código neste repositório, ou quando o usuário disser "roteie", "qual modelo usar", "use o modelo certo", "/roteador-modelos".
---

# Roteador de modelos

Objetivo: usar o modelo mais barato e rápido que resolve a tarefa **com segurança** — Haiku para o simples, Sonnet para o médio, Opus para o complexo — sem perder qualidade em temas de risco.

## 1. Garanta um grafo atualizado (graphify)

O raio de impacto vem do grafo de código gerado pelo graphify em `graphify-out/graph.json` (não versionado).

- Se não existir, ou se o classificador avisar que está defasado, gere de novo só a parte de **código** (AST, sem LLM, sem custo de tokens):
  ```bash
  graphify update .
  ```
  No Windows o executável fica em `~/.local/bin/graphify.exe` (fora do PATH do Git Bash): `~/.local/bin/graphify.exe update .`.
  Sem o graphify instalado, use a skill `graphify` (`/graphify . --no-viz --directed`), que instala e constrói o grafo.
  O grafo precisa ser **dirigido** (`directed: true` no JSON): é a direção "quem importa quem" que mede o impacto. O `update` preserva a direção do grafo existente.
- Sem grafo o roteador ainda funciona, só pelo texto (e avisa).

## 2. Classifique

```bash
node .claude/skills/roteador-modelos/classificar.mjs --tarefa "<pedido em uma ou duas frases>" [--arquivos caminho/a.ts,caminho/b.ts] --json
```

- Passe `--arquivos` quando já souber quais arquivos a tarefa toca (é mais preciso que a inferência pelo texto).
- Saída: `nivel` (simples | medio | complexo), `agente`, `modelo`, `pontos`, `motivos` (cada ponto explicado), `arquivos`, `impacto` (dependentes e comunidades no grafo).

Como decide:

| Sinal | Efeito |
|---|---|
| Pedido de ajuste pequeno (texto, rótulo, acentuação, renomear, digest) | puxa para baixo |
| Implementação (adicionar, rota, teste, validação, filtro, importação) | +1 a +3 |
| Tema complexo (migração, sincronização, concorrência, idempotência, RLS, LGPD, XSS/SSRF…) | +3 a +6 |
| Pede decisão/investigação (decidir, estratégia, ADR, causa raiz) | +3 |
| Número de arquivos | +1 / +2 / +4 |
| Arquivos que dependem dos alterados no grafo (até 2 níveis) | +1 / +2 / +4; ≥ 6 comunidades +1 |
| **Pisos de risco** | `packages/identidade`, login do BFF, migrações, `.github/workflows`, `infra/`, sincronização → **complexo**; `deploy/`, Dockerfile, dependências, contrato → **médio**; pedido sobre segurança/token/senha → **complexo** |

Pontos ≤ 0 → simples · 1–4 → médio · ≥ 5 → complexo; depois aplica os pisos (nunca rebaixa).

## 3. Delegue

Chame o **Agent** com `subagent_type` = o `agente` retornado e um prompt **autocontido**: objetivo, arquivos, critérios de aceite, testes esperados e restrições. O subagente não vê esta conversa.

Faça você mesmo, sem delegar, quando a tarefa for trivial demais para justificar o custo de contexto de um subagente (uma linha óbvia que você já sabe onde fica) — o roteador serve para escolher o modelo, não para criar trabalho.

## 4. Escale quando pedirem

Se a resposta começar com `ESCALAR:`, suba um nível (`node .claude/skills/roteador-modelos/classificar.mjs --escalar <nivel>`) e delegue de novo, incluindo no prompt o motivo e o que o executor anterior descobriu. Do complexo não há para onde subir: assuma você e explique ao usuário.

## 5. Revise antes de entregar

O executor não faz commit. Você confere o diff, roda as suítes afetadas e só então faz commit e conta ao usuário — dizendo qual modelo executou e por quê (os `motivos`).

## Manutenção
- Regras e pesos: `roteador.mjs` (função pura). Testes: `node --test .claude/skills/roteador-modelos/roteador.test.mjs` (rodam no CI).
- Ao ajustar pesos, rode a calibração com pedidos reais e registre o motivo no commit.
