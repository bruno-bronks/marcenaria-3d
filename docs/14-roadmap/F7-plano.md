# F7 — Ver no meu espaço e móvel na foto (plano)

| Campo | Valor |
|---|---|
| Status | F7.1 e F7.2 no ar (2026-12-06); F7.3 (móvel na foto) entregue; faltam as conferências com trena no celular (T-SPEC-008-07) e com foto real (T-SPEC-008-11) |
| Requisitos | RF-090, RF-091, RF-092 |
| Especificação | [SPEC-008](../02-spec-driven/specs/SPEC-008-realidade-aumentada.md), [ADR-0029](../04-arquitetura/adr/ADR-0029-realidade-aumentada-no-navegador.md), Z45; [ADR-0030](../04-arquitetura/adr/ADR-0030-movel-na-foto.md), Z46 |
| Critério de saída | O Bronks abre uma proposta real no próprio celular, posiciona o móvel no cômodo e confere o tamanho com a trena; arquivos determinísticos; medidas do modelo iguais às do projeto com tolerância de 1 mm |

## 1. Achados ao preparar o plano

| # | Achado | Tratamento |
|---|---|---|
| A1 | A montagem 3D das peças (`layoutModulo`) já é uma função pura, mas mora no editor (`apps/web/src/viewer/layout.ts`). | Ela passa para o core, e o editor passa a importá-la de lá. O 3D do editor e o arquivo de realidade aumentada saem da mesma conta. |
| A2 | O link público da proposta já recebe `cena` (ambiente, módulos e cores dos materiais) da versão emitida (`visaoDoCliente`). | O arquivo é gerado no navegador, a partir dessa cena. Não há rota nova, nada é guardado no servidor e o contrato da API não muda. |
| A3 | O Scene Viewer do Android exige uma URL HTTPS pública para o arquivo. O WebXR do Chrome no Android e o AR Quick Look do iPhone aceitam um arquivo gerado na página. | O visualizador é o `<model-viewer>` (Google, Apache-2.0), com os modos `webxr` e `quick-look`. O Android usa WebXR, e o iPhone recebe o USDZ. Aparelho sem suporte vê o 3D interativo do próprio componente. |
| A4 | O iPhone só abre USDZ, e não há validador oficial em JavaScript. | O core gera o USDZ (zip sem compressão, alinhado em 64 bytes, com um `.usda` em texto), com teste de estrutura. A validação final é a abertura no iPhone do Bronks. |
| A5 | O core proíbe relógio e acaso (teste de pureza). | Os dois arquivos não têm data nem número aleatório, e a ordem é fixa: a mesma revisão gera os mesmos bytes. |

## 2. Incrementos

| Incremento | Entrega | Depende do Bronks? |
|---|---|---|
| F7.1 — Modelo no core | `layoutModulo` no core; `cenaAr` (peças em metros, pés e puxadores, materiais pela cor do catálogo, origem no centro da base do conjunto); `escreverGlb` e `escreverUsdz` determinísticos; testes de medida (1 mm), de determinismo e do validador glTF da Khronos | Não |
| F7.3 — Móvel na foto (pedido do Bronks em 2026-12-06) | `calibrarFoto` no core (homografia, focal, pose; Z46); diálogo "Móvel na foto" no editor e na proposta: foto ou quadro de vídeo, marcação do retângulo no chão, móvel arrastável por cima, imagem PNG para salvar ou compartilhar | Conferir com uma foto real e um móvel medido |
| F7.2 — Botão no editor e na proposta | "Ver no meu espaço" no editor (projeto inteiro ou o módulo selecionado) e no link público da proposta; `<model-viewer>` carregado só no clique; 3D interativo quando o aparelho não tem realidade aumentada | Testar no celular (Android e iPhone) e conferir com a trena |

## 3. Fora da F7
- Paredes, piso, portas e janelas do ambiente no modelo: o móvel é posicionado no cômodo real.
- Texturas de madeira com imagem: a cor do catálogo basta para a conferência de tamanho; a textura entra se o Bronks pedir.
- Scene Viewer com URL pública assinada, para navegadores Android sem WebXR.
