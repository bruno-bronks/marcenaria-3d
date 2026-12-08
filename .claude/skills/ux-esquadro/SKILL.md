---
name: ux-esquadro
description: Habilidades de UX e interface para o Esquadro 3D (apps/web, Svelte 5) — diagnóstico visual com capturas e medidas, layout responsivo (celular, tablet, desktop), menus responsivos, formulários, acessibilidade WCAG 2.2 AA, textos de interface e verificação. Use SEMPRE que o pedido for melhorar tela, interface, usabilidade, responsividade, menu, celular, acessibilidade ou experiência do usuário no Esquadro.
---

# UX do Esquadro 3D

Quem usa: o **marceneiro**, muitas vezes na oficina ou na casa do cliente, com uma mão no celular; o **projetista**, no computador; a **produção**, que consulta ordens e etiquetas; e o **cliente final**, que só vê a proposta no celular. Em cada tela, pergunte: o que essa pessoa veio fazer, e quantos toques isso leva?

Requisitos: `docs/02-spec-driven/specs/SPEC-009-experiencia-e-responsividade.md`. Ela vence esta skill se houver diferença.

## 1. Método (nesta ordem)
1. **Veja antes de mexer.** Rode o medidor e **abra as imagens com Read**. Não se melhora uma tela que não se viu.
   ```bash
   node .claude/skills/ux-esquadro/medir.mjs --saida <pasta-temporaria> [--url http://127.0.0.1:4173] [--papel dono] [--tema dark] [--sem-login]
   ```
   Ele fotografa em 360, 768, 1024, 1280 e 1440 px e mede rolagem lateral, altura da barra, alvos de toque pequenos e posição do 3D. Precisa do app no ar (`vite build && vite preview` em `apps/web`).
2. **Nomeie o problema pela tarefa**, não pelo gosto: "para mudar a largura no celular é preciso rolar 2.200 px" e não "está feio".
3. **Mude o mínimo que resolve**, pelos tokens e classes que já existem.
4. **Veja de novo**, nos mesmos tamanhos e nos dois temas, e compare. Interaja: abra menus, selecione um módulo, gire o 3D.
5. **Trave com teste** Playwright (tamanho de tela + comportamento + axe).

## 2. Faixas de largura
| Faixa | Largura | Editor |
|---|---|---|
| Compacta | < 768 px | 3D na tela toda, barra inferior, painéis em folha que sobe de baixo |
| Média | 768–1199 px | 3D + um painel lateral com abas |
| Ampla | ≥ 1200 px | Três colunas |

- Escreva o CSS a partir do compacto, com `min-width`. Use só 768 e 1200: um terceiro valor precisa de motivo no comentário.
- Use `100dvh` com `100vh` de reserva: a barra do navegador do celular muda de altura. Respeite `env(safe-area-inset-*)`.
- Prefira layout em CSS a `matchMedia` em JavaScript. Se precisar de JS, uma fonte única de verdade em `src/lib/`.
- Nunca duplique um componente no DOM para celular e desktop: ids repetidos, estado divergente e testes ambíguos.
- **O canvas 3D não pode ser desmontado ao mudar de faixa** nem ao abrir painel: perderia a câmera e recriaria o WebGL.

## 3. Menus
- **No máximo uma ação principal por tela.** Doze botões iguais não têm hierarquia: agrupe por tarefa (projeto, empresa, conta).
- Menu suspenso de ações: botão com `aria-expanded` e `aria-controls`, lista de botões e links comuns. Só use `role="menu"` se implementar setas, Home, End e a digitação; senão, é promessa falsa ao leitor de tela.
- Gaveta e folha modais: `<dialog>` com `showModal()` (foco preso, Esc e fundo inerte de graça). Não modal, sobre o 3D: `aria-label`, botão Fechar e Esc.
- Ao fechar, o foco **volta para quem abriu**. Escolher um item fecha o menu. Toque fora fecha.
- O item atual leva `aria-current`. Ícone sozinho leva `aria-label`; na barra inferior, **ícone com texto** sempre.
- Nada essencial só em `hover` ou `title`: não existe no toque.

## 4. Toque e formulários
- Alvo de toque: **44 × 44 px** na faixa compacta e em `pointer: coarse`; mínimo absoluto 24 px (WCAG 2.5.8).
- Campos com **fonte ≥ 16 px** no celular, senão o iOS dá zoom sozinho. Medidas: `inputmode="numeric"` (ou `decimal`).
- Rótulo sempre visível; placeholder não é rótulo. Erro ao lado do campo, dizendo como corrigir, ligado por `aria-describedby`.
- O teclado do celular cobre metade da tela: o campo em foco e o botão de salvar precisam continuar alcançáveis.
- Ação destrutiva longe da principal e com confirmação ou desfazer.
- O 3D usa `touch-action: none`: deixe sempre uma área fora dele para rolar a página.

## 5. Conteúdo
- **Tabela** no celular: cartões quando se lê linha a linha; rolagem dentro da própria caixa (focável, com rótulo) quando se compara colunas. A página nunca rola de lado.
- **Estados**: vazio (diz o próximo passo), carregando, erro (diz o que fazer), sem conexão e sem permissão.
- **Textos**: pt-BR, verbo no botão ("Salvar perfil", não "OK"), sem jargão de programador, sem culpar o usuário. Medidas em mm, dinheiro em R$.

## 6. Identidade visual
Só os tokens de `src/prototipo.css` (`--bg`, `--surface`, `--ink`, `--muted`, `--line`, `--pencil`, `--blue`, `--danger`, `--ok`). Amarelo-lápis = seleção e destaque; azul = ação principal. Fontes Barlow e Barlow Condensed, já locais.
- Nenhuma cor fixa, gradiente, emoji como ícone ou biblioteca de UI nova. Ícones em SVG de traço, como os de `src/lib/icones.ts`.
- Animação só para explicar mudança (≤ 200 ms) e desligada em `prefers-reduced-motion`.
- CSP estrita: sem origem externa. O editor funciona offline: nada novo pode depender da rede.

## 7. Acessibilidade (WCAG 2.2 AA)
Contraste 4,5:1 (3:1 em texto grande e componentes), nos dois temas · tudo por teclado · foco visível e não coberto por barra fixa · ordem de foco igual à visual · zoom de 200% sem perder função e 320 px sem rolagem lateral · mudança de estado anunciada · cor nunca é o único sinal. O axe pega só parte disso: teste o teclado também.

## 8. Pronto quando
- [ ] Capturas antes/depois **olhadas** nos cinco tamanhos, claro e escuro.
- [ ] Sem rolagem lateral em 320, 360, 768, 1024, 1280 e 1440 px.
- [ ] Nenhuma função que existia sumiu (inclusive por papel: dono, projetista, produção, leitura, demonstração).
- [ ] E2E novo da faixa compacta e os antigos passando. Teste antigo só muda se o caminho na tela mudou de propósito; nunca para esconder defeito.
- [ ] axe sem violação com menus abertos e fechados.
- [ ] `docs/ajuda/` atualizada se o caminho de alguma função mudou.
