# ADR-0027 — Sugestão de item de catálogo pela IA: pedido explícito, preço só com fonte, gravação pelo usuário

- Status: Aceito
- Data: 2026-12-02
- Refina: [ADR-0024](ADR-0024-base-de-conhecimento-full-text.md) (busca de fontes) e SPEC-004 R4 (busca em cascata)
- Requisitos: RF-042 (passo 3); SPEC-006 R26; SPEC-004 R11; Z43

## Contexto
1. A SPEC-004 R4 previa a IA como terceiro passo de uma busca em cascata (`GET /v1/catalogo/buscar`), depois do catálogo da empresa e dos conectores de fornecedor. Os conectores ainda não existem, e o catálogo efetivo (empresa e base) já está inteiro no editor.
2. Cada chamada ao modelo gasta crédito (SPEC-006 R6). Uma busca por GET que chama a IA sozinha gastaria crédito a cada tecla ou a cada recarga.
3. O modelo conhece marcas e linhas de produto, mas **não sabe preço**. Preço de marca real inventado é o pior erro possível num orçamento.
4. A base de conhecimento da F5.3 já tem as tabelas e as fichas que a empresa enviou, e a busca *full-text* acha referências nelas.
5. Hoje o catálogo da empresa só é gravado por importação de planilha (CSV ou JSON). Não há rota para gravar um item só.

## Opções consideradas
1. A IA como passo automático do `GET /v1/catalogo/buscar`, com cache.
2. **Pedido explícito do usuário (`POST /v1/ia/sugerir-item`), com a sugestão mostrada num formulário e gravada pelo usuário numa rota nova de item avulso.**
3. A IA grava direto no catálogo com `source = "ia-nao-verificado"`, e o usuário corrige depois.

## Decisão
Opção 2.
1. **Pedido explícito:** o botão "Sugerir com IA" aparece no painel Catálogo quando a busca não acha a referência. Só dono e projetista o usam, que são os papéis que gravam no catálogo. Custa 0,2 crédito, com o tipo novo `sugestao` na tabela de créditos (`CUSTO_IA_DECIMOS` no core, CHECK da migração 12 no `projeto-svc`). O `GET /v1/catalogo/buscar` continua no contrato para os conectores e não chama a IA.
2. **Sem custo quando não há o que sugerir:** se a referência já está no catálogo da empresa ou no base, a resposta é `409 CATALOGO_REF_EXISTENTE` antes do débito. O `ia-svc` lê a empresa por `GET /v1/catalogo/itens` e o base pelo `catalogo_base.py`, que já existe.
3. **Preço só com fonte (Z43):** o modelo só devolve preço junto com o número da fonte. O serviço confere se o valor aparece no trecho daquela fonte, em formatos brasileiro e decimal, e descarta o que não aparece. Sem fonte, a sugestão sai sem preço, e o usuário preenche. Essa verificação textual é determinística, barata e testável por propriedade. Ela não prova que o preço é o desse item, mas impede preço inventado.
4. **A IA não grava:** o `ia-svc` continua só com leituras de saída (Z42, mais a busca de fontes e a lista de itens). A gravação é `PUT /v1/catalogo/itens/{ref}` no `projeto-svc`, chamada pelo editor depois de o usuário conferir. Ela usa a mesma normalização e o mesmo histórico da importação e aceita `source` igual a `tabela` (manual) ou `ia-nao-verificado`.
5. **Marca de origem:** o item gravado mantém `ia-nao-verificado` e aparece com o selo "sugerido pela IA" até ser regravado por importação ou edição manual. A origem não muda o cálculo, só a confiança que a tela mostra.
6. **Modelo:** o mesmo Opus 5.5 com esforço baixo (R5), saída estruturada e *fallback* em recusa. Trocar por um modelo menor fica para depois dos evals, com decisão registrada.

## Consequências
- (+) Nenhum preço chega ao orçamento sem ter saído de uma tabela da empresa ou das mãos do usuário.
- (+) O usuário ganha o cadastro de item avulso, sem planilha, também fora da IA.
- (+) Referência repetida e pedido sem papel não gastam crédito.
- (−) Sem tabelas de preço na base de conhecimento, a sugestão só identifica o item, e o usuário digita o preço.
- (−) A conferência textual aceita um valor que aparece no trecho por outro motivo, como o preço de outro item na mesma linha. O selo "sugerido pela IA" e a fonte mostrada ao lado do preço deixam isso visível.

## Confirmação
- `services/ia-svc/tests/test_sugerir_item.py`: Z43 por propriedade (Hypothesis), papéis, `409` sem débito, estorno em falha.
- `services/projeto-svc/test/catalogo-item.test.ts`: T-SPEC-004-07…09, isolamento entre empresas e histórico.
- `services/ia-svc/evals/casos_sugerir_item.jsonl`: identificação, preço na fonte, preço fora da fonte e casos adversariais; rodam com a chave da Anthropic.
