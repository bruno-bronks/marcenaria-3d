# Requisitos funcionais

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 01 — Requisitos |
| Entradas | [visao-produto.md](visao-produto.md) |
| Saídas | [casos-de-uso-e-bdd.md](casos-de-uso-e-bdd.md), [SPECs](../02-spec-driven/specs/) |
| Critério de saída | Todo RF com prioridade MoSCoW, origem e SPEC de destino |

Prioridade: **M** = Must, **S** = Should, **C** = Could. Origem: **P** = já existe no protótipo (comportamento a preservar), **R** = ROTEIRO, **N** = novo.

## Projeto e ambiente — SPEC-001

| ID | Requisito | Prio | Origem |
|---|---|---|---|
| RF-001 | O usuário cria, renomeia, duplica e arquiva projetos com nome, dados do cliente (nome, telefone, endereço) e ambiente (largura, profundidade, pé-direito, parede direita, piso). | M | P |
| RF-002 | O usuário adiciona módulos dos tipos `balcao`, `aereo`, `gaveteiro`, `torre`, `estante`, `nicho`, `painel`, `tampo`, cada um com valores padrão (tabela `TYPES`). O novo módulo é posicionado ao lado do último (`nextX`). | M | P |
| RF-003 | O usuário edita os parâmetros do módulo: posição (x, y, z), rotação, medidas (w, h, d), espessura, portas, gavetas, posição das gavetas, prateleiras, divisórias, pés, materiais (caixa, frente, fundo) e ferragens (dobradiça, corrediça, puxador). | M | P |
| RF-004 | A cena 3D exibe o ambiente e os módulos, permite órbita, seleção por clique, vistas predefinidas, cotas, vista explodida e destaque da peça selecionada. | M | P |
| RF-005 | O usuário altera individualmente uma peça gerada (material, fita por borda, operações extras) e a alteração sobrevive à regeneração do módulo. | M | P |
| RF-006 | O projeto é salvo automaticamente no servidor; o usuário consulta e restaura versões anteriores. | M | R |
| RF-007 | O sistema avisa colisões entre módulos e módulos fora do ambiente. | S | N |

## Engenharia de peças e ferragens — SPEC-001

| ID | Requisito | Prio | Origem |
|---|---|---|---|
| RF-010 | Para cada módulo o sistema gera a lista de peças (laterais, base, topo, fundo, divisórias, prateleiras, portas, frentes e corpos de gaveta, painel, tampo e engrosso) com medidas, espessura, material, fita e veio. | M | P |
| RF-011 | O sistema calcula ferragens por módulo: dobradiças pela quantidade de canecos, puxadores por frente, corrediças por gaveta, pés, suportes de prateleira (4 por prateleira) e minifix. | M | P |
| RF-012 | O sistema gera operações automáticas: canecos de dobradiça (2 a 5 por porta conforme altura), furação de minifix e linhas do sistema 32. | M | P/R |
| RF-013 | Mesma entrada produz exatamente a mesma lista de peças, códigos e operações (determinismo). | M | N |
| RF-014 | O sistema estima a flecha (envergamento) de cada prateleira sob a carga do uso do módulo (livros, louça, roupas, decoração) e avisa, com os números calculados e uma sugestão, quando ela passa do limite. Origem: [análise do Machine Skill](../15-referencias-externas/machine-skill.md), CAND-MS-01. | S | N |

## Plano de corte — SPEC-002

| ID | Requisito | Prio | Origem |
|---|---|---|---|
| RF-020 | O sistema agrupa peças por material + espessura e gera um plano de corte por grupo, distribuindo peças em chapas. | M | P |
| RF-021 | Peças com veio em chapa amadeirada não são rotacionadas; nas demais a rotação é permitida. | M | P |
| RF-022 | Dimensão da chapa, refilo e kerf são configuráveis por empresa e por projeto. | M | P |
| RF-023 | Peças que não cabem na área útil são listadas como erro bloqueante para exportação de produção. | M | P |
| RF-024 | O sistema exibe cada chapa em desenho 2D com peças, códigos, rotação e aproveitamento percentual. | M | P |
| RF-025 | O usuário escolhe a estratégia de otimização (rápida no navegador / otimizada no servidor) e o sistema informa o ganho de aproveitamento. | S | N |
| RF-026 | Sobras reaproveitáveis acima de um tamanho mínimo são registradas como retalho. | C | N |

## Orçamento — SPEC-003

| ID | Requisito | Prio | Origem |
|---|---|---|---|
| RF-030 | O sistema calcula o custo de chapas (inteiras ou por área com perda de 15 %), fita (metros com perda configurável × preço/m), ferragens, mão de obra (R$/m² de peças não-fundo), instalação e frete. | M | P |
| RF-031 | O sistema aplica margem sobre o custo, impostos por dentro (limite 60 %), desconto à vista e parcelamento. | M | P |
| RF-032 | O total é rateado por módulo proporcionalmente à área de peças. | M | P |
| RF-033 | As configurações comerciais (margem, impostos, prazo, validade, garantia etc.) têm padrão por empresa e podem ser ajustadas no projeto. | M | P/R |
| RF-034 | Todo orçamento emitido é imutável (snapshot de preços e configurações) e versionado. | M | N |

## Catálogo e fornecedores — SPEC-004

| ID | Requisito | Prio | Origem |
|---|---|---|---|
| RF-040 | Cada empresa mantém seu catálogo de chapas, fundos, dobradiças, corrediças, puxadores e acessórios, partindo de um catálogo base. | M | P/R |
| RF-041 | O usuário importa itens por CSV (separador `;` ou `,` detectado) ou JSON, com normalização de tipo, espessura, cor e textura. | M | P |
| RF-042 | Busca por referência consulta, em ordem: catálogo da empresa → adaptadores de fornecedor → IA (sugestão marcada como não verificada). `GET /api/catalogo/buscar?ref=`. | M | R |
| RF-043 | Conectores de fornecedor rodam **no servidor**; as credenciais ficam cifradas e nunca chegam ao navegador. | M | R |
| RF-044 | Alterações de preço são registradas com histórico e notificadas aos projetos abertos que usam o item. | S | N |
| RF-045 | Preços por fornecedor: o mesmo item pode ter preços de fornecedores diferentes; o usuário escolhe o padrão. | S | R |

## Exportações e produção — SPEC-005

| ID | Requisito | Prio | Origem |
|---|---|---|---|
| RF-050 | Exportar lista de corte em CSV (código, módulo, peça, L, W, espessura, material, fitas). | M | P |
| RF-051 | Exportar DXF por plano de corte com camadas `CHAPA`, `CORTE`, `FURO`, `RASGO`, `TEXTO`, em mm (`$INSUNITS = 4`). | M | P |
| RF-052 | Gerar etiquetas por peça com QR code que identifica projeto, peça e módulo. | M | P |
| RF-053 | Gerar proposta comercial em PDF real com identidade da empresa. | M | R |
| RF-054 | Gerar texto de orçamento para WhatsApp com rateio por módulo. | S | P |
| RF-055 | Gerar croqui 2D com cotas por módulo e book técnico em PDF. | S | R |
| RF-056 | Exportar para CorteCloud e DXF por peça com camadas por ferramenta. (LeoPlan retirado em 2026-11-29: o Bronks não usa e não há formato público de importação; volta se um cliente pedir.) | S | R |

## Inteligência artificial — SPEC-006

| ID | Requisito | Prio | Origem |
|---|---|---|---|
| RF-060 | A partir de uma descrição em linguagem natural, o sistema propõe ambiente e módulos; o usuário revisa antes de aplicar. | M | P |
| RF-061 | A IA revisa o projeto e aponta problemas técnicos (medidas incomuns, vãos, ergonomia) e oportunidades de custo/aproveitamento. | S | P |
| RF-062 | Um assistente responde perguntas sobre catálogo, normas e boas práticas citando as fontes (RAG). | C | N |
| RF-063 | O sistema expõe um servidor MCP com ferramentas (`buscar_catalogo`, `calcular_corte`, `gerar_orcamento`, `listar_projetos`) para agentes externos autorizados. | C | N |
| RF-064 | Toda saída da IA que altera projeto é validada pelo core antes de ser oferecida ao usuário. | M | N |
| RF-065 | A partir de fotos ou de um vídeo curto do ambiente, a IA propõe um **rascunho** (paredes, aberturas, pontos de água e tomada aproximados, e módulos que cabem). As medidas são sempre marcadas como estimadas e precisam ser confirmadas pelo marceneiro antes de orçar ou produzir. (Incluído em 2026-11-30.) | S | N |

## Visualização no ambiente real

| ID | Requisito | Prioridade | Origem |
|---|---|---|---|
| RF-090 | **Ver no meu espaço:** o cliente e o marceneiro veem os móveis do projeto em tamanho real dentro do cômodo, pela câmera do celular ou tablet (realidade aumentada), **sem óculos e sem instalar aplicativo**: no navegador, com o visualizador nativo do aparelho (Android e iPhone). (Incluído em 2026-11-30.) | S | N |
| RF-091 | O modelo mostrado na realidade aumentada sai do mesmo projeto e revisão do orçamento (cores e materiais do catálogo), e o link da proposta para o cliente oferece o botão quando o aparelho suporta; nos demais, mostra o 3D interativo comum. | S | N |
| RF-092 | **Móvel na foto:** o marceneiro e o cliente abrem uma foto do cômodo vazio (ou um quadro de um vídeo), marcam no chão um retângulo de medidas conhecidas, e o móvel do projeto aparece por cima da foto, em perspectiva e na escala certa. Dá para arrastar e girar o móvel e salvar a imagem. A foto não sai do aparelho. (Incluído em 2026-12-06.) | S | N |

## Identidade, empresas e comercial — SPEC-007

| ID | Requisito | Prio | Origem |
|---|---|---|---|
| RF-070 | Login por e-mail/senha, Google e link mágico (OIDC). | M | R |
| RF-071 | Empresa (tenant) com múltiplos usuários e papéis: `dono`, `projetista`, `producao`, `leitura`. | M | R |
| RF-072 | Planos de assinatura com limites (usuários, projetos ativos, chamadas de IA) e cobrança recorrente. | S | R |
| RF-073 | Contrato gerado a partir do orçamento aprovado, com assinatura eletrônica. | C | R |
| RF-074 | O cliente final acessa um link público da proposta, vê o 3D em modo leitura e aprova ou pede ajuste. | S | N |

## Offline e migração — SPEC-001

| ID | Requisito | Prio | Origem |
|---|---|---|---|
| RF-080 | O editor funciona offline (desenho, peças, corte rápido, orçamento) e sincroniza ao reconectar, resolvendo conflitos. | S | N |
| RF-081 | Projetos salvos no protótipo (`localStorage`, chaves `esquadro:v1:*`) podem ser importados. | M | N |
