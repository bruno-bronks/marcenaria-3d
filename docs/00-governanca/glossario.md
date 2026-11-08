# Glossário do domínio (linguagem ubíqua)

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | Governança (transversal) |
| Uso | Termos usados em código, contratos, eventos e UI. O nome em código fica entre parênteses. |

## Projeto e ambiente

| Termo | Definição |
|---|---|
| **Projeto** (`Project`) | Conjunto de ambiente + módulos + configurações comerciais de um cliente. Unidade de orçamento. |
| **Ambiente** (`room`) | Cômodo onde os módulos são instalados: largura `w`, profundidade `d`, pé-direito `h`, parede direita opcional (`wallR`), piso. |
| **Módulo** (`Module`) | Móvel paramétrico (caixa) com tipo, posição, rotação e medidas. Tipos: `balcao`, `aereo`, `gaveteiro`, `torre`, `estante`, `nicho`, `painel`, `tampo`. |
| **Override de peça** (`ov`) | Alteração manual de uma peça gerada (material, fita, operações), indexada pela chave da peça. |

## Engenharia de peças

| Termo | Definição |
|---|---|
| **Peça** (`Part`) | Retângulo de chapa com comprimento `L`, largura `W` e espessura `t`, gerado por `buildParts`. Papéis (`role`): `corpo`, `frente`, `fundo`, `gaveta`. Identificada no módulo por uma chave estável (`key`, ex.: `lat-e`, `pt-0`, `pr-1-0`). |
| **Caixa / corpo** | Laterais, base, topo, divisórias e prateleiras. Material `mat`. |
| **Frente** | Portas, frentes de gaveta, painéis e tampos aparentes. Material `matF`. |
| **Fundo** | Chapa fina (normalmente HDF/MDF 6 mm) que fecha a traseira. Material `matB`. |
| **Fita de borda** (`edges`) | Vetor `[C1, C2, L1, L2]` indicando quais bordas recebem fita: C = lados do comprimento, L = lados da largura. **C1 é a borda frontal/aparente.** |
| **Veio** (`grain`) | Direção da textura da madeira. Peças com veio em chapa amadeirada **não podem girar** no plano de corte. |
| **Operação** (`ops`) | Usinagem na peça: `furo` (diâmetro, profundidade) ou `rasgo` (comprimento, largura, direção). `auto: true` = gerada pelo sistema. |
| **Caneco** | Furo de 35 mm para dobradiça de copo. Quantidade por porta definida por `hingeHoles` (2 a 5, conforme altura). |
| **Minifix** | Ferragem de união excêntrica entre peças de caixa. |
| **Sistema 32** | Padrão de furação em linhas com passo de 32 mm, a 37 mm da borda frontal, para prateleiras e ferragens. |
| **Engrosso** | Faixa colada sob o tampo para aparentar maior espessura. |

## Plano de corte

| Termo | Definição |
|---|---|
| **Chapa** (`Sheet`) | Placa bruta do fornecedor. Padrão: 2750 × 1850 mm (`sheetL` × `sheetW`). |
| **Refilo** (`trim`) | Margem descartada em cada borda da chapa (padrão 10 mm) para remover bordas danificadas. |
| **Kerf** | Espessura do corte da serra (padrão 4 mm), consumida entre peças. |
| **Área útil** | `(sheetL − 2·trim) × (sheetW − 2·trim)`. |
| **Aproveitamento** | Área de peças ÷ área útil da chapa, em %. |
| **MaxRects** | Heurística de empacotamento 2D com retângulos livres maximais; o protótipo usa o critério *Best Short Side Fit*. |
| **Sobra** (`over`) | Peça que não cabe em nenhuma chapa (maior que a área útil). Erro de projeto, nunca descartado em silêncio. |
| **Modo de cobrança** (`chargeMode`) | `inteira` = cobra chapas inteiras usadas; outro valor = cobra área × 1,15 (fator de perda). |

## Comercial

| Termo | Definição |
|---|---|
| **Catálogo** (`CatalogItem`) | Item de fornecedor: `{ ref, fab, nome, tipo, cor, tex, precos \| preco, fita }`. `precos` é mapa espessura → preço (chapas); `preco` é unitário (ferragens). |
| **Conector de fornecedor** | Integração com API de fabricante/distribuidor que devolve itens no formato do catálogo. |
| **Mão de obra** (`moM2`) | Custo por m² de peças não-fundo. |
| **Margem** | Percentual aplicado sobre o custo: `comMargem = custo × (1 + margem)`. |
| **Impostos** | Calculados "por dentro": `total = comMargem ÷ (1 − impostos)`. Limitado a 60 %. |
| **Rateio por módulo** | Distribuição do total pelos módulos proporcional à área de peças de cada um. |
| **Proposta** | Documento comercial ao cliente: valor, parcelas, prazo, validade, garantia. |

## Produção

| Termo | Definição |
|---|---|
| **Lista de corte** | Tabela de peças (código, módulo, medidas, material, fita) exportada em CSV. |
| **DXF** | Arquivo CAD para CNC com camadas `CHAPA`, `CORTE`, `FURO`, `RASGO`, `TEXTO`. |
| **Etiqueta** | Identificação física da peça com QR code, colada após o corte. |
| **Book técnico** | Conjunto de croquis com cotas por módulo, para montagem. |

## Plataforma

| Termo | Definição |
|---|---|
| **Tenant** | Empresa (marcenaria) assinante. Todo dado pertence a exatamente um tenant. |
| **Core** | Pacote `@esquadro/core` sem DOM e sem I/O: peças, ferragens, corte e custos. Roda no navegador e no servidor. |
