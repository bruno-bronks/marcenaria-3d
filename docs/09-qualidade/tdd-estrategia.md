# Estratégia de testes e TDD

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 09 — TDD |
| Entradas | [SPECs](../02-spec-driven/sdd-metodo.md#6-índice-das-specs) (exemplos `T-SPEC-*`), [Notação Z](../03-notacao-z/especificacao-formal.md#8-mapeamento-z--testes-de-propriedade), [contratos](../07-contratos/openapi-guia.md), [BDD](../01-requisitos/casos-de-uso-e-bdd.md) |
| Saídas | Suítes de teste no monorepo; [quality-gates.md](quality-gates.md) |
| Critério de saída | Todo `T-SPEC-*` implementado; commit de teste vermelho antes do código em cada PR |

## 1. Ciclo obrigatório

```mermaid
flowchart LR
  E[Exemplo da SPEC<br/>T-SPEC-NNN-NN] --> R[🔴 Teste falhando<br/>commit 'test:']
  R --> G[🟢 Código mínimo<br/>commit 'feat:']
  G --> F[🔵 Refatorar<br/>commit 'refactor:']
  F --> P[Propriedade Z<br/>passa?]
  P -->|não| R
  P -->|sim| M[Mutation ≥ limite?]
  M -->|não| R
  M -->|sim| PR[PR]
```

- O PR mostra o commit `test:` vermelho antes do `feat:` (verificado por revisão; o job `tdd-evidence` aceita a ordem como evidência).
- Nome do teste contém o ID: `it("T-SPEC-002-03: 4 peças de 1/4 de chapa ocupam 100 %")`.

## 2. Fase 0 — testes de caracterização do protótipo (antes de qualquer refatoração)

O protótipo é a especificação executável atual. Antes de extrair o core:

1. O script [`tools/caracterizacao/extrair.mjs`](../../tools/caracterizacao/extrair.mjs) lê o `<script>` de `esquadro.html`, isola **pelo nome** as declarações de domínio (`TYPES`, `DEF_SETTINGS`, `CATALOG_BASE`, `chapaPreco`, `newModule`, `demoProject`, `hingeHoles`, `buildParts`, `hardwareFor`, `packSheets`, `computeAll`, `fixProject` e utilitários) e as executa num sandbox sem DOM, com IDs determinísticos e catálogo customizado vazio. Assim o código original roda **sem modificação** e sem precisar de navegador. São 21 projetos: o `demoProject()`, 17 gerados com semente fixa e 3 casos de borda. O manifesto registra o SHA-256 do protótipo usado. *(A v1.0 previa Playwright; a extração direta é equivalente, mais rápida e não depende de browser.)*
2. Saídas gravadas como **golden files** em `packages/core/test/caracterizacao/*.golden.json`.
3. O core extraído precisa reproduzir os golden files **byte a byte** (JSON canônico). Diferenças intencionais (ex.: centavos inteiros) são normalizadas por um adaptador de comparação documentado.
4. Só então refatorações (Composite em `gerarPecas`, centavos, Sistema 32) entram — cada uma atualiza o golden com PR explícito.

## 3. Pirâmide

| Nível | Ferramentas | Escopo | Volume | Tempo |
|---|---|---|---|---|
| Unidade | Vitest / pytest | domínio, casos de uso com portas falsas | milhares | < 60 s |
| Propriedade | fast-check / Hypothesis | invariantes Z | 500 casos no PR, 10 000 à noite | < 2 min |
| Caracterização | Vitest + golden | core vs. protótipo | 21 projetos | < 10 s |
| Integração | Testcontainers (Postgres, NATS, Valkey, MinIO) | adaptadores, RLS, outbox | centenas | < 5 min |
| Contrato | Pact (HTTP e mensagens), Schemathesis | consumidor × provedor; API × OpenAPI | por interação | < 3 min |
| Aceitação | playwright-bdd / Cucumber / pytest-bdd | cenários Gherkin | dezenas | < 8 min |
| E2E | Playwright (Chromium, Firefox, WebKit) | jornadas críticas no ambiente efêmero | ~15 | < 10 min |
| Visual | Playwright screenshots + `pixelmatch` | cena 3D, SVG do corte, PDF da proposta | ~30 | < 3 min |
| Desempenho | Vitest bench, k6 | RNF-001…004 | — | noturno |
| Avaliação de IA | DeepEval/Ragas | [ia-agentes §8](../08-microservicos/ia-agentes.md#8-avaliação-gate-de-qualidade-da-ia) | ~115 | noturno + quando muda prompt |
| Caos | Chaos Mesh (staging) | derrubar ia-svc, NATS, conector | mensal | — |

## 4. Testes por camada (o que cada uma garante)

- **`@esquadro/core`**: exemplos das SPECs 001–003, propriedades Z1–Z19, determinismo (hash idêntico em Node e navegador), *benchmarks*.
- **Serviços TS**: casos de uso com portas falsas (*in-memory*); adaptadores com Testcontainers; RLS com dois tenants; outbox com NATS derrubado; idempotência com mensagem duplicada.
- **ia-svc**: nós do grafo com modelo falso (respostas gravadas); validação de schema; guardrails; evals com modelo real só em job dedicado (custo controlado).
- **Front**: componentes com Vitest + Testing Library; store/op-log (Command, undo/redo); E2E das jornadas UC-01…UC-06; offline (rede desligada); acessibilidade (axe).

## 5. Dados de teste

- *Builders* tipados (`umModulo().balcao().comLargura(900).build()`) no pacote `@esquadro/testkit`.
- Arbitrários fast-check espelhando os limites da SPEC-001 §3 (incluindo bordas: `w = 150`, `drawers = 8`).
- Nenhum dado pessoal real; projetos de referência anonimizados.

## 6. Mutation testing

- **Stryker** no `@esquadro/core` (limite 70 %, meta 80 %) e nos domínios de `comercial-svc` (máquina de status e orçamento).
- **mutmut** no domínio do `ia-svc` (guardrails e montagem de contexto).
- Execução incremental no PR (só arquivos alterados) e completa à noite.
