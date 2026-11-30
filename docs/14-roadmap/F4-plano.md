# Plano da Fase F4 — Produção avançada

| Campo | Valor |
|---|---|
| Status | Em execução — F4.1 a F4.3 no ar; F4.4 pronta (2026-11-16) |
| Fase | F4 do [roadmap](roadmap-fases.md) |
| Requisitos | RF-012 (completo), RF-025, RF-026, RF-055, RF-056 |
| Entradas | [SPEC-001](../02-spec-driven/specs/SPEC-001-modulo-parametrico.md) (R15), [SPEC-002](../02-spec-driven/specs/SPEC-002-plano-de-corte.md) (R10–R12), [SPEC-005](../02-spec-driven/specs/SPEC-005-exportacoes-producao.md) (§4, §7), [especificação formal](../03-notacao-z/especificacao-formal.md) §4 |
| Critério de saída | Corte otimizado nunca usa mais chapas que o rápido e atinge o mínimo teórico em ≥ 85 % dos grupos do corpus, com p95 ≤ 300 ms por projeto no navegador (aprovado em 2026-11-14, §4.4; o ganho em pp é medido e publicado, sem meta); arquivos CorteCloud, LeoPlan e DXF por peça aceitos pelos softwares de destino |

## 1. Decisões do produto (2026-11-14)

| Tema | Decisão | Consequência técnica |
|---|---|---|
| Onde roda o corte otimizado (RF-025) | **No navegador**, no Web Worker que já calcula o projeto | Sem `engenharia-svc`: a estratégia otimizada fica no `@esquadro/core` e o servidor (`producao-svc`, orçamentos congelados) recalcula com o mesmo código. ADR-0022 substitui a linha do `engenharia-svc` em [servicos.md](../08-microservicos/servicos.md). |
| Softwares de destino (RF-056) | **CorteCloud, LeoPlan e DXF por peça** | Três exportadores atrás da porta `ExportadorProducao` (Strategy), cada um com teste dourado. A aceitação real depende de importar os arquivos nos softwares (§3). |
| Corpus de medição | **20 projetos sintéticos com semente fixa + projetos reais do Bronks** quando houver | Gerador de corpus em `packages/core/bench/`; projetos reais entram como JSON exportado do editor, sem nome de cliente nem de projeto. Dados de outras empresas nunca entram. |
| Book técnico (RF-055) | **HTML para impressão** | Mantém o [ADR-0017](../04-arquitetura/adr/ADR-0017-producao-svc-exportacoes-sincronas.md): sem Chromium na VPS, geração síncrona, PDF pelo "Salvar como PDF" do navegador. |

## 2. Achados ao preparar o plano

| # | Achado | Tratamento |
|---|---|---|
| A1 | SPEC-002 R10 pede **limite de 1,5 s** e **semente determinística** ao mesmo tempo. Parar por tempo faz o resultado depender da velocidade da máquina: o navegador do marceneiro e o servidor dariam cortes (e preços) diferentes para o mesmo projeto. | R10 passa a limitar por **número de tentativas** fixo, não por tempo. O tempo vira só uma meta de desempenho (RNF-002), medida no benchmark. |
| A2 | `verificarOrcamento` recalcula o orçamento congelado com `consolidar`. Se a estratégia mudar de comportamento depois, orçamentos antigos deixariam de conferir. | A estratégia fica gravada no projeto (`settings.corte`) e tem **nome versionado** (`otimizada-v1`). Uma melhoria futura vira `otimizada-v2`; a v1 nunca muda. Projeto sem o campo = `rapida`, o que mantém todos os orçamentos já emitidos. |
| A3 | O tipo `Operacao` só descreve furos e rasgos na face. O minifix exige furo **no topo** (borda) da peça. | SPEC-001 ganha `face` na operação (`A`, `B`, `C1`, `C2`, `L1`, `L2`); ausente = `A`, então nada muda nas peças atuais. |
| A4 | O protótipo não tem Sistema 32 nem furação de minifix; ligar isso muda as peças de projetos existentes. | Campo `s32` por módulo: **ausente = desligado** (projetos e orçamentos atuais ficam iguais), módulos novos nascem com ele ligado. Mesmo princípio para o minifix detalhado. Os arquivos dourados de caracterização ficam como estão (o protótipo não fazia isso). |
| A5 | Um ganho médio de 5 pontos só acontece quando a otimizada **economiza chapas**; se as duas estratégias usam o mesmo número de chapas, o aproveitamento global é igual. | A métrica é definida antes do código (§4.1) e o resultado será relatado como medido, mesmo que não atinja a meta. |

## 3. Incrementos (cada um vai ao ar antes do próximo)

| Incremento | Entrega | RF | Depende do Bronks? |
|---|---|---|---|
| **F4.1 — Corte otimizado** | Estratégia `otimizada-v1` no core (ordenações × heurísticas × busca local, semente pelo hash do grupo, tentativas fixas, "nunca piorar"); escolha por projeto; o editor mostra o ganho em chapas e em aproveitamento; corpus e benchmark | 025 | Não (projetos reais são bem-vindos) |
| F4.2 — Retalhos | SPEC-002 R12: sobras ≥ 300 × 300 mm na última chapa de cada grupo aparecem no plano de corte do editor, na camada `RETALHO` do DXF e, na F4.6, no book. O CSV de 14 colunas continua só com peças. Estoque de retalhos entre projetos fica para depois (§6). | 026 | Não |
| F4.3 — Sistema 32 e minifix | SPEC-001 R15 (linhas Ø 5 mm, passo 32) e furação de minifix (Ø 15 na face e Ø 8 no topo da peça horizontal, Ø 5 na lateral); operações com `face`; DXF da chapa mostra só a face A | 012 | Confirmar as medidas do minifix usado na marcenaria (padrão Häfele 15 mm) |
| F4.4 — DXF por peça | Um DXF por peça com camadas por ferramenta e profundidade (`FURO_35_P13`, `FURO_5_P12`, `FURO_8_P30`, `RASGO_4_P8`, `CONTORNO`), entregues num ZIP | 056 | Abrir os arquivos no software da CNC |
| F4.5 — CorteCloud e LeoPlan | Exportadores de planilha conforme o formato de importação de cada um; teste dourado | 056 | Importar os arquivos nos dois softwares |
| F4.6 — Croqui e book técnico | Croqui por módulo em SVG (vistas frontal, lateral e superior com cotas), gerado no core; book em HTML para impressão: capa, índice, croquis, peças, ferragens e planos de corte | 055 | Não |

## 4. F4.1 — Corte otimizado

### 4.1 Métrica (definida antes do código)
- Aproveitamento de um grupo = Σ área das peças ÷ (nº de chapas × área útil).
- Aproveitamento do projeto = média dos grupos ponderada pela área das peças.
- **Ganho** = aproveitamento(otimizada) − aproveitamento(rápida), em pontos percentuais, **médio no corpus**. Relatado também: chapas economizadas no corpus e tempo p95 no navegador e no Node.

### 4.2 Decisões técnicas
- `otimizada-v1` combina 6 ordenações (área, perímetro, lado maior, lado menor e 2 embaralhamentos com semente) × 4 heurísticas MaxRects (BSSF, BLSF, BAF, Bottom-Left), seguidas de busca local com número fixo de passos (tirar as peças da última chapa e reencaixá-las nas anteriores).
- Escolhe por (1) menos chapas, (2) menor área ocupada na **última** chapa (as anteriores ficam mais cheias e a última deixa uma sobra maior, que favorece retalho), (3) ordem fixa das tentativas como desempate.
- Semente = hash das peças do grupo (`jsonCanonico`), com gerador pseudoaleatório puro no core (sem `Math.random`, regra de pureza).
- Nunca piorar (R11) e defesa em profundidade: o resultado passa pelo `validarPlano` (Z7–Z14); se falhar, devolve a rápida.
- No editor: o cálculo rápido sai primeiro; o otimizado vem em seguida no mesmo Worker. O painel de corte mostra "Otimizado: 7 chapas (rápido: 8) · aproveitamento 81 % (+6 pp)".

### 4.3 Ordem (teste antes de cada passo)
1. SPEC-002 v1.2 (R10 revisada, R14 escolha por projeto, exemplos), Z32–Z33 (determinismo e nunca piorar), ADR-0022, contrato (`settings.corte` no esquema do projeto).
2. Core: PRNG, heurísticas, `otimizadaV1`, `estrategiaPorNome`; `consolidar` lê `settings.corte`. Testes: propriedades Z7–Z14 para cada heurística, Z32–Z33, T-SPEC-002-07 (ótimo = 1 chapa), mutação ≥ 80 % no módulo de corte.
3. Corpus sintético e benchmark (`pnpm --filter @esquadro/core bench`): mede o ganho e o tempo.
4. Web: seleção da estratégia nas configurações do projeto e resumo do ganho no painel de corte; E2E.
5. Servidor: o `producao-svc` e o orçamento congelado já usam `consolidar`; testes garantem que o arquivo exportado bate com o editor para as duas estratégias.

### 4.4 Andamento e medição (2026-11-14)
Feito: SPEC-002 v1.2, Z32–Z33, [ADR-0022](../04-arquitetura/adr/ADR-0022-corte-otimizado-no-core.md), contrato 1.14.0 (`EstrategiaCorte`), `otimizada-v1` no core (100 % de linhas cobertas no módulo de corte, resultado dourado do corpus), escolha no painel de corte com o ganho, `settings.corte` validado pelo `editor-estado` e levado à base da ordem de produção, E2E do plano idêntico entre Web Worker e Node.

Medição no corpus sintético (`pnpm --filter @esquadro/core bench`):

| Medida | Rápida | `otimizada-v1` |
|---|---|---|
| Chapas nos 20 projetos | 138 | 136 (−2) |
| Grupos (material + espessura) no mínimo teórico por área | 48 de 57 | 50 de 57 |
| Ganho médio de aproveitamento | — | **+0,87 pp** (+9,0 e +8,4 pp nos dois projetos em que economiza chapa) |
| Tempo do projeto inteiro (Node) | — | mediana 9 ms, máximo 36 ms |

**A meta de ≥ 5 pp não é alcançável neste tipo de projeto**, e não por falta de esforço do algoritmo. Em 50 dos 57 grupos a otimizada já usa o mínimo teórico de chapas (área das peças ÷ área útil, arredondado para cima), e nenhuma estratégia faz melhor que isso. Nos 7 restantes, 5 vezes mais tentativas (30 embaralhamentos, 32 passos de busca local) não economizaram nenhuma chapa: o limite é geométrico (fundos de 6 mm de torres altas, por exemplo). Mesmo atingindo o mínimo teórico em todos os grupos, o ganho médio ficaria por volta de 3 pp. A perda que sobra está na última chapa de cada material, e quem reaproveita essa perda é o retalho (F4.2), não o empacotamento.

**Novo critério (aprovado pelo Bronks em 2026-11-14; substitui a meta de 5 pp):** a otimizada nunca usa mais chapas que a rápida (Z32, já garantido por teste) e atinge o mínimo teórico em ≥ 85 % dos grupos do corpus (hoje: 88 %), com tempo p95 ≤ 300 ms por projeto no navegador. O ganho em pp continua medido e publicado, sem meta.

## 4a. F4.2 — Retalhos (2026-11-16)
Feito: SPEC-002 v1.3 (R12 detalhada), Z34, SPEC-005 v1.2 (camada `RETALHO`), contrato 1.15.0; `retalhos()` no core (escolha gulosa determinística, kerf entre retalho e peça e entre retalhos, só a última chapa), retalhos hachurados no plano de corte do editor e retângulo + medida na camada `RETALHO` do DXF. Não mudam preço nem número de chapas. O CSV de 14 colunas continua só com peças.

## 4b. F4.3 — Sistema 32 e minifix (2026-11-16)
Feito: SPEC-001 v1.3 (R15 detalhada, R26 minifix Häfele 15, R27 faces e topos, R28 campos `s32`/`minifix`), Z35–Z36, SPEC-005 v1.3 (camada `FURO_B`), contrato 1.16.0. No core, `furacaoDeMontagem`: fileiras Ø 5 a cada 32 mm nas laterais e divisórias, só na zona das prateleiras; em cada junta, tambor Ø 15, furo de topo Ø 8 e pino Ø 5, com a contagem igual ao `HAF-MINIFIX` da ferragem. Editor: módulos novos e o projeto de exemplo nascem com os dois ligados; inspetor liga e desliga. Módulos antigos não mudam.

**Achado do Z35:** o validador aceitava portas mais estreitas que o caneco da dobradiça (balcão de 150 mm com 4 portas = portas de 34,5 mm, caneco para fora). Agora cada porta precisa de pelo menos 40 mm de largura.

## 4c. F4.4 — DXF por peça (2026-11-16)
Feito: SPEC-005 v1.4, contrato 1.17.0 (`dxf-pecas`). O `producao-svc` gera um ZIP determinístico (sem compressão, data fixa, sem dependência nova) com um DXF R12 por peça, no plano da peça visto pela face A: `CONTORNO`, `FURO_<d>[_P<prof>][_B]`, `TOPO_<borda>_FURO_<d>_P<prof>` (linha da borda para dentro), `RASGO_…` e `TEXTO`. Os 97 DXF da amostra abrem no `ezdxf` sem erro, e o CI passou a auditá-los. No editor: "Peças para CNC" em Arquivos e "DXF por peça (ZIP)" em cada ordem de produção.

**Aceitação pendente (gate da F4):** importar os DXF no software da CNC e confirmar se a convenção de camadas, a vista pela face A e a representação dos furos de topo (linha com o comprimento da profundidade) servem para a máquina. Ajustes de convenção entram como versão nova do exportador.

**Correção feita junto:** arquivos gerados a partir de uma ordem de produção ignoravam a estratégia de corte do orçamento (o `producao-svc` descartava `settings.corte` da base). Corrigido com teste.

## 4d. F4.6 — Croqui e book técnico (2026-11-29)
Feito: SPEC-005 v1.5 (R6–R10), Z37, contrato 1.18.0 (`book`).
- **Core:** `croquiDoModulo` monta as três vistas (1º diedro) só a partir das caixas das peças e devolve as cadeias de cotas; `croquiSvg` desenha. O Z37 confere em módulos aleatórios que as cotas externas são as medidas do módulo, que as cadeias fecham e que todos os furos de face da lateral esquerda aparecem. Folgas de frente menores que 10 mm saem numa nota abaixo da vista, em vez de cota sobreposta.
- **`producao-svc`:** tipo `book`, HTML A4 para imprimir com capa, índice, uma seção por módulo (ficha, croqui, peças e ferragens), ferragens do projeto e uma figura por chapa com os retalhos hachurados. Sem preço, sem cliente e sem data; o mesmo projeto e revisão geram o mesmo arquivo.
- **Editor:** "Book técnico" em Arquivos e em cada ordem de produção.

A F4.6 não depende de aceitação externa.

## 4e. F4.5 — CorteCloud e LeoPlan (2026-11-29)
- **CorteCloud:** feito (SPEC-005 v1.6, contrato 1.19.0). O CorteCloud não importa arquivo; importa linhas coladas de planilha, sem cabeçalho. O tipo `cortecloud` gera essas linhas nas 11 colunas do modelo oficial (`importar_do_excel.xls`, baixado e conferido em 2026-11-29). No editor, "Copiar peças" em Arquivos copia direto para a área de transferência; nas ordens, "CorteCloud (TXT)".
- **LeoPlan: bloqueado.** A única importação documentada pela Leo Madeiras é "Importação direta de dados de engenharia através do CNT Planning", atrás de login e sem formato público. Destrava com um arquivo que o LeoPlan aceite (exportado de outro software ou fornecido pela Leo Madeiras). Até lá, o caminho é a lista de corte CSV ou o book.

## 4f. Roteiro de aceitação nos softwares de destino (gate da F4)
Arquivos de amostra: `pnpm --filter producao-svc amostras <pasta>` gera `pecas/*.dxf`, `cortecloud.txt` e `book.html` de um projeto com todos os tipos de módulo.
1. **CNC (DXF por peça):** abrir 3 peças no software da máquina (uma lateral com Sistema 32, uma base com minifix, uma porta). Conferir: medidas do contorno, furos na face certa (`_B` = face de baixo/trás), profundidade lida pelo nome da camada, furo de topo (`TOPO_…`) reconhecido ou convertido. Anotar o que a máquina não aceitou.
2. **CorteCloud:** criar um serviço, Importar peças → Colar dados da planilha ou Excel, colar `cortecloud.txt`, vincular materiais e fitas, gerar o plano. Conferir: nº de peças, medidas, fitas por borda e peças de madeira sem girar.
3. Registrar o resultado aqui; ajustes viram versão nova do exportador.

## 5. Gate de saída da F4
- Corte otimizado: nunca pior que o rápido (Z32) e no mínimo teórico em ≥ 85 % dos grupos do corpus; p95 ≤ 300 ms por projeto no navegador; ganho medido e publicado (§4.4).
- CorteCloud, LeoPlan e DXF por peça importados com sucesso pelo Bronks (ou por uma marcenaria parceira) nos softwares de destino.
- Suítes, mutação e quality gates verdes; nada muda nos orçamentos já emitidos (teste com os orçamentos de caracterização).

## 6. Fora da F4 (registrado)
- Estoque de retalhos entre projetos (exige cadastro de retalho, baixa ao usar e inventário).
- Corte guilhotinável obrigatório para seccionadora (SPEC-002 §10).
- Otimização entre projetos (lote de produção).
