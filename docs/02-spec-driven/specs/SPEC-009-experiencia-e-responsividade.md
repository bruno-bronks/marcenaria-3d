# SPEC-009 — Experiência e responsividade

| Campo | Valor |
|---|---|
| Status | Aceita (pedido do Bronks em 2026-12-07) |
| Versão | 1.1 |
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
| T-SPEC-009-06 | Painéis da empresa: abrir, salvar, fechar com confirmação e foco |

## 4. Decisões de implementação (F9.1)
- **D1. A tela é uma coluna da altura da janela.** A barra e os avisos ficam fixos; só o conteúdo abaixo deles rola. Assim nada cobre a barra ou o 3D. Em telas muito baixas, a página inteira rola em vez de espremer o 3D. O CSS está em `apps/web/src/editor.css`.
- **D2. O aviso de exclusão da conta fica acima da barra.** Menus e gaveta abrem da barra para baixo e nunca o cobrem. Os outros avisos ficam abaixo da barra.
- **D3. Nada é desmontado ao mudar de faixa.** O CSS esconde os painéis. Na compacta, a folha divide a altura com o 3D, que encolhe e continua mostrando o móvel; com o aparelho deitado, a folha vai para o lado.
- **D4. O ângulo da câmera se abre em palcos mais altos que largos**, para o ambiente caber. A posição da câmera não muda.
- **D5. As ferramentas seguem a largura do palco, não a da tela**, porque ele muda com os painéis. Por isso há limites próprios (560, 800 e 960 px) além de 768 e 1200.
- **D6. As abas dos Documentos aparecem no pé da tela** nas faixas média e ampla. Escolher uma delas rola até o conteúdo.
- **D7. Na compacta, um painel da empresa aparece sozinho na tela** (Produção, Empresa, Equipe ou Plano), até a F9.2.
- **D8. Esc fecha uma coisa por vez:** diálogo ou menu, depois a folha, depois a seleção. Delete não apaga módulo com o foco na barra, na navegação, nos documentos ou com um diálogo aberto.
- **D9. O item "Empresa" passou a se chamar "Dados da empresa"**, para não repetir o nome do menu; "Novo" virou "Novo projeto".

## Histórico
- v1.1 (2026-12-07) — F9.1: decisões de implementação.
- v1.0 (2026-12-07) — Especificação inicial.
