# SPEC-009 — Experiência e responsividade

| Campo | Valor |
|---|---|
| Status | Aceita (pedido do Bronks em 2026-12-07) |
| Versão | 1.3 |
| Requisitos | RNF-050, RNF-052 |
| Plano | [F9](../../14-roadmap/F9-plano.md) |

## 1. Contexto
O editor foi desenhado para telas de 1280 px ou mais. Medido em 2026-12-07, com um dono conectado:

| Largura | Barra do topo | Altura da página | Começo do 3D | Começo das propriedades |
|---|---|---|---|---|
| 360 px | 276 px | 4.068 px | 276 px | 2.275 px |
| 768 px | 144 px | 3.425 px | 144 px | 2.219 px |
| 1024 px | 99 px | 3.084 px | **1.539 px** | 2.015 px |
| 1440 px | 99 px | 1.758 px | 99 px | 99 px |

- No celular, a barra ocupa um terço da tela, as ferramentas cobrem o 3D e editar um módulo exige rolar a página inteira.
- Entre 981 e 1100 px, duas regras de CSS se contradizem e o 3D vai para baixo dos painéis.
- Na barra, doze botões têm o mesmo peso. Produção, Empresa, Equipe e Plano abrem no fim da página.
- O estado vazio das propriedades aparece espremido, com o título ao lado do texto.

## 2. Requisitos

### Faixas
- **R1.** Três faixas: **compacta** (< 768 px), **média** (768–1199 px) e **ampla** (≥ 1200 px).
- **R2.** Nenhuma página rola de lado em 320 px ou mais. Só caixas próprias (tabelas, abas) podem rolar por dentro.
- **R3.** Nenhuma função some por causa do tamanho da tela; muda só o caminho até ela.

### Barra e menus
- **R4.** A barra do topo tem uma linha só, com até 64 px, em todas as faixas. Traz marca, nome do projeto, situação da nuvem, desfazer e refazer.
- **R5.** As outras ações ficam agrupadas: **Projeto** (Novo, Projetos, Exportar, Importar), **Empresa** (Produção, Empresa, Equipe, Plano, conforme o papel) e **conta** (Ajuda, tema, sair). Na faixa ampla, menus suspensos; nas outras, um botão **Menu** que abre uma gaveta com os grupos.
- **R6.** Menus funcionam por teclado e toque: Esc e toque fora fecham, escolher fecha, e o foco volta ao botão.
- **R7.** Quem está sem login continua vendo **Entrar** e **Criar conta** sem abrir menu na faixa ampla e, nas outras, pelo menos **Entrar**.

### Editor
- **R8.** Compacta: o 3D ocupa a área entre a barra do topo e uma **barra inferior** com **3D, Montar, Propriedades e Documentos**. Montar (módulos, catálogo, ambiente) e Propriedades abrem numa folha sobre o 3D, que continua visível em parte. Documentos ocupa a tela.
- **R9.** Compacta: tocar num módulo do 3D não cobre a cena sozinho; aparece um atalho **Editar <nome do módulo>** que abre as propriedades.
- **R10.** Média: 3D e um painel lateral com as abas Montar e Propriedades. Ampla: três colunas.
- **R11.** As ferramentas do 3D ocupam no máximo uma linha sobre a cena na faixa compacta, com as menos usadas num botão **Ferramentas**. "Ver no meu espaço" e "Móvel na foto" continuam achados em até dois toques.
- **R12.** Mudar de faixa, girar o aparelho ou abrir painéis não recria o 3D nem perde câmera, seleção ou texto digitado.

### Painéis e páginas
- **R13.** Produção, Empresa, Equipe e Plano abrem sobre o editor (tela cheia na compacta, painel lateral nas outras), com título, Fechar e foco. Fechar com alteração não salva pede confirmação.
- **R14.** Tabelas usam cartões ou rolagem interna na faixa compacta. O total do orçamento fica alcançável sem rolar tudo.
- **R15.** Cadastro, proposta, ajuda, termos e privacidade seguem as mesmas regras.

### Toque, texto e acessibilidade
- **R16.** Na faixa compacta, e em aparelhos de toque nas demais: alvos de 44 × 44 px e campos com fonte de 16 px ou mais.
- **R17.** Estados vazio, carregando, erro, sem conexão e sem permissão dizem o próximo passo.
- **R18.** WCAG 2.2 AA nos dois temas, com menus abertos e fechados.

## 3. Testes de aceitação
| Teste | Cobre |
|---|---|
| T-SPEC-009-01 | Sem rolagem lateral em 320, 360, 768, 1024, 1280 e 1440 px; barra com até 64 px |
| T-SPEC-009-02 | Menus por teclado e toque, por papel e sem login; todas as ações antigas alcançáveis |
| T-SPEC-009-03 | Compacta: montar, selecionar, editar medida e ver o orçamento só pela barra inferior |
| T-SPEC-009-04 | Câmera, seleção e canvas preservados ao mudar de faixa e abrir painéis |
| T-SPEC-009-05 | axe sem violações nas três faixas, claro e escuro, menus abertos |
| T-SPEC-009-06 | Painéis da empresa: abrir, salvar, fechar com confirmação e foco; documentos no celular (`apps/web/e2e/paineis.spec.ts`) |
| T-SPEC-009-07 | Páginas públicas nas três faixas e em 320 px: sem rolagem lateral, alvos, axe claro e escuro; resposta da proposta sempre à mão (`apps/web/e2e/paginas.spec.ts`) |
| T-SPEC-009-08 | Primeiro uso: aparece uma vez, não cobre botões, dispensa e não volta, inclusive sem rede (`apps/web/e2e/paginas.spec.ts`) |

## 4. Decisões de implementação

### F9.1
- **D1. A tela é uma coluna da altura da janela.** A barra e os avisos ficam fixos; só o conteúdo abaixo deles rola. Assim nada cobre a barra ou o 3D. Em telas muito baixas, a página inteira rola em vez de espremer o 3D. O CSS está em `apps/web/src/editor.css`.
- **D2. O aviso de exclusão da conta fica acima da barra.** Menus e gaveta abrem da barra para baixo e nunca o cobrem. Os outros avisos ficam abaixo da barra.
- **D3. Nada é desmontado ao mudar de faixa.** O CSS esconde os painéis. Na compacta, a folha divide a altura com o 3D, que encolhe e continua mostrando o móvel; com o aparelho deitado, a folha vai para o lado.
- **D4. O ângulo da câmera se abre em palcos mais altos que largos**, para o ambiente caber. A posição da câmera não muda.
- **D5. As ferramentas seguem a largura do palco, não a da tela**, porque ele muda com os painéis. Por isso há limites próprios (560, 800 e 960 px) além de 768 e 1200.
- **D6. As abas dos Documentos aparecem no pé da tela** nas faixas média e ampla. Escolher uma delas rola até o conteúdo.
- **D7. Na compacta, um painel da empresa aparece sozinho na tela** (Produção, Empresa, Equipe ou Plano), até a F9.2. *Substituída por D10.*
- **D8. Esc fecha uma coisa por vez:** diálogo ou menu, depois a folha, depois a seleção. Delete não apaga módulo com o foco na barra, na navegação, nos documentos ou com um diálogo aberto.
- **D9. O item "Empresa" passou a se chamar "Dados da empresa"**, para não repetir o nome do menu; "Novo" virou "Novo projeto".

### F9.2
- **D10. Os painéis da empresa usam uma moldura única** (`PainelLateral.svelte`), um por vez. Na compacta, o painel toma a tela, inclusive a barra do topo. Nas outras faixas, fica à direita, abaixo da barra, e dá para trocar de painel pelo menu. Com o painel aberto, o editor fica inerte e os atalhos dele não agem.
- **D11. O painel não é um `<dialog>` modal.** Um modal vai para a camada superior do navegador: cobriria o aviso de exclusão da conta e deixaria o botão Assinar sem ação. Quem isola o editor é o atributo `inert`, que nunca alcança o aviso.
- **D12. Diálogos modais começam abaixo do aviso de exclusão**, inclusive os de tela cheia (Ver no meu espaço, Móvel na foto e a chapa ampliada) e o fundo escurecido deles, pela variável `--topo-legal`. O aviso fica legível, mas o Assinar só age depois de fechar o diálogo. A gaveta Menu é exceção: tocar no Assinar fecha a gaveta e abre o Plano no mesmo toque.
- **D13. Fechar ou trocar de painel com alteração não salva pergunta** "Sair sem salvar?", com o foco em "Continuar editando". Vale para os dados da empresa, o convite digitado e os papéis mudados. Recarregar ou sair da página também pergunta. Se a sessão terminar, o painel fecha sem perguntar.
- **D14. No orçamento, o preço vem primeiro.** Na compacta, o total fica preso ao pé da tela. Nas outras faixas, o resumo acompanha a rolagem ao lado dos detalhes, e "Emitir orçamento" é a única ação principal.
- **D15. Tabelas:** a lista de material vira cartões na compacta, com filtro por módulo. As demais rolam dentro da própria caixa, que só entra na ordem do Tab quando há o que rolar.
- **D16. A chapa do plano de corte amplia em tela cheia**, com o código em todas as peças e a lista delas. O desenho usa papel claro nos dois temas, como as etiquetas, para o texto ser legível sobre a cor do material.
- **D17. As abas mostram uma seta quando há mais ao lado** e respondem às setas do teclado.

### F9.3
- **D18. A proposta é da marcenaria.** Logo, nome e cor dela vêm no topo; a marca do Esquadro vai para o rodapé. Na compacta, **Aprovar proposta** e **Pedir ajuste** ficam presos ao pé da tela; nas outras faixas, o valor e a resposta acompanham a rolagem. Tocar em Aprovar só abre a confirmação, que repete o projeto e o valor, e a tecla Enter não confirma. O fluxo, os textos da confirmação e os dados enviados não mudaram.
- **D19. O 3D da proposta vem depois do conteúdo** e não prende a rolagem: no toque, arrastar para cima ou para baixo rola a página e arrastar de lado gira. Sem 3D, o espaço dele some. Telefone e e-mail da marcenaria só viram link se forem um telefone ou um endereço simples. A cor da marca só é usada com contraste AA.
- **D20. Primeiro uso: um quadro de três frases no pé da cena**, sem foco preso e sem véu. Some para sempre com **Entendi**, **Começar o meu**, a primeira mudança no projeto ou a abertura de outro. Fica guardado no navegador (IndexedDB), então vale sem rede. Quem já usava o editor não o vê. Com o projeto vazio, quem orienta é o botão da cena: na compacta ele abre Montar; nas outras faixas, onde o painel já está à vista, mostra ali mesmo os módulos para escolher.
- **D21. Ajuda e documentos legais seguem sem JavaScript.** Na compacta, o índice da ajuda é a lista de temas e cada tema tem "Todos os temas"; "Nesta página" leva às seções. Não há busca: exigiria script, e a do navegador resolve. O texto dos documentos legais não mudou.
- **D22. Na compacta, as peças da lista de material vêm agrupadas por módulo e recolhidas.** Nas outras faixas, a tabela é corrida.
- **D23. Nas ordens de produção, os arquivos ficam separados por tarefa** (Imprimir, Cortar, Usinar na CNC). O painel da empresa passou a se chamar "Dados da empresa", como no menu.
- **D24. O realce de passar o mouse só vale com mouse.** No toque, o último botão tocado ficava cinza, como desabilitado. O espaço entre palavras cresceu um pouco, porque o da Barlow é estreito e os textos pareciam colados.

## Histórico
- v1.3 (2026-12-08) — F9.3: páginas, primeiro uso e acabamento (D18 a D24).
- v1.2 (2026-12-08) — F9.2: painéis e documentos (D10 a D17).
- v1.1 (2026-12-07) — F9.1: decisões de implementação.
- v1.0 (2026-12-07) — Especificação inicial.
