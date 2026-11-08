# Relatório da Fase F0 — Caracterização e extração do core

| Campo | Valor |
|---|---|
| Status | Concluída (2026-11-08) |
| Fase | F0 do [roadmap](roadmap-fases.md) |
| Entradas | [esquadro.html](../../esquadro.html) (SHA-256 no [manifesto](../../packages/core/test/caracterizacao/manifesto.json)), SPEC-001/002/003, Notação Z |
| Saídas | [`packages/core`](../../packages/core/README.md), [`tools/caracterizacao`](../../tools/caracterizacao/extrair.mjs), golden files, SPECs v1.1 |
| Critério de saída | Golden 100 % idênticos; propriedades verdes; core sem DOM; cobertura ≥ 95 %; mutation ≥ 70 % |

## 1. O que foi entregue

- **Monorepo** pnpm (`package.json`, `pnpm-workspace.yaml`) com o primeiro pacote, `@esquadro/core`. Ele é TypeScript `strict` e não tem dependências de runtime.
- **Extrator de caracterização**: executa o código original do protótipo sem modificação, num sandbox sem DOM. O resultado são os golden files de 21 projetos, 24 casos de furação, 136 preços e as tabelas de padrões.
- **Core extraído**: módulos, peças (Composite com 5 geradores parciais), ferragens, plano de corte (Strategy), validadores, orçamento com centavos half-even e rateio exato, e hash canônico SHA-256 em TS puro.
- **Testes** (escritos antes do código; a execução vermelha foi registrada antes da implementação): exemplos `T-SPEC-*`, caracterização, propriedades Z1–Z19, pureza, unidades.

## 2. Resultado dos gates

| Gate | Limite | Resultado |
|---|---|---|
| Caracterização bit a bit (estratégia legada) | 21/21 | ✅ 21/21 idênticos (peças, ferragens, chapas, custos, rateio) |
| Testes | 100 % verdes | ✅ 317 testes no core (+ 9 no `projeto-svc` da F1) |
| Propriedades Z (fast-check) | sem contraexemplo | ✅ 500 casos/propriedade no PR; 10 000 no modo noturno (`FC_RUNS`) |
| Cobertura | linhas ≥ 95 %, ramos ≥ 90 % | ✅ 100 % linhas e funções, 97,6 % ramos |
| Mutation score (Stryker) | ≥ 70 % (meta 80 %) | ✅ **89,33 %** (1324 mortos, 49 por timeout, 159 sobreviventes) |
| Typecheck (`tsc --strict`) | 0 erro | ✅ |
| Pureza (sem DOM, I/O, relógio, aleatoriedade, dependências) | 0 violação | ✅ |

## 3. Achados — o protótipo e as specs estavam errados em pontos importantes

| # | Achado | Como foi encontrado | Impacto | Tratamento |
|---|---|---|---|---|
| A1 | **Peças encostadas sem kerf** no plano de corte (violação de Z11) — inclusive no projeto demo *Cozinha — exemplo* e em 5 dos 16 projetos com kerf > 0 | Teste de propriedade de Z11 (contraexemplo reduzido pelo fast-check) | **Produção**: na serra, uma peça sai até `kerf` mm (3–5 mm) menor | Nova regra SPEC-002 **R13**; `maxRectsBSSF` corrigida (padrão) e `maxRectsBSSFLegado` fiel só para teste. Nos 16 projetos sem o defeito, o resultado das duas é idêntico, o que prova que a correção é cirúrgica |
| A2 | Com rotação livre, a heurística BSSF usa **2 chapas** para 4 quartos de chapa (ótimo = 1) | Exemplo T-SPEC-002-03 falhou | Desperdício; minha SPEC v1.0 afirmava 1 chapa | Exemplo corrigido (com veio) + T-SPEC-002-07 como referência da estratégia otimizada (RF-025, Fase F4) |
| A3 | `chapaPreco` **escala** o preço pela espessura quando ela não está cadastrada (`preço[k] × t ÷ k`) | Golden de preços | A SPEC-003 v1.0 dizia "usa a mais próxima" | SPEC-003 R1 corrigida |
| A4 | Faltavam pré-condições: gaveta em caixa com menos de 276 mm de profundidade (corrediça sai pelo fundo), porta com menos de 200 mm (canecos fora da porta), zona interna sem altura | Testes de propriedade de contenção e de furação | Peças geometricamente impossíveis | Limites da SPEC-001 §3 completados; `validarModulo` |
| A5 | O protótipo **muta** entradas (`fixProject`, `computeAll` grava `code` nas peças, `delete extra.ops`) | Teste de determinismo / não mutação | Efeitos colaterais difíceis de rastrear | Core puro: nenhuma função muta a entrada |

## 4. Decisões tomadas na fase

- **Caracterização sem navegador**: em vez de Playwright, as funções são extraídas do HTML pelo nome e executadas sem alteração. O resultado é equivalente, mais rápido e sem dependências (registrado em [tdd-estrategia §2](../09-qualidade/tdd-estrategia.md)).
- **Dinheiro**: os valores em reais (`number`) são mantidos idênticos ao protótipo para provar a extração. Centavos inteiros (half-even) e rateio exato (BigInt, Z19) ficam na borda (`ResultadoProjeto.centavos`). A troca para `decimal.js` fica para quando o orçamento for redesenhado, com golden novo aprovado.
- **Zod adiado**: a validação de módulo é manual (`validarModulo`) para manter o core sem dependências nesta fase. O schema Zod entra junto com a geração de tipos a partir do OpenAPI (Fase F1/F2).
- **Sistema 32 (SPEC-001 R15)**: não implementado na F0, que congela o comportamento existente. Entra como mudança de comportamento na F4.

## 5. Mutation testing

Execução completa em 23 min 37 s (`FC_RUNS=100`), 1537 mutantes. **Score final: 89,33 %** (gate de 70 % e meta de 80 % atingidos).

| Arquivo | Score | Leitura |
|---|---|---|
| `pecas/gerador.ts`, `pecas/furacao.ts` | 100 % | Geração de peças totalmente protegida (caracterização + propriedades) |
| `projeto/consolidar.ts` | 96,2 % | Orçamento e agrupamento bem protegidos |
| `modulo/tipos-modulo.ts`, `catalogo/precos.ts`, `corte/maxrects-bssf.ts`, `pecas/geometria.ts`, `orcamento/preco.ts`, `ferragens/calcular.ts` | 91–97 % | Bom |
| `util/hash.ts` | 88,2 % | Sobreviventes em ramos de UTF-8 (pares substitutos) |
| `modulo/validar.ts` | 78,1 % | Mensagens e limites exatos pouco verificados → reforçar com testes de borda (valor no limite ± 1) |
| `modulo/fabrica.ts` | 74,1 % | Valores padrão de `normalizarProjeto` (ambiente/cliente) pouco verificados |
| `corte/validador.ts` | 70,2 % | Textos de mensagem e o ramo "peça estranha" sem asserção — **prioridade**, porque o validador vigia a estratégia otimizada |

Ação registrada no backlog (débito técnico, F1): elevar `validador.ts`, `fabrica.ts` e `validar.ts` para ≥ 85 % com testes de borda. O relatório HTML fica em `packages/core/reports/mutation/index.html`.

## 6. Próximo passo — Fase F1 (plataforma e pipeline)

1. `git init` + repositório remoto, com proteção de branch e Conventional Commits.
2. CI no GitHub Actions rodando os gates desta fase: testes, cobertura, mutação, typecheck e lint dos contratos.
3. Provisionar as VPS Hostinger (staging e produção) com k3s, Argo CD e backup externo. Ensaiar a primeira restauração.
4. Serviço "esqueleto" atravessando o pipeline completo até produção.
