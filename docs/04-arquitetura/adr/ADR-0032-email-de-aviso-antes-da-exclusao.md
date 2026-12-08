# ADR-0032 — E-mail de aviso antes da exclusão da conta de teste

- Status: Aceito
- Data: 2026-12-07
- Altera em parte: [ADR-0020](ADR-0020-cadastro-e-equipe.md) §4 (os serviços não enviam e-mail) e [ADR-0031](ADR-0031-planos-bronze-prata-ouro-e-exclusao-do-teste.md) §8
- Requisitos: SPEC-007 R11b (v1.6); Z49

## Contexto
1. A exclusão é irreversível, e o aviso só no app não chega a quem não entra nele. O Bronks decidiu, em 2026-12-07, que o cliente recebe e-mail.
2. Os e-mails dos donos estão só no Zitadel, e só o `cadastro-svc` tem acesso a ele. Quem conhece a regra da exclusão é o `projeto-svc`.
3. O Zitadel não envia e-mails de texto livre. O Brevo já é usado, com o remetente `nao-responda@marcenaria.bronks.ia.br` verificado.
4. O `cadastro-svc` já tem saída para a internet na 443, e não na 587.

## Opções consideradas
1. SMTP do Brevo a partir do `cadastro-svc`: exige abrir a 587 e uma biblioteca nova.
2. **API HTTPS do Brevo a partir do `cadastro-svc`, com chave própria; o `projeto-svc` decide quando e registra o que foi aceito.**
3. Serviço de notificações próprio: mais um pod numa VPS de 2 núcleos, para dois e-mails.

## Decisão
Opção 2.
1. **Quem decide:** a rotina do `projeto-svc` (a mesma volta e a mesma trava da exclusão) lista os avisos devidos e chama `POST /interno/avisos` do `cadastro-svc`, com o segredo `cadastro-interno`. O corpo leva só organização, tipo, fim do teste e instante da exclusão.
2. **Quem envia:** o `cadastro-svc` busca os donos ativos da organização no Zitadel e envia um e-mail por dono pela API do Brevo (`https://api.brevo.com/v3/smtp/email`, com `fetch`). O `projeto-svc` nunca recebe endereços.
3. **Registro:** `assinatura.aviso_exclusao` (empresa, tipo, instante em que o provedor aceitou), com RLS e apagada com a empresa.
4. **Trava:** a função de exclusão exige o `exclusao_24h` aceito há 23 h ou mais (Z49). São 23 h, e não 24, porque a rotina roda a cada 15 min.
   - Se o aviso atrasar, a data no e-mail e no app acompanha: o maior entre o fim do teste + 24 h e o envio + 24 h.
5. **Falha fechada:** sem a chave do Brevo, a exclusão não sobe ligada. Com o Brevo fora, a conta não é excluída.
6. **Chave:** Secret `cadastro-brevo`, opcional, criado pelo dono da VPS. Os avisos só rodam com `EXCLUSAO_TESTE_HABILITADA=true`.
7. **Privacidade:** nem endereço nem nome em log ou no registro, sem rastreamento próprio.

## Consequências
- (+) Ninguém perde a conta sem um e-mail aceito pelo provedor.
- (−) Aceito não é entregue: a mensagem pode ir para o spam ou voltar.
- (−) Uma queda entre o aceite e o registro pode repetir um e-mail, o que é preferível a não avisar.
- (−) Conta sem dono com e-mail não é excluída sozinha; aparece no log.

## Confirmação
- `services/projeto-svc/test/exclusao-teste.test.ts`: Z49.
- `services/cadastro-svc/test/interno.test.ts`: destinatários, recusas e log sem dado pessoal.
