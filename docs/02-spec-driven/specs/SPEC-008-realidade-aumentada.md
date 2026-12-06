# SPEC-008 — Ver no meu espaço (realidade aumentada no navegador)

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.1) |
| Requisitos | RF-090, RF-091 |
| Contexto | Projeto (editor) + Comercial (proposta pública) |
| Serviço | `packages/core` (modelo e arquivos), `apps/web` (botão e visualizador). Nenhum serviço de servidor muda. |
| Arquitetura | [ADR-0029](../../04-arquitetura/adr/ADR-0029-realidade-aumentada-no-navegador.md), Z45 ([especificação formal](../../03-notacao-z/especificacao-formal.md)) |
| Plano | [F7-plano.md](../../14-roadmap/F7-plano.md) |

## 1. Objetivo
O cliente e o marceneiro apontam o celular para o cômodo e veem o móvel em tamanho real, com as cores do catálogo. Isso serve para conferir se o móvel cabe e se combina com o ambiente, sem instalar aplicativo e sem óculos.

## 2. Regras

### Modelo (core)
- **R1 — Mesma montagem do 3D.** A posição de cada peça sai de `layoutModulo`, que passa de `apps/web/src/viewer/layout.ts` para o core (`packages/core/src/ar/layout.ts`). O editor passa a importá-la do core, e o 3D do editor e o arquivo de realidade aumentada saem da mesma conta.
- **R2 — `cenaAr`.** `cenaAr(entrada, opcoes?)` recebe `{ modulos: Modulo[]; cor: (ref) => { cor; tex } | undefined }` e, opcionalmente, `{ moduloId }`. Ela devolve `CenaAr { malhas: MalhaAr[]; materiais: MaterialAr[]; caixa: { min: Vec3; max: Vec3 } }`.
  - Cada peça vira uma caixa com o `tamanho` do layout. Os pés de cada módulo viram caixas de 40 × alturaPé × 40 mm. Os puxadores que não são cava viram caixas de 160 × 12 × 22 mm na face da frente.
  - O resultado fica em **metros**, com Y para cima, que é a convenção do glTF.
  - A pose é a fechada: explosão 0 e portas e gavetas fechadas.
  - A rotação de cada módulo (`rot`) e a posição (`x`, `y`, `z`) seguem o editor.
- **R3 — Origem no chão.** O conjunto é deslocado só em X e Z, para que o centro da caixa envolvente fique em X = 0 e Z = 0. Em Y nada muda: Y = 0 é o piso do projeto. Um aéreo continua na altura em que foi desenhado (`y`), e o visualizador põe Y = 0 no piso real.
- **R4 — Recorte.** Com `moduloId`, só aquele módulo entra, e ele é centralizado do mesmo jeito, mantendo a altura do piso. Um `moduloId` inexistente devolve um erro (`AR_MODULO_INEXISTENTE`). Um projeto sem módulos devolve um erro (`AR_PROJETO_VAZIO`).
- **R5 — Materiais.** Há um material por referência usada, com a cor do catálogo. Uma referência sem item no catálogo recebe o cinza `#cccccc`, como no editor. Os pés são `#2b2b2b`. Os puxadores usam a cor do item do puxador ou `#c9cccf`, com metalicidade 0,7.
  - As cores entram em sRGB e são convertidas para linear no `baseColorFactor` do glTF.
  - A textura com imagem fica fora da v1.
- **R6 — Determinismo (Z45).** A mesma entrada gera os mesmos bytes. Para isso:
  - a ordem segue os módulos, depois as peças pela ordem de `gerarPecas`, depois os pés, depois os puxadores;
  - os materiais ficam em ordem de primeira aparição;
  - os números são arredondados a 0,1 mm antes de entrar no arquivo;
  - não há relógio, acaso, nome de usuário nem identificador da empresa.
- **R7 — Medida fiel (Z45).** Sem contar os puxadores, a caixa envolvente de cada módulo no arquivo tem as medidas reais do móvel montado, que saem de `gerarPecas`, com tolerância de 1 mm:
  - em X, a largura `w`;
  - em Z, a profundidade do móvel: `d` no corpo sem frentes, `d + t` quando há portas ou gavetas (a frente avança a própria espessura) e `t` no painel;
  - X e Z trocam de eixo quando `rot` é 90 ou 270;
  - em Y, de `y` a `y + h`, ou de 0 a `y + h` quando o módulo tem pés.

### Arquivos (core)
- **R8 — GLB.** `escreverGlb(cena) → Uint8Array` gera glTF 2.0 binário:
  - um nó por malha, com a geometria de caixa com 24 vértices (normais por face), índices `UNSIGNED_SHORT`, `POSITION` com `min`/`max` e `NORMAL`;
  - materiais `pbrMetallicRoughness`;
  - `asset.generator = "Esquadro 3D"`.
  - O arquivo passa no validador glTF da Khronos sem erros.
- **R9 — USDZ.** `escreverUsdz(cena) → Uint8Array` gera um zip **sem compressão** (método 0) com um único `modelo.usda` em texto. O `.usda` tem:
  - `upAxis = "Y"` e `metersPerUnit = 1`;
  - um `Xform` raiz `defaultPrim`, uma `Mesh` por malha (pontos, normais, `faceVertexCounts`, `faceVertexIndices`);
  - `UsdPreviewSurface` por material.
  - O início dos dados de cada arquivo do zip é alinhado em 64 bytes (campo extra de preenchimento).
  - O CRC-32 é calculado no core, e a data do zip é fixa (1980-01-01 00:00).
- **R10 — Limite.** Até 40 módulos (o mesmo limite do editor). Um projeto maior devolve `AR_PROJETO_GRANDE`. Os dois arquivos de um projeto de 40 módulos ficam abaixo de 8 MB.

### Tela (web)
- **R11 — Botão no editor.** "Ver no meu espaço" fica na barra do 3D. Sem seleção, ele mostra o projeto inteiro. Com um módulo selecionado, ele pergunta "Projeto inteiro" ou "Só este módulo".
- **R12 — Botão na proposta.** O link público da proposta (`/p/{token}`) mostra "Ver no meu espaço" acima do 3D. Ele usa a `cena` da versão emitida (`visaoDoCliente`) e as cores de `cena.materiais`. Não há rota nova nem campo novo no contrato.
- **R13 — Visualizador.** O `<model-viewer>` (Google, Apache-2.0, versão fixada no lockfile) é carregado só no primeiro clique, num diálogo de tela cheia, com:
  - `ar`, `ar-modes="webxr quick-look"` e `ar-placement="floor"`;
  - `src` = URL `blob:` do GLB e `ios-src` = URL `blob:` do USDZ;
  - `camera-controls`.
  - As URLs são revogadas quando o diálogo fecha.
- **R14 — Sem suporte.** Quando o aparelho não tem realidade aumentada (`canActivateAR` falso), o diálogo mostra o 3D interativo do próprio componente e a frase "Este aparelho não abre a realidade aumentada pelo navegador. No celular, use o Chrome no Android ou o Safari no iPhone."
- **R15 — Medidas estimadas.** Se o projeto tem `room.medidasEstimadas` (SPEC-006 R27), o diálogo mostra também "As medidas deste projeto ainda são estimadas por fotos." O botão continua disponível, porque ver no espaço ajuda a conferir.
- **R16 — Nada no servidor.** Os arquivos nascem e morrem no navegador. Nenhum byte do modelo é enviado, e a CSP só ganha o necessário:
  - `blob:` em `connect-src` (o componente lê o modelo por `fetch`);
  - `worker-src 'self' blob:`, se o componente exigir.

## 3. Fora desta SPEC
- Paredes, piso, portas e janelas do ambiente no modelo.
- Texturas de madeira com imagem.
- Scene Viewer do Android, que exige URL HTTPS pública do arquivo.
- Animação de portas e gavetas na realidade aumentada.

## 4. Exemplos
| Entrada | Saída |
|---|---|
| Módulo 800 × 2000 × 550, `y = 0`, sem pés nem frentes, `rot = 0` | Caixa envolvente 0,800 × 2,000 × 0,550 m (±1 mm), `min.y = 0` |
| Mesmo módulo com portas de 18 mm | Caixa 0,800 × 2,000 × 0,568 m |
| Mesmo módulo sem frentes, com `rot = 90` | Caixa 0,550 × 2,000 × 0,800 m |
| Módulo com pés, `y = 100`, `h = 700` | Caixa de 0 a 0,800 m em Y; pés de cor `#2b2b2b` |
| Aéreo sem pés, `y = 1500`, `h = 700` | Caixa de 1,500 a 2,200 m em Y |
| `moduloId` inexistente | `AR_MODULO_INEXISTENTE` |
| Mesma cena duas vezes | `escreverGlb` e `escreverUsdz` com bytes iguais |

## 5. Testes
| ID | O quê | Onde |
|---|---|---|
| T-SPEC-008-01 | Z45 por propriedade: módulos aleatórios válidos × rotações 0/90/180/270 → caixa de cada módulo = medidas ±1 mm; centro do conjunto em X = Z = 0; Y preservado | `packages/core/test/ar.prop.test.ts` |
| T-SPEC-008-02 | Determinismo: duas execuções com bytes iguais; o teste de pureza continua sem relógio nem acaso | `packages/core/test/ar.prop.test.ts` |
| T-SPEC-008-03 | GLB: cabeçalho, alinhamento de 4 bytes, JSON lido de volta; validador da Khronos (`gltf-validator`) sem erros nos projetos de caracterização | `packages/core/test/ar-glb.test.ts` |
| T-SPEC-008-04 | USDZ: zip lido de volta, método 0, dados alinhados em 64 bytes, CRC conferido, `.usda` com `upAxis`, `metersPerUnit` e uma `Mesh` por malha | `packages/core/test/ar-usdz.test.ts` |
| T-SPEC-008-05 | `layoutModulo` no core devolve o mesmo que o do editor nos projetos de caracterização (caracterização antes da mudança) | `packages/core/test/ar-layout.test.ts` |
| T-SPEC-008-06 | Web: botão no editor (projeto e módulo), botão na proposta pública, diálogo com `model-viewer` carregado só no clique, mensagem sem suporte, URLs revogadas | `apps/web/src/**/*.test.ts`, `apps/web/e2e/ver-no-espaco.spec.ts` |
| T-SPEC-008-07 | Conferência manual: Android (Chrome) e iPhone (Safari), com trena, num projeto real | registro no `F7-plano.md` |
