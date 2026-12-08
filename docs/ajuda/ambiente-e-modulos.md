# Ambiente e módulos

O projeto é feito de um ambiente (o cômodo) e de módulos (balcões, aéreos, torres e outras caixas). Todas as medidas estão em milímetros.

## A tela do editor

No computador:

- À esquerda ficam as abas **Módulos**, **Catálogo** e **Ambiente**.
- No centro fica a cena 3D.
- À direita fica o painel de propriedades do módulo selecionado.
- Abaixo da cena ficam os **Documentos**: orçamento, lista de material, plano de corte, arquivos e assistente de IA. As abas deles aparecem no pé da tela.

No tablet, a cena fica ao lado de um painel com **Montar** (módulos, catálogo e ambiente) e **Propriedades**.

No celular, a cena ocupa a tela e a barra de baixo leva a cada parte:

- **3D** mostra só a cena.
- **Montar** abre os módulos, o catálogo e o ambiente.
- **Propriedades** abre as medidas e os materiais do módulo selecionado. Depois de tocar num módulo da cena, use também o botão **Editar**, com o nome dele.
- **Documentos** abre o orçamento, a lista de material, o plano de corte, os arquivos e o assistente de IA.

Para ver mais do painel aberto, toque na seta ao lado do X. O X volta à cena.

Na cena 3D, arraste para girar, role para aproximar (no celular, use dois dedos) e clique numa peça para selecionar. Para mover um módulo, selecione-o e arraste. A tecla Esc cancela o movimento.

Sobre a cena há botões para mudar a visão e o que aparece. Quando a cena é estreita, parte deles fica em **Ferramentas**:

- **3D**, **Frente** e **Planta** trocam o ponto de vista.
- **Abrir portas**, **Cotas** e **Paredes** ligam e desligam cada recurso.
- O controle **Explodir** afasta as peças umas das outras, para ver como o módulo é montado.

## Medidas do ambiente

1. Clique na aba **Ambiente**.
2. Em **Planta do ambiente**, preencha **Largura**, **Profundidade** e **Pé-direito**.
3. Marque ou desmarque **Parede direita**.
4. Escolha o **Piso**: **Madeira**, **Cimento queimado** ou **Porcelanato claro**.
5. Em **Cliente**, preencha **Nome**, **Telefone** e **Endereço**.

Os dados do cliente ficam só neste navegador até o projeto ser enviado à nuvem pela sua conta.

## Adicionar um módulo

1. Clique na aba **Módulos**.
2. Em **Adicionar módulo**, clique no tipo desejado: **Balcão**, **Aéreo**, **Gaveteiro**, **Torre / roupeiro**, **Estante**, **Nicho**, **Painel** ou **Tampo / bancada**.
3. O módulo entra no projeto com as medidas padrão do tipo. Ele aparece na lista **Módulos do projeto**.
4. Clique no módulo, na lista ou na cena, para editar.

## Editar um módulo

Com o módulo selecionado, o painel da direita mostra as propriedades. Os campos numéricos confirmam quando você sai do campo ou aperta Enter.

Em **Medidas**:

- **Largura**, **Altura** e **Profund.** definem o tamanho da caixa.
- **Posição X** é a posição ao longo da parede.
- **Do piso** é a altura da base do módulo em relação ao piso.
- **Da parede** é a distância até a parede.
- **Rotação** gira o módulo em 0°, 90°, 180° ou 270°.
- **Espessura** escolhe a chapa de 15, 18 ou 25 mm.

Para mudar o nome do módulo, use o campo de nome no topo do painel.

## Portas, gavetas e prateleiras

Em **Composição**, use os botões de menos e de mais para ajustar a quantidade de:

- **Portas** (até 4);
- **Gavetas** (até 8);
- **Prateleiras** (até 10);
- **Divisórias** (até 5).

Também em **Composição**:

- O seletor **Gavetas**, com as opções **em cima** e **embaixo**, define onde ficam as gavetas.
- **Pés reguláveis** liga ou desliga os pés.
- **Sistema 32 (furos das prateleiras)** inclui a furação do sistema 32.
- **Furação de minifix** inclui a furação para os conectores minifix.
- **Uso das prateleiras** diz o que vai sobre elas. Veja a seção sobre estrutura, mais abaixo.

Painéis e tampos não têm esses campos, porque não são caixas.

## Materiais e ferragens

Em **Materiais**, escolha o item do catálogo para a **Caixa**, as **Frentes** e o **Fundo**. Em **Ferragens**, escolha a **Dobradiça**, a **Corrediça** e o **Puxador**. As listas vêm do [Catálogo](catalogo.md) da empresa; se você importou a sua tabela, os preços do orçamento passam a ser os seus.

Para trocar o material de uma peça só, veja a próxima seção.

## Peças e fita de borda

Em **Peças**, o painel lista todas as peças do módulo, com código, nome e medidas (comprimento × largura × espessura).

1. Clique numa peça da lista.
2. Em **Fita de borda**, clique em **C1**, **C2**, **L1** ou **L2** para ligar ou desligar a fita naquela borda. C1 é a borda frontal.
3. Em **Material desta peça**, escolha outro material, ou deixe **Igual ao módulo**.

O painel também mostra as operações de usinagem da peça, como furos e rasgos.

## Remover um módulo

Com o módulo selecionado, clique em **Remover módulo**. Também funciona a tecla Delete. Se foi sem querer, use Ctrl+Z.

## Estrutura das prateleiras

O Esquadro calcula quanto uma prateleira deve envergar com o peso que ela vai carregar. Quando passa do limite, aparece um aviso **Atenção** ou **Crítico**, com o detalhe do cálculo e uma sugestão, como usar chapa mais grossa ou dividir o vão.

1. Selecione o módulo.
2. Em **Composição**, escolha o **Uso das prateleiras**: **Livros**, **Louça e mantimentos**, **Roupas** ou **Decoração**. Sem escolha, vale o padrão do tipo de módulo.
3. Leia os avisos em **Estrutura das prateleiras** e aplique a sugestão.

Os avisos só informam. Eles não mudam o projeto nem o preço.

## Revisão técnica

Na aba **Módulos**, a seção **Revisão técnica** confere o projeto com as regras de engenharia do Esquadro. Ela é gratuita, funciona sem login e sem internet.

1. Veja o resumo, por exemplo "2 alertas (1 alta, 1 média)", ou a mensagem de que não há alerta.
2. Clique no resumo para abrir a lista.
3. Em cada alerta, clique no nome do módulo para selecioná-lo.
4. Alguns alertas oferecem substitutos. Clique em **Trocar por** e o nome do item para trocar. Se não gostar, desfaça com Ctrl+Z.

A revisão só avisa. Nada muda no projeto até você escolher uma troca. Para uma segunda opinião da IA, veja [Assistente de IA](assistente-de-ia.md).

## Próximo passo

Veja como os preços chegam ao orçamento em [Catálogo](catalogo.md).
