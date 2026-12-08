# Esquadro 3D — instruções para o Claude Code

Configurador 3D de móveis planejados. Monorepo pnpm 10 (Node 22): `packages/core` (engenharia pura), `packages/editor-estado`, `packages/identidade` (JWT/papéis), `services/{projeto-svc,producao-svc,bff}`, `apps/web` (Svelte 5). Produção: k3s + Argo CD numa VPS compartilhada.

## Fluxo obrigatório
SPEC (`docs/02-spec-driven/specs/`) → Notação Z quando houver invariante → ADR (`docs/04-arquitetura/adr/`) → contrato (`docs/contracts/`) → testes → código → SAST/quality gates → CI/CD → GitOps. Não pular para a implementação.

## Roteamento de modelos
Para delegar tarefas de código, use a skill **roteador-modelos** (`.claude/skills/roteador-modelos/`). Ela classifica o pedido pelo texto, pelo raio de impacto no grafo do graphify e por pisos de risco, e escolhe o agente:

| Nível | Agente | Modelo |
|---|---|---|
| simples | `executor-simples` | Haiku |
| médio | `executor-medio` | Sonnet |
| complexo | `executor-complexo` | Opus |

Interface, usabilidade e responsividade em `apps/web` vão para o agente **`designer-ux`** (Opus), com a skill **ux-esquadro** (`.claude/skills/ux-esquadro/`). O Bronks pediu esse agente em 2026-12-07.

O usuário autorizou o uso desses subagentes para executar tarefas classificadas pelo roteador. Quem chama sempre revisa o diff, roda as suítes e faz o commit; os executores não fazem commit, deploy nem acessam a VPS.

## Comandos
- pnpm: `npx -y pnpm@10.34.8 …` (o pnpm não está no PATH). Suíte: `-r typecheck`, `-r test`; editor: `--filter @esquadro/web test:e2e`.
- Grafo de código: `~/.local/bin/graphify.exe update .` (sem LLM).
- Contratos (OpenAPI + AsyncAPI, ferramentas fixadas no lockfile): `npx -y pnpm@10.34.8 --filter @esquadro/contratos validar`.

## Regras fixas
- Português do Brasil com acentuação correta em todo texto visível e nos documentos.
- Nunca pedir, ler ou imprimir segredos. Mudanças de sistema na VPS compartilhada são feitas pelo dono da VPS, com o comando entregue pronto.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
