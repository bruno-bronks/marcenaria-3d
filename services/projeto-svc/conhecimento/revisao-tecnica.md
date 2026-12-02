# Revisão técnica do projeto

Verificações automáticas que o editor faz em todo projeto, sem IA e sem custo.

## Sobreposição de módulos

Dois módulos não podem ocupar o mesmo volume. A revisão compara as caixas de cada módulo nos três eixos, considerando a rotação, com tolerância de 1 mm: encostar não é sobrepor. Sobreposição é aviso de severidade alta, de geometria.

## Módulo fora do ambiente

Nenhum módulo pode passar da largura, da profundidade ou do pé-direito do ambiente. Módulo fora do ambiente é aviso de severidade alta, de geometria.

## Severidade dos avisos

Severidade alta: sobreposição, módulo fora do ambiente e flecha crítica de prateleira. Severidade média: altura da bancada, aéreo baixo, gaveta larga e porta larga. Severidade baixa: aéreo alto, profundidade, flecha de atenção e chapa ociosa. Os avisos aparecem da severidade mais alta para a mais baixa, na ordem dos módulos.

## Revisão pela IA

A revisão pela IA parte dos avisos automáticos e acrescenta observações de ergonomia, ferragens, custo e boas práticas. Ela nunca remove nem rebaixa um aviso automático, e não altera o projeto.
