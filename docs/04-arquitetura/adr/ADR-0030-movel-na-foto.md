# ADR-0030 — Móvel na foto: calibração por um retângulo marcado no chão, tudo no navegador

- Status: Aceito
- Data: 2026-12-06
- Refina: [ADR-0029](ADR-0029-realidade-aumentada-no-navegador.md) (modelo da realidade aumentada) e [ADR-0028](ADR-0028-rascunho-por-fotos.md) (preparo de fotos)
- Requisitos: RF-092; SPEC-008 R17–R25; Z46

## Contexto
1. A realidade aumentada da F7 só funciona com o cliente dentro do cômodo, com o celular na mão. Muitas vendas acontecem longe da obra, a partir de fotos que o cliente manda.
2. Uma foto não tem escala nem a posição da câmera. Para desenhar o móvel em perspectiva certa, é preciso estimar a câmera e a escala do chão.
3. Foto de casa é dado pessoal (LGPD). A F5.7 já prepara fotos no navegador (redimensiona e descarta o EXIF) e extrai quadros de vídeo.
4. O modelo da realidade aumentada (`cenaAr`) já existe no core, em metros e com as cores do catálogo.

## Opções consideradas
1. Calibração automática por IA (estimar profundidade e chão pela foto). Isso gasta crédito, manda a foto ao provedor e dá escala incerta.
2. **Calibração pelo usuário: ele marca os 4 cantos de um retângulo no chão e informa as duas medidas. A homografia dá a câmera (distância focal, rotação e posição), e o desenho é feito no navegador com three.js.**
3. Pedir só uma medida conhecida, como a largura de uma parede, e pontos de fuga. Isso é mais difícil para o usuário e menos estável numa foto de celular.

## Decisão
Opção 2.
1. **Matemática no core:** a homografia (DLT normalizada), a distância focal pelas duas restrições da homografia, a rotação ortonormalizada e a conversão de toque para chão ficam em `packages/core/src/foto/`. São funções puras, testadas por propriedade com câmeras sintéticas (Z46). O centro óptico fica no centro da imagem e os pixels são quadrados, o que vale para fotos de celular sem recorte.
2. **Recusa em vez de chute:** marcação degenerada ou campo de visão implausível dá erro com uma orientação ("fotografe mais de lado", "confira as medidas"). Com marcação imprecisa, a tela avisa.
3. **Desenho no web:** o three.js desenha as malhas da `cenaAr` com a câmera estimada, por cima da foto, com sombra de contato. O diálogo fica num chunk à parte, carregado no clique.
4. **Nada no servidor:** a foto, a marcação e a imagem final ficam no aparelho. A imagem final leva a frase "Simulação…", para não virar promessa de medida, e não leva nome de cliente.
5. **Sem crédito de IA:** a função não chama modelo nenhum.

## Consequências
- (+) Funciona com qualquer foto do cliente, sem crédito e sem a foto sair do aparelho.
- (+) A escala vem de medidas que o usuário conhece, e o erro de reprojeção é mostrado.
- (+) O mesmo modelo da realidade aumentada vale para a foto, sem uma terceira conta de geometria.
- (−) O usuário precisa de um retângulo de medidas conhecidas no chão (tapete, pisos, fita crepe).
- (−) Fotos recortadas ou com lente grande-angular muito distorcida estimam a câmera pior. O aviso de imprecisão aparece nesses casos.
- (−) Não há oclusão: um objeto real na frente do móvel aparece atrás dele na imagem.

## Confirmação
- `packages/core/test/foto.prop.test.ts`: Z46 (focal e altura com erro ≤ 1%, reprojeção ≤ 1 px, determinismo).
- `packages/core/test/foto.test.ts`: recusas do R20 e robustez a ruído de ±2 px.
- `apps/web/test/movel-na-foto.test.ts` e `apps/web/e2e/movel-na-foto.spec.ts`: marcação, arraste, giro, imagem final e carregamento só no clique.
- Conferência do Bronks com uma foto real e um móvel medido com trena, registrada no `F7-plano.md`.
