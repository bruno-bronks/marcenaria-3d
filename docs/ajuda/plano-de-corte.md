# Plano de corte

O plano de corte mostra como as peças dos módulos são arrumadas nas chapas, quantas chapas o projeto usa e quanto material sobra. Ele é recalculado sozinho a cada alteração no projeto.

## Onde ver

1. Clique em **Documentos** (na barra do topo; no celular, na barra de baixo).
2. Abra a aba **Plano de corte**.

Para cada material e espessura, o Esquadro desenha as chapas. Cada peça aparece com o seu código e as suas medidas. O número ao lado do título da chapa é o aproveitamento daquela chapa.

## O que ajustar

- **Otimização do corte** tem duas opções. **Otimizada** testa várias arrumações e fica com a que gasta menos chapa. **Rápida** faz uma arrumação só.
- **Chapa · comprimento** e **Chapa · largura** são as medidas da chapa inteira que você compra.
- **Espessura da serra** é o que a lâmina consome em cada corte.
- **Refilo por lado** é a faixa que se perde na borda de cada chapa.

As medidas padrão da chapa vêm do padrão comercial da empresa. Mude aqui quando o projeto usar uma chapa diferente.

## Como ler o resultado

Abaixo dos ajustes, o texto resume o total de chapas e o aproveitamento. Quando a otimização está ligada, ele diz quantas chapas ela economizou em comparação com o corte rápido.

Chapas amadeiradas mantêm o veio no sentido do comprimento. As lisas podem ter peças giradas, e o símbolo ↻ marca essas peças.

## Retalhos

As sobras de pelo menos 300 × 300 mm na última chapa de cada material aparecem marcadas com hachura e o nome **Retalho**. Separe-as no corte para usar em outros projetos.

## Peça maior que a chapa

Se uma peça não cabe na área útil da chapa, o plano mostra um aviso vermelho com o material, a espessura e o código da peça. Enquanto isso não for resolvido, o orçamento não pode ser emitido. Para resolver, diminua a peça, troque a chapa por uma maior em **Chapa · comprimento** e **Chapa · largura** ou divida o módulo.

## Lista de material

A aba **Lista de material** traz três tabelas: **Chapas e fita**, **Ferragens e acessórios** e **Peças**. A tabela de peças mostra o código, o módulo, o nome, as medidas, o material, a fita e a quantidade de operações de usinagem de cada peça.

Os arquivos para a oficina são gerados no servidor. Veja [Produção e arquivos](producao-e-arquivos.md).
