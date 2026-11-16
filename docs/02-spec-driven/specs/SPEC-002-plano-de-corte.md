# SPEC-002 — Plano de corte

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.3) |
| Requisitos | RF-020…RF-026, RNF-001, RNF-002, RNF-013 |
| Contexto | Engenharia |
| Serviço | `@esquadro/core` (as duas estratégias; roda no Web Worker do editor e nos serviços — [ADR-0022](../../04-arquitetura/adr/ADR-0022-corte-otimizado-no-core.md)) |
| Fonte no protótipo | `packSheets`, trecho de agrupamento em `computeAll`, `sheetSvg`, `renderCorte` |

## 1. Objetivo
Distribuir as peças de cada grupo material + espessura no menor número de chapas, respeitando refilo, kerf e veio, sem nunca sobrepor peças nem perder uma peça em silêncio.

## 2. Escopo
**Dentro:** agrupamento, área útil, empacotamento 2D guilhotinável ou não, veio, sobras, aproveitamento, desenho 2D.
**Fora:** sequência de corte da seccionadora (fase futura), otimização entre projetos (lote de produção — fase futura).

## 3. Modelo de dados

```ts
interface ConfigChapa { sheetL: Mm; sheetW: Mm; trim: Mm; kerf: Mm }   // padrão 2750, 1850, 10, 4
interface PecaCorte   { L: Mm; W: Mm; canRot: boolean; part: Peca }
interface Colocacao   { x: Mm; y: Mm; w: Mm; h: Mm; rot: boolean; p: PecaCorte } // w,h já incluem kerf
interface Chapa       { used: Colocacao[]; free: Retangulo[]; area: number }    // area = Σ L·W (mm²)
interface ResultadoCorte { sheets: Chapa[]; over: PecaCorte[]; referencia?: { estrategia: string; chapas: number; area: number } }
type NomeEstrategia = "rapida" | "otimizada-v1";   // settings.corte do projeto (R14)
```

## 4. Regras

- **R1 — Agrupamento.** Grupo = `(peca.mat, peca.t)`. Cada grupo é empacotado de forma independente.
- **R2 — Área útil.** `SW = sheetL − 2·trim`, `SH = sheetW − 2·trim`. Coordenadas de colocação são relativas à área útil; desenho e DXF somam `trim`.
- **R3 — Rotação.** `canRot = !(item.tex === "madeira" && peca.grain)`. Sem rotação, a peça é colocada com `L` no eixo de `sheetL` (sentido do veio da chapa).
- **R4 — Kerf.** Cada peça ocupa `(L + kerf) × (W + kerf)` na chapa. A borda da área útil não exige kerf extra (o refilo cobre).
- **R5 — Ordem (estratégia rápida).** Peças ordenadas por área decrescente, empate por `L` decrescente.
- **R6 — Heurística (estratégia rápida).** MaxRects com *Best Short Side Fit*: entre todos os retângulos livres onde a peça cabe (nas orientações permitidas), escolhe o de menor sobra do lado menor; empate pelo menor lado maior. Após colocar, recorta os livres e remove os contidos em outros.
- **R7 — Nova chapa.** Se a peça não cabe em nenhuma chapa aberta, abre uma nova. Se não cabe nem numa chapa vazia → vai para `over`.
- **R8 — Sobras (`over`).** `over ≠ ∅` é **erro bloqueante** para exportações de produção (SPEC-005) e aparece na UI com medida da peça e da área útil.
- **R9 — Aproveitamento.** `aprov(chapa) = area / (SW·SH)`, exibido em % inteiro.
- **R10 — Estratégia otimizada `otimizada-v1`** (RF-025; revista na v1.2). Executa 6 ordenações (área, perímetro, lado maior e lado menor decrescentes, mais 2 embaralhamentos) × 4 heurísticas MaxRects (BSSF, BLSF, BAF e Bottom-Left), sempre com R13; depois, uma busca local com **número fixo de passos**: retira as peças da última chapa e tenta reencaixá-las nas anteriores em ordens diferentes. Escolhe por (1) menos chapas, (2) menor área ocupada na última chapa, (3) a primeira tentativa na ordem fixa. Os embaralhamentos usam um gerador pseudoaleatório puro com **semente = hash canônico das peças do grupo** e da configuração. **O limite é por número de tentativas, nunca por tempo**: parar por relógio faria o navegador e o servidor darem cortes diferentes para a mesma entrada (RNF-013). O tempo é meta de desempenho (§8), não regra.
- **R11 — Nunca piorar.** A otimizada inclui a rápida entre as tentativas e só devolve outra se for melhor no critério da R10; e o resultado escolhido passa pelo validador de Z7–Z14 — se falhar (defeito), devolve a rápida.
- **R14 — Escolha por projeto** (v1.2). `settings.corte ∈ {"rapida", "otimizada-v1"}`; ausente ou desconhecido = `rapida`. Projetos novos criados no editor nascem com `otimizada-v1`. O orçamento congelado e a ordem de produção guardam o campo junto com os demais parâmetros de corte, então recalcular reproduz exatamente o mesmo plano ([SPEC-003](SPEC-003-orcamento-custos.md) R13).
- **R15 — Versão congelada** (v1.2). O comportamento de uma estratégia nomeada nunca muda depois de publicada: qualquer melhoria vira um nome novo (`otimizada-v2`). Mudar `otimizada-v1` é *breaking change* e quebraria a verificação de orçamentos emitidos.
- **R16 — Comparação** (v1.2). Com `otimizada-v1`, o resultado de cada grupo traz `referencia = { estrategia: "rapida", chapas, area }`, e o editor mostra o ganho em chapas e em aproveitamento.
- **R13 — Kerf entre peças** (adicionada na Fase F0). Uma peça só é colocada num retângulo livre se, além da própria medida, sobrar o kerf até o vizinho; a exigência é dispensada apenas no lado em que o retângulo encosta na borda da área útil. **O protótipo não fazia isso** e podia encostar duas peças sem o corte entre elas (violação de Z11, inclusive no projeto demo "Cozinha — exemplo"): na serra, uma das peças sairia até `kerf` mm menor. A estratégia `maxRectsBSSF` do core aplica R13; `maxRectsBSSFLegado` reproduz o protótipo só para caracterização. Nos projetos de referência sem o defeito, o resultado das duas é idêntico.
- **R12 — Retalhos** (RF-026; detalhada na v1.3). Na **última chapa de cada grupo**, as sobras com os dois lados ≥ `RETALHO_MINIMO` (300 mm) viram retalho reutilizável. Como os retângulos livres do MaxRects se sobrepõem, a escolha é gulosa e determinística: pega o livre de maior área (empate: menor `y`, depois menor `x`), retira dele e dos demais a área escolhida **mais o kerf** (é preciso um corte para separá-lo) e repete até não sobrar livre ≥ 300 × 300. Coordenadas na área útil, como as colocações; `w` fica no sentido do comprimento da chapa (veio, R3). O retalho não muda preço nem número de chapas; aparece no plano de corte do editor e na camada `RETALHO` do DXF ([SPEC-005](SPEC-005-exportacoes-producao.md) §4). Estoque de retalhos entre projetos é fase futura.

## 5. Operações

| Operação | Entrada | Saída | Onde |
|---|---|---|---|
| `empacotar(pecas, cfg)` | `PecaCorte[]`, `ConfigChapa` | `ResultadoCorte` | core |
| `estrategiaPorNome(nome)` | `settings.corte` | `EstrategiaCorte` (`rapida` se desconhecido) | core |
| `consolidar(projeto)` | Projeto | plano por grupo, com a estratégia de `settings.corte` | core (editor e serviços) |

## 6. Erros

| Código | Condição |
|---|---|
| `CORTE_PECA_NAO_CABE` | Peça em `over` (aviso no plano; bloqueio na exportação) |
| `CORTE_CONFIG_INVALIDA` | `trim·2 ≥ sheetW`, `kerf < 0`, `kerf > 10` |

## 7. Exemplos

| ID | Entrada | Esperado |
|---|---|---|
| T-SPEC-002-01 | 1 peça 2730 × 1830, kerf 4, trim 10 | Cabe (área útil 2730 × 1830; kerf não exigido na borda) |
| T-SPEC-002-02 | 1 peça 3000 × 1000 | `over = [peça]`, `sheets = []` |
| T-SPEC-002-03 | 4 peças 1365 × 915 **com veio**, kerf 0 | 1 chapa, aproveitamento 100 % |
| T-SPEC-002-04 | Chapa 1120 × 520, trim 10 (útil 1100 × 500); peça L 400 × W 1000 | Madeira com veio: `over` (não pode girar). Lisa: cabe girada (`rot = true`) |
| T-SPEC-002-05 | Projeto demo | Mesmo número de chapas do protótipo por grupo (teste de caracterização) |
| T-SPEC-002-06 | Propriedades (fast-check, 10 000 casos) | Sem sobreposição; tudo dentro da área útil; colocadas + sobra = n; veio respeitado |
| T-SPEC-002-07 | 4 peças 1365 × 915 **sem veio**, kerf 0 | Estratégia rápida usa **2 chapas** (BSSF gira a 1ª peça: sobra 465 < 915). Ótimo = 1 → caso de referência para a estratégia otimizada (R10) |
| T-SPEC-002-08 | Contraexemplo do fast-check (30 peças, chapa 300 × 200, kerf 1) | Legado viola Z11; `maxRectsBSSF` não |
| T-SPEC-002-09 | T-SPEC-002-07 com `otimizada-v1` | 1 chapa; `referencia.chapas = 2` |
| T-SPEC-002-10 | Propriedades (fast-check) para cada heurística e para `otimizada-v1` | Z7–Z14; chapas(otimizada) ≤ chapas(rápida) (Z32) |
| T-SPEC-002-11 | Mesma entrada calculada no Node (servidor) e no Web Worker do navegador (E2E) | Mesmo plano, colocação por colocação (Z33) |
| T-SPEC-002-13 | Chapa útil 2730 × 1830, kerf 4, uma peça 1000 × 1830 | 1 retalho de 1726 × 1830 em x = 1004 |
| T-SPEC-002-14 | Propriedades (fast-check) | Z34: retalhos dentro da área útil, lados ≥ 300, disjuntos entre si e das peças, considerando kerf |
| T-SPEC-002-12 | Projeto sem `settings.corte` | Plano idêntico ao da v1.1 (orçamentos emitidos continuam conferindo) |

> Observação sobre T-SPEC-002-01: o protótipo soma kerf a toda peça (`w = pw + kerf`) e verifica `pw ≤ f.w` **antes** de somar kerf, então uma peça de exatamente o tamanho útil cabe. A regra R4 formaliza esse comportamento.

## 8. Qualidade
RNF-001 (servidor p95 < 2 s, 300 peças), RNF-002 (navegador; a otimizada roda no Web Worker, depois da rápida), RNF-013 (determinismo). Benchmark em `packages/core/bench/` com corpus de 20 projetos sintéticos gerados com semente fixa, mais projetos reais anonimizados quando houver ([F4-plano](../../14-roadmap/F4-plano.md) §4.1 define a métrica de ganho).

## 9. Observabilidade
Span `corte.calcular` com `corte.estrategia`, `corte.pecas`, `corte.chapas`, `corte.aproveitamento_medio`, `corte.duracao_ms`. Histograma `corte_aproveitamento_ratio` por estratégia (mede o objetivo de negócio "≥ 82 %").

## 10. Questões abertas
Nenhuma bloqueante. Futuro: corte guilhotinável obrigatório para seccionadora (ADR quando entrar).

## Histórico
- v1.3 (2026-11-14) — R12 detalhada (escolha gulosa determinística, kerf entre retalhos, só a última chapa), T-SPEC-002-13/14, Z34.
- v1.2 (2026-11-14) — Fase F4: R10 limitada por tentativas (não por tempo) para manter o determinismo entre navegador e servidor; R11 com validador; R14 escolha por projeto; R15 versão congelada; R16 comparação; `CORTE_TEMPO_EXCEDIDO` removido; T-SPEC-002-09…12.
- v1.1 (2026-11-08) — Fase F0: R13 (kerf entre peças) após violação de Z11 encontrada no protótipo; T-SPEC-002-03 corrigido (exige veio) e T-SPEC-002-07/08 adicionados.
- v1.0 (2026-11-08) — Especificação inicial.
