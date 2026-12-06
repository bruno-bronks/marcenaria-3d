# ADR-0029 — Realidade aumentada no navegador: GLB e USDZ gerados pelo core, `<model-viewer>` sem servidor

- Status: Aceito
- Data: 2026-12-06
- Refina: [ADR-0005](ADR-0005-core-compartilhado.md) (core compartilhado)
- Requisitos: RF-090, RF-091; SPEC-008; Z45

## Contexto
1. O editor desenha o 3D com three.js, e a montagem das peças (`layoutModulo`) é uma função pura que mora em `apps/web/src/viewer/`.
2. O link público da proposta já recebe a `cena` da versão emitida (ambiente, módulos e cores dos materiais), sem login.
3. Os celulares abrem realidade aumentada pelo navegador de três jeitos:
   - o **WebXR** do Chrome no Android aceita um modelo carregado na página;
   - o **AR Quick Look** do iPhone abre um USDZ, inclusive de uma URL `blob:`;
   - o **Scene Viewer** do Android só abre um arquivo numa URL HTTPS pública.
4. O iPhone não abre glTF na realidade aumentada, e não há escritor de USDZ mantido em JavaScript puro que caiba no core (o `USDZExporter` do three.js depende do three.js e do DOM).
5. O core proíbe relógio e acaso, e o mesmo projeto precisa dar o mesmo resultado no Node e no navegador.

## Opções consideradas
1. Gerar os arquivos no servidor (`producao-svc`), guardar e servir por URL assinada. Isso cobre o Scene Viewer, mas pede rota nova, armazenamento, expiração e contrato novo.
2. **Gerar GLB e USDZ no core, no navegador, e mostrar com o `<model-viewer>` nos modos `webxr` e `quick-look`.**
3. Exportar com os exportadores do three.js no editor. Isso deixa a proposta pública dependente do visualizador do editor e cria uma segunda conta de geometria fora do core.

## Decisão
Opção 2.
1. **Core:** `layoutModulo` passa para `packages/core/src/ar/`, e o editor passa a importá-la de lá. Junto dela entram `cenaAr`, `escreverGlb` e `escreverUsdz`, sem dependência nova. O GLB e o zip do USDZ são formatos simples: JSON e binário alinhados, e zip sem compressão com CRC-32 próprio. O core continua puro: data do zip fixa e ordem fixa.
2. **Geometria:** só caixas (peças, pés e puxadores), em metros, com Y para cima e cores do catálogo. É o que a conferência de tamanho precisa, e mantém o arquivo pequeno.
3. **Visualizador:** `@google/model-viewer` (Apache-2.0), fixado no lockfile e carregado por `import()` só no clique. Ele detecta o suporte (`canActivateAR`) e, sem suporte, mostra o 3D interativo.
4. **Sem servidor:** nenhuma rota, nenhum arquivo guardado e nenhum campo novo no contrato da API. A CSP do `web` ganha só o que o componente precisa para ler URLs `blob:`.
5. **Scene Viewer fora:** o Android sem WebXR fica com o 3D interativo. Se o Bronks encontrar clientes nessa situação, a opção 1 volta como incremento próprio.

## Consequências
- (+) A mesma revisão dá o mesmo arquivo no editor e na proposta, com as medidas conferidas por propriedade (Z45).
- (+) Nada muda no servidor e na VPS, e o deploy é só do `web`.
- (+) O cliente vê o móvel em casa sem instalar aplicativo nem criar conta.
- (−) O modelo é de caixas com cor lisa, sem veio de madeira, sem cantos arredondados e sem ferragens finas.
- (−) O USDZ não tem validador em JavaScript. A estrutura é testada no core, e a prova final é abrir no iPhone.
- (−) O Android sem WebXR (navegadores que não são o Chrome, aparelhos sem ARCore) não abre a realidade aumentada.
- (−) O `<model-viewer>` acrescenta cerca de 1 MB ao primeiro clique, fora do carregamento inicial.

## Confirmação
- `packages/core/test/ar.prop.test.ts`: Z45 (medidas ±1 mm, centralização e determinismo).
- `packages/core/test/ar-glb.test.ts`: validador glTF da Khronos (`gltf-validator`, só em desenvolvimento) sem erros.
- `packages/core/test/ar-usdz.test.ts`: zip sem compressão, alinhamento de 64 bytes e CRC conferido.
- `packages/core/test/pureza.test.ts` continua passando com o novo módulo.
- `apps/web/e2e/ver-no-espaco.spec.ts`: botão no editor e na proposta, carregamento só no clique.
- Conferência do Bronks no Android e no iPhone, com trena, registrada no `F7-plano.md`.
