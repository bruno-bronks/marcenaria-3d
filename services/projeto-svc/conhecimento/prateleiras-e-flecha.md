# Prateleiras e flecha

Como o Esquadro verifica se uma prateleira vai envergar com o peso.

## Carga por uso do módulo

A carga considerada depende do uso do módulo: livros 50 kg por metro, louça 40 kg por metro, roupas 20 kg por metro e decoração 10 kg por metro. Sem uso informado, vale o padrão do tipo: estante e nicho, livros; aéreo, balcão e gaveteiro, louça; torre, roupas. Painel e tampo não têm prateleira.

## Rigidez da chapa

O cálculo usa o módulo de elasticidade da chapa (E, em MPa). Vale o valor do item no catálogo, quando a ficha do fabricante foi cadastrada. Sem ele, vale o padrão do substrato: MDF 2200 MPa e MDP 1600 MPa. Quando o substrato não é reconhecido pelo nome, vale o MDP, que é o mais conservador.

## Como a flecha é calculada

A prateleira solta, apoiada em quatro suportes nas laterais, é tratada como viga biapoiada com carga distribuída. A flecha imediata é 5 · q · L⁴ / (384 · E · I), com I = W · t³ / 12, em que L é o vão, W a profundidade, t a espessura e q a carga linear. A flecha de longo prazo, que considera a fluência do MDF e do aglomerado em ambiente interno seco, é a imediata multiplicada por 3,25. Ela é só informativa.

## Limites de flecha

Até o vão dividido por 300, não há aviso. Acima de L/300, o aviso é de atenção (severidade baixa na revisão). Acima de L/150, o aviso é crítico (severidade alta).

## Como resolver uma prateleira que enverga

O aviso traz uma sugestão: a menor espessura de chapa com preço no catálogo que atende ao limite, ou o maior vão que atende na espessura atual, para dividir o vão com uma divisória. Os valores são sempre arredondados a favor da segurança.
