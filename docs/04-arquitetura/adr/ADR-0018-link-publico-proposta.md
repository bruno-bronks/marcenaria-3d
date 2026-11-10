# ADR-0018 — Link público da proposta e aprovação pelo cliente

- Status: Aceito
- Data: 2026-11-09
- Requisitos: RF-074, RF-054, UC-06; SPEC-003 R13; SPEC-007 (isolamento entre empresas); LGPD (minimização)

## Contexto
O cliente final precisa abrir a proposta no celular, ver o 3D e **aprovar** ou **pedir ajuste**, sem criar conta. Até aqui todo acesso a dados passava por login e pelo RLS a partir da empresa do token. Um acesso anônimo abre três riscos:
1. **adivinhar ou enumerar links** e ler propostas de outros clientes;
2. **expor dados internos**: custos, margem, impostos e preço de compra dos materiais estão na foto do orçamento;
3. **burlar o isolamento entre empresas** num caminho sem token.

## Decisão
1. **Token de acesso, não ID.**
   - O link é `https://<app>/p/o/<token>`, com 32 bytes aleatórios (256 bits) em base64url.
   - O banco guarda **só o SHA-256 do token**; o token em claro aparece uma única vez, na criação.
   - Gerar um link novo **revoga** o anterior.
2. **Resolução do link sem quebrar o RLS.**
   - Uma função `comercial.resolver_link(hash)` com `SECURITY DEFINER` e `search_path` fixo devolve só `(tenant_id, orcamento_id)` de um link válido. É o **único** ponto que lê sem empresa definida, e ela não devolve dados do orçamento.
   - Em seguida o serviço define `app.tenant_id` e lê tudo **sob RLS**, como num acesso autenticado.
3. **Visão do cliente mínima** (`VisaoCliente`), montada a partir da foto. O que entra:
   - nome do projeto, versão, nome do cliente, módulos com medidas e valor rateado;
   - total, à vista, parcelas, prazo, garantia e validade;
   - a geometria para o 3D, com **só cor e textura** de cada material.

   O que **nunca** sai: custo, margem, impostos, mão de obra, preços unitários de chapas e ferragens, telefone e endereço do cliente.
4. **Decisão do cliente** (`aprovar` ou `ajuste`, com comentário opcional):
   - é aceita só se a versão estiver `enviado` ou `emitido`, não substituída e dentro da validade;
   - depois dela, o link fica **somente leitura** e mostra a decisão;
   - repetir a mesma decisão é idempotente; mudar de decisão é recusado (409);
   - a aprovação grava o evento e, **na mesma transação**, a mensagem `esquadro.comercial.orcamento.aprovado.v1` na outbox. Essa mensagem alimenta a ordem de produção (F3.3).
5. **Proteções do acesso anônimo:**
   - limite de requisições por IP no nginx e no BFF;
   - token desconhecido ou revogado dá sempre o **mesmo 404**, para não ajudar quem tenta enumerar. Uma versão **expirada ou substituída** continua abrindo (o token é legítimo), com o aviso, mas não aceita decisão;
   - `Cache-Control: no-store` e `Referrer-Policy: no-referrer`, para o token não vazar em cabeçalho nem em cache;
   - nenhum dado do cliente nos logs.

## Consequências
- (+) O cliente aprova pelo celular sem conta; a empresa sabe na hora (UC-06).
- (+) O isolamento continua garantido pelo RLS; a exceção fica numa função pequena, auditável e testada.
- (−) Quem tiver o link vê a proposta até ela expirar ou ser revogada, como num link de documento compartilhado. A mitigação é a validade curta e o botão de revogar.
- (−) Não há assinatura eletrônica com validade jurídica. Isso é RF-073, na F6; a aprovação registra data, hora, IP e o nome informado.

## Confirmação
Testes com Postgres real:
- token desconhecido e revogado dão o mesmo 404; versão expirada ou substituída abre com aviso e recusa decisão (409);
- empresa A nunca resolve link da B;
- a visão do cliente não contém nenhum campo de custo (teste por chave proibida);
- decisão idempotente e troca de decisão recusada;
- outbox gravada junto com a aprovação;
- `resolver_link` não devolve nada além de `(tenant_id, orcamento_id)`.
