# ADR-0005 — Núcleo de cálculo `@esquadro/core` compartilhado

- Status: Aceito
- Data: 2026-11-08
- Requisitos: RF-013, RF-080, RNF-002, RNF-013

## Contexto e problema
`buildParts`, `hardwareFor`, `packSheets` e `computeAll` estão misturados com DOM e Three.js em `esquadro.html`. O editor precisa calcular offline e o servidor precisa ser a fonte da verdade.

## Decisão
Extrair um pacote TypeScript **puro** `packages/core`:
- sem DOM, sem I/O, sem `Date.now()`, sem `Math.random()` (aleatoriedade só com semente injetada);
- entradas e saídas validadas por Zod e tipadas pelos mesmos tipos dos contratos;
- dinheiro em `decimal.js`, medidas em inteiros;
- importado por `apps/web` e `engenharia-svc`.

A extração é precedida por **testes de caracterização** que congelam o comportamento do protótipo (Fase 0 do [roadmap](../../14-roadmap/roadmap-fases.md)).

## Consequências
- (+) Determinismo comprovável (RNF-013); offline real; testes rápidos.
- (−) Mudança de cálculo exige nova versão do core e atualização coordenada de front e serviço — mitigado: o servidor informa `coreVersion` e o front avisa quando estiver desatualizado.

## Confirmação
`dependency-cruiser`: `packages/core` só pode importar `zod` e `decimal.js`. ESLint proíbe `Date`, `Math.random`, `fetch`, `window` e `document` no pacote. Mutation score ≥ 70 %.
