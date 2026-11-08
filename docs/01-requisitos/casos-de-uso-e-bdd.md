# Casos de uso e critérios de aceite (BDD)

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 01 — Requisitos |
| Entradas | [requisitos-funcionais.md](requisitos-funcionais.md) |
| Saídas | Cenários executáveis em `apps/web/e2e/*.feature` e `services/*/test/acceptance/*.feature` |
| Critério de saída | Todo RF "M" tem ao menos um cenário Gherkin |

Os cenários abaixo são **executáveis**: viram testes de aceitação (Playwright + `playwright-bdd` no front, Cucumber.js / `pytest-bdd` nos serviços). Os números vêm das configurações padrão do protótipo (`DEF_SETTINGS`).

## Mapa de casos de uso

```mermaid
flowchart LR
  marc([Marceneiro / Projetista])
  prod([Produção])
  cli([Cliente final])
  forn([Fornecedor])
  agente([Agente de IA via MCP])
  marc --- UC1[UC-01 Projetar ambiente]
  marc --- UC2[UC-02 Gerar projeto por descrição]
  marc --- UC3[UC-03 Orçar e enviar proposta]
  marc --- UC4[UC-04 Gerir catálogo]
  prod --- UC5[UC-05 Produzir: corte, DXF, etiquetas]
  cli --- UC6[UC-06 Aprovar proposta]
  forn --- UC7[UC-07 Publicar preços via conector]
  agente --- UC8[UC-08 Consultar e calcular via MCP]
```

## UC-01 — Projetar ambiente (RF-001…RF-013)

```gherkin
Funcionalidade: Projeto paramétrico de módulos

  Contexto:
    Dado que estou autenticado como "projetista" da empresa "Marcenaria Modelo"
    E tenho um projeto "Cozinha Silva" com ambiente 3400 x 2600 x 2650 mm

  Cenário: Adicionar um balcão com valores padrão  # RF-002, RF-010
    Quando adiciono um módulo do tipo "balcao"
    Então o módulo tem largura 800, altura 720, profundidade 560 e y 100
    E o módulo tem 2 portas, 1 gaveta e 1 prateleira
    E a lista de peças contém "Lateral esquerda" com L 720 e W 554 e espessura 18
    E a lista de peças contém "Fundo" com espessura 6 e sem fita

  Cenário: Quantidade de canecos depende da altura da porta  # RF-012
    Dado um módulo "torre" com uma porta de altura <altura> mm
    Então a porta tem <canecos> furos de dobradiça
    Exemplos:
      | altura | canecos |
      | 700    | 2       |
      | 1500   | 3       |
      | 1900   | 4       |
      | 2200   | 5       |

  Cenário: Override de peça sobrevive à regeneração  # RF-005
    Dado que alterei a fita da peça "Prateleira 1" para [1,1,0,0]
    Quando altero a largura do módulo para 900
    Então a peça "Prateleira 1" mantém a fita [1,1,0,0]

  Cenário: Determinismo  # RF-013, RNF-013
    Quando calculo as peças do mesmo projeto no navegador e no servidor
    Então as duas listas são idênticas byte a byte
```

## UC-02 — Gerar projeto por descrição (RF-060, RF-064)

```gherkin
Funcionalidade: Assistente de projeto com IA

  Cenário: Proposta validada antes de aplicar
    Quando descrevo "cozinha em L, pia de 1,20 m embaixo da janela, torre quente com forno"
    Então recebo uma proposta com ambiente e até 40 módulos
    E toda proposta passou pela validação do core sem erro bloqueante
    E nada é alterado no projeto até eu clicar em "Aplicar"

  Cenário: IA indisponível não bloqueia o editor  # RNF-014
    Dado que o serviço de IA está fora do ar
    Quando abro o editor
    Então consigo adicionar módulos, orçar e exportar normalmente
    E o painel de IA mostra "Assistente indisponível no momento"
```

## UC-03 — Orçar e enviar proposta (RF-030…RF-034, RF-053)

```gherkin
Funcionalidade: Orçamento

  Cenário: Fórmula de preço com margem e impostos por dentro  # RF-031
    Dado um custo total de R$ 10.000,00
    E margem de 35% e impostos de 6%
    Quando calculo o preço de venda
    Então o valor com margem é R$ 13.500,00
    E o preço de venda é R$ 14.361,70
    E o preço à vista com 5% de desconto é R$ 13.643,62

  Cenário: Impostos limitados a 60%  # RF-031
    Dado impostos configurados em 80%
    Então o cálculo usa 60%

  Cenário: Orçamento emitido é imutável  # RF-034
    Dado que emiti o orçamento v1 do projeto
    Quando o preço do "MDF Branco Diamante 18mm" muda no catálogo
    Então o orçamento v1 continua com o preço antigo
    E o projeto mostra o aviso "Preços mudaram desde o orçamento v1"
```

## UC-04 — Gerir catálogo (RF-040…RF-045)

```gherkin
Funcionalidade: Catálogo

  Cenário: Importar CSV com ponto e vírgula  # RF-041
    Quando importo um CSV com cabeçalho "ref;nome;fab;tipo;espessura;preco"
    E a linha "ARC-XYZ;MDF Teste;Arauco;MDF;18;300"
    Então o catálogo contém o item "ARC-XYZ" do tipo "chapa" com preço 300 na espessura 18

  Cenário: Busca em cascata  # RF-042
    Dado que a referência "FGV-TEL-50" não existe no catálogo da empresa
    E o conector "Distribuidora X" conhece "FGV-TEL-50"
    Quando busco a referência "FGV-TEL-50"
    Então recebo o item com origem "Distribuidora X"

  Cenário: Credencial nunca vai ao navegador  # RF-043, RNF-021
    Quando listo os conectores pela API
    Então nenhuma resposta contém o campo "key" ou o valor da credencial
```

## UC-05 — Produzir (RF-020…RF-026, RF-050…RF-052)

```gherkin
Funcionalidade: Plano de corte e arquivos de produção

  Cenário: Veio preservado em chapa amadeirada  # RF-021
    Dado peças em "MDF Carvalho Hanover" (textura madeira) com veio
    Quando gero o plano de corte
    Então nenhuma dessas peças aparece rotacionada

  Cenário: Peça maior que a chapa bloqueia exportação  # RF-023
    Dado um painel de 3000 x 1000 mm numa chapa de 2750 x 1850
    Quando gero o plano de corte
    Então o painel aparece em "Peças que não cabem"
    E a exportação de DXF e etiquetas fica bloqueada com a mensagem do motivo

  Cenário: DXF em milímetros com camadas  # RF-051
    Quando exporto o DXF
    Então o cabeçalho contém "$INSUNITS" igual a 4
    E existem as camadas CHAPA, CORTE, FURO, RASGO e TEXTO
```

## UC-06 — Aprovar proposta (RF-074)

```gherkin
  Cenário: Cliente aprova pelo link público
    Dado que enviei o link público do orçamento v2 para o cliente
    Quando o cliente abre o link no celular e clica em "Aprovar"
    Então o orçamento v2 fica com status "aprovado"
    E o evento "esquadro.comercial.orcamento.aprovado.v1" é publicado
    E o link expira para novas aprovações
```

## UC-08 — Agente externo via MCP (RF-063)

```gherkin
  Cenário: Ferramenta MCP respeita o tenant do token
    Dado um token MCP emitido para a empresa "Marcenaria Modelo" com escopo "catalogo:ler"
    Quando o agente chama a ferramenta "buscar_catalogo" com ref "DTX-BRD"
    Então recebe apenas itens do catálogo da "Marcenaria Modelo"
    E a chamada à ferramenta "gerar_orcamento" é negada por falta de escopo
```
