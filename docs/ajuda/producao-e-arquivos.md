# Produção e arquivos

Os arquivos para a oficina e para a CNC são gerados no servidor, sempre a partir do projeto salvo na nuvem. Por isso é preciso estar com a conta aberta e com o projeto sincronizado. Veja [Uso offline e sincronização](offline-e-sincronizacao.md).

## Gerar os arquivos de um projeto

1. Abra o projeto.
2. Clique em **Documentos** (na barra do topo; no celular, na barra de baixo).
3. Abra a aba **Arquivos e etiquetas**.
4. Na seção **Produção**, clique no botão do arquivo que você quer.

O dono, os projetistas e a produção geram os arquivos da seção **Produção**. A seção **Cliente** é só do dono e dos projetistas.

Se as medidas do ambiente ainda são estimadas por fotos, os botões ficam desligados. Confira as medidas na obra primeiro. Veja [Assistente de IA](assistente-de-ia.md).

## Lista de corte em CSV

**Lista de corte**: um arquivo CSV para abrir na planilha ou levar a um otimizador de corte. Marque **agrupar peças iguais** se quiser uma linha só para cada tipo de peça. Clique em **Baixar CSV**.

## Plano de corte em DXF

**Plano de corte**: um DXF em milímetros com as chapas e as peças arrumadas. Clique em **Baixar DXF**.

## DXF por peça para a CNC

**Peças para CNC**: um arquivo ZIP com um DXF para cada peça. Cada DXF traz camadas separadas por ferramenta e por profundidade, além dos furos de topo. Clique em **Baixar ZIP**.

1. Baixe o ZIP.
2. Extraia os arquivos.
3. Abra cada DXF no programa da sua CNC.
4. Confira as camadas e as profundidades antes de rodar a primeira peça.

**Atenção:** o DXF é um ponto de partida para a máquina. Teste uma peça antes de cortar o lote, porque cada CNC tem as suas configurações de ferramenta.

## Etiquetas

**Etiquetas**: uma etiqueta com QR code para cada peça, para colar na peça cortada.

1. Escolha o **Papel**: **A4 (3 × 8)** ou **Térmica 100 × 50 mm**.
2. Clique em **Abrir para imprimir**.
3. Imprima pela janela do navegador.

## CorteCloud

**CorteCloud**: copia as peças no formato do modelo de importação do CorteCloud. Clique em **Copiar peças**, abra o CorteCloud e cole em **Importar peças**. Na primeira vez, vincule cada material e cada fita ao material correspondente no CorteCloud. A coluna Complemento traz o código da peça, o mesmo das etiquetas.

## Book técnico

**Book técnico**: um documento com o croqui cotado de cada módulo, as peças, as ferragens e os planos de corte, para a fábrica. Clique em **Abrir para imprimir**.

## Ordens de produção

Quando o cliente aprova um orçamento, o Esquadro cria uma ordem de produção. Ela guarda os arquivos daquela versão aprovada, mesmo que você altere o projeto depois.

1. Abra o menu **Empresa** e clique em **Produção** (no celular e no tablet, no **Menu**). A opção aparece para o dono, os projetistas e a produção.
2. O painel **Ordens de produção** mostra as abas **A fazer**, **Em produção**, **Pronta**, **Entregue** e **Cancelada**, cada uma com a quantidade de ordens.
3. Cada ordem mostra o código, o nome do projeto e a versão da proposta.
4. Para avançar a ordem, clique em **Iniciar produção**, depois em **Marcar pronta** e por fim em **Marcar entregue**.
5. Para encerrar uma ordem sem produzir, clique em **Cancelar**.
6. Clique em **Atualizar** para ver as ordens mais recentes. Para voltar ao editor, clique no **X** do painel ou tecle Esc.

Só o dono e a produção mudam o estado das ordens. Os projetistas acompanham a fila.

Em cada ordem, os arquivos estão separados pelo que a oficina vai fazer:

- **Imprimir**: **Etiquetas** e **Book técnico**.
- **Cortar**: **Plano de corte (CSV)** e **CorteCloud (TXT)**.
- **Usinar na CNC**: **DXF das chapas** e **DXF por peça (ZIP)**.

Eles saem sempre da versão aprovada.

## Próximo passo

Veja quem pode fazer o quê em [Equipe e plano](equipe-e-plano.md).
