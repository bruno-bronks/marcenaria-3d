# ADR-0006a — UI do editor em Svelte 5

- Status: Aceito
- Data: 2026-11-09
- Complementa: [ADR-0006](ADR-0006-frontend-vite-three.md) (que deixou a escolha Lit × Svelte em aberto)
- Requisitos: RNF-002, RNF-003, RNF-050, RNF-053

## Contexto e problema
O editor tem muitos painéis com estado derivado do mesmo projeto: lista de módulos, inspetor, peças, orçamento, plano de corte. Tudo precisa recalcular quando um parâmetro muda, sem travar a cena 3D. O ADR-0006 previa um *spike* comparando Lit e Svelte 5 por tamanho de bundle, acessibilidade e ergonomia.

## Critérios e avaliação

| Critério | Lit 3 | Svelte 5 |
|---|---|---|
| Runtime no bundle | ~6 kB + Web Components | compilado; runtime ~3–10 kB conforme o uso |
| Estado derivado entre muitos painéis | manual (controllers/signals externos) | nativo (`$state`, `$derived`), granular |
| Acessibilidade | sem verificação em build | **avisos de a11y no compilador** (rótulos, papéis, foco) |
| Testes de componente | Web Test Runner | Vitest + Testing Library (mesma ferramenta do resto do monorepo) |
| Integração com Three.js | igual (o viewer é TS puro, fora do framework) | igual |
| Maturidade das versões | 3.3.3 (05/2026) | 5.57.3 (10/2026), plugin Vite 7.3.1 |

## Decisão
**Svelte 5** com Vite 8 e Vitest 4. O viewer (`apps/web/src/viewer`) e o estado (`@esquadro/editor-estado`) são **TypeScript puro**, independentes do framework, então a troca futura de UI não afeta cálculo nem cena.

## Consequências
- (+) Estado reativo com pouco código; avisos de acessibilidade no build reforçam o RNF-050.
- (+) Uma só ferramenta de teste em todo o front.
- (−) Componentes Svelte não são reutilizáveis fora do Svelte (aceito: não há outro consumidor).

## Confirmação
`svelte-check` sem erros e sem avisos de a11y no CI; teste que garante que `@esquadro/editor-estado` não importa `svelte` nem `three`.
