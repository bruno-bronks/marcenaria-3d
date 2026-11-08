# Convenções de engenharia

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | Governança (transversal) |

## 1. Unidades e eixos (herdado do protótipo — inegociável)

- **Medidas internas sempre em milímetros inteiros** (`L`, `W`, `t`, `x`, `y`, `z`). A cena 3D usa **metros** (÷ 1000) e só a camada `viewer` converte.
- **Eixos:** X = largura, Y = altura, Z = profundidade (0 = parede, `d` = frente).
- **Rotação** do módulo em graus, apenas `0 | 90 | 180 | 270`.
- **Fita:** `edges = [C1, C2, L1, L2]`, cada item `0 | 1`; C1 = borda frontal.
- **Dinheiro:** em centavos inteiros (`int64`) nos serviços e contratos; formatação BRL só na apresentação. O protótipo usa `number` em reais — a migração converte na borda.
- **Datas:** ISO 8601 em UTC nos contratos; fuso `America/Sao_Paulo` apenas na UI.

## 2. Identificadores

| Artefato | Formato | Exemplo |
|---|---|---|
| Requisito funcional | `RF-NNN` | `RF-031` |
| Requisito não funcional | `RNF-NNN` | `RNF-004` |
| Especificação | `SPEC-NNN` | `SPEC-002` |
| Esquema Z | `Z-Nome` | `Z-PlanoDeCorte` |
| Decisão | `ADR-NNNN` | `ADR-0004` |
| Teste rastreável | `T-SPEC-NNN-NN` | `T-SPEC-002-03` |
| Entidades | UUID v7 (ordenável por tempo) | `0192f4e2-…` |
| Peça no projeto | `P` + sequência | `P17` |
| Evento | `esquadro.<contexto>.<entidade>.<fato-no-passado>.v<N>` | `esquadro.engenharia.corte.calculado.v1` |

## 3. Repositórios

- `esquadro` — **monorepo** de aplicação (pnpm workspaces + Turborepo para TS; `uv` para Python).
- `esquadro-deploy` — manifests GitOps (Helm/Kustomize). Só o pipeline e o time de plataforma escrevem.

```
esquadro/
  apps/web/                 front Vite + TS (core/ viewer/ ui/ exports/)
  apps/bff/                 gateway/BFF (TS)
  services/projeto/         TS
  services/engenharia/      TS (usa @esquadro/core)
  services/catalogo/        TS
  services/comercial/       TS
  services/producao/        TS
  services/ia/              Python (FastAPI + LangGraph)
  packages/core/            @esquadro/core — domínio puro
  packages/contracts/       tipos gerados de OpenAPI/AsyncAPI
  packages/otel/            bootstrap OpenTelemetry compartilhado
  contracts/                -> espelha docs/contracts (fonte da verdade)
  docs/                     este conjunto de especificações
```

## 4. Git

- **Trunk-based**: `main` sempre implantável; branches curtos (`feat/`, `fix/`, `chore/`, `spike/`), vida máxima de 2 dias.
- **Conventional Commits** com escopo e ID: `feat(corte): respeita veio em chapa amadeirada [SPEC-002]`.
- **SemVer** por pacote/serviço, gerado por Changesets (TS) e `python-semantic-release` (IA).
- PR exige 1 revisão + pipeline verde. Commits assinados (SSH/Gitsign).

## 5. Código

- TypeScript `strict: true`, `noUncheckedIndexedAccess: true`, ESLint + Prettier, sem `any` sem comentário de justificativa.
- Python 3.12+, `ruff` + `mypy --strict`, Pydantic v2.
- Arquitetura hexagonal em todo serviço: `domain/`, `application/`, `adapters/in/`, `adapters/out/`. O domínio não importa framework.
- Idioma: **identificadores de domínio em português** (iguais ao glossário: `peca`, `chapa`, `fita`); termos técnicos genéricos em inglês (`repository`, `handler`). Textos de UI em pt-BR.

## 6. Documentação

- Todo documento começa com a tabela de cabeçalho (Status, Fase, Entradas, Saídas, Critério de saída).
- Diagramas em Mermaid dentro do próprio `.md` (versionáveis e revisáveis em diff).
- Status possíveis: `Rascunho` → `Em revisão` → `Aprovado` → `Substituído por <link>`.
