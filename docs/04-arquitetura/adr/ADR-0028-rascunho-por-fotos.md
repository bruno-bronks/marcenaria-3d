# ADR-0028 — Rascunho por fotos e vídeo: imagens preparadas no navegador, nada guardado, medidas estimadas bloqueiam orçamento e produção

- Status: Aceito
- Data: 2026-12-03
- Refina: [ADR-0023](ADR-0023-ia-svc-opus-saida-estruturada-creditos.md) (gerar layout, créditos)
- Requisitos: RF-065; SPEC-006 R27; SPEC-003 R13; SPEC-005 R1; Z44

## Contexto
1. Uma foto não tem escala. Sem uma medida conhecida, o modelo só estima proporções, e o erro em milímetros pode ser grande.
2. Foto de ambiente é dado pessoal (LGPD): mostra a casa do cliente, às vezes pessoas e documentos. Fotos de celular trazem EXIF, que pode incluir a posição GPS.
3. O nginx do host aceita corpos de até 5 MB (`client_max_body_size 5m`), e só o dono da VPS o altera. O BFF aceita 2 MB.
4. O modelo de ambiente (`Ambiente`: `w`, `d`, `h`, `wallR`, `floor`) não tem portas, janelas nem pontos de água e luz.
5. Orçamento emitido e arquivo de produção com medida errada viram prejuízo real: chapa cortada, móvel que não cabe.

## Opções consideradas
1. Estender `POST /v1/ia/gerar` com imagens.
2. **Rota própria `POST /v1/ia/rascunho-fotos`, com imagens preparadas no navegador, e uma marca `medidasEstimadas` no ambiente, conferida pelo servidor na emissão e na exportação.**
3. Guardar as fotos no projeto, para o marceneiro rever depois.

## Decisão
Opção 2.
1. **Rota própria:** o corpo, o limite de tamanho, o custo e a saída são diferentes dos de `gerar`. O grafo reaproveita os nós de validação no core e de reparo do `gerar_layout`.
2. **Preparo no navegador:** o editor redimensiona cada foto para no máximo 1280 px no lado maior e recodifica em JPEG pelo `canvas`. Isso reduz o tamanho e descarta o EXIF. Um vídeo de até 60 s vira até 6 quadros extraídos no navegador, e o arquivo de vídeo nunca é enviado. São até 6 imagens de até 700 000 caracteres em base64 cada, num corpo de até 4,5 MB. Cabe no nginx atual sem pedir nada ao dono da VPS. O BFF ganha esse limite só nessa rota.
3. **Nada guardado:** as imagens existem só na memória da requisição. Elas vão ao provedor do modelo (o editor avisa antes de enviar) e não são gravadas em banco, disco, log nem *span*. O `ia-svc` confere o tipo pelos bytes iniciais e recusa o resto.
4. **Escala pela referência:** o usuário informa uma medida conhecida (largura de uma parede, pé-direito ou altura da porta). Sem ela, a confiança fica no máximo `baixa`.
5. **Marca no ambiente:** `room.medidasEstimadas` é um booleano do `Ambiente`, gravado pelo comando comum `ambiente.alterar` quando o rascunho é aplicado. Ele é sincronizado e versionado como o resto do projeto, sem comando novo no `editor-estado`. Quem desliga a marca é o usuário, pelo botão "Conferi as medidas na obra" (ou gravando o documento inteiro), e isso fica na revisão com o autor. A IA não tem caminho de escrita no projeto.
6. **Bloqueio no servidor:** o `projeto-svc` recusa `POST /v1/orcamentos`, e o `producao-svc` recusa as exportações a partir do projeto salvo (de produção e comerciais, porque a proposta leva preço), ambos com `422 PROJETO_MEDIDAS_ESTIMADAS`. O editor também esconde as ações, mas a garantia é do servidor. Ordem de produção só nasce de orçamento aprovado, então já vem conferida.
7. **Aberturas e pontos fora do modelo do projeto:** a IA devolve portas, janelas e pontos estruturados, e o editor os mostra na conferência. Eles não entram no projeto nesta versão. Pôr essa geometria no `Ambiente`, com desenho 3D e validação de colisão, fica para uma SPEC-001 futura.
8. **Custo provisório:** 2 créditos (tipo `rascunho`), porque as imagens aumentam a entrada. O valor é revisto pelo Bronks depois dos evals reais (F5-plano A5).

## Consequências
- (+) Nenhuma medida estimada chega a um orçamento ou a uma máquina sem a conferência de uma pessoa.
- (+) Nenhuma mudança na VPS, e nenhuma foto de cliente guardada.
- (+) Projetos antigos não mudam: sem o campo, `medidasEstimadas` vale `false`.
- (−) Sem medida de referência, o rascunho serve só como ponto de partida.
- (−) Portas e janelas não aparecem no 3D, e o marceneiro as confere pela lista.
- (−) O erro real só é conhecido quando houver ambientes medidos na trena para os evals.

## Confirmação
- `services/ia-svc/tests/test_rascunho_fotos.py`: limites, *magic bytes*, papéis, estorno, aberturas fora da parede descartadas, marca sempre ligada e nenhum log com o conteúdo das imagens.
- `services/projeto-svc/test/medidas-estimadas.test.ts` e `services/producao-svc/test/medidas-estimadas.test.ts`: Z44 na emissão e na exportação.
- `apps/web`: preparo das imagens (redimensionamento e ausência de EXIF), extração de quadros, faixa e botão de conferência.
- Evals com os ambientes reais do Bronks, com o erro publicado no `F5-plano.md`.
