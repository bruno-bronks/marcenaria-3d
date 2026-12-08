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
3. **Registro:** `assinatura.aviso_exclusao` (empresa, tipo, instante em que o provedor aceitou e hora da exclusão anunciada no e-mail), com RLS e apagada com a empresa.
4. **Trava:** a função de exclusão exige o `exclusao_24h` aceito há 23 h ou mais (Z49). São 23 h, e não 24, porque a rotina roda a cada 15 min.
   - Se o aviso atrasar, a data no e-mail e no app acompanha: o maior entre o fim do teste + 24 h e o envio + 24 h.
5. **Falha fechada:** o `projeto-svc` não tem a chave do Brevo, então sobe com a exclusão ligada mesmo sem ela. Nesse caso, ou com o Brevo fora, o `cadastro-svc` responde 503, nenhum aviso é registrado, nenhuma conta é excluída (Z49) e o log mostra `aviso.pendente` a cada volta.
6. **Chave:** Secret `cadastro-brevo`, opcional, criado pelo dono da VPS. Os avisos só rodam com `EXCLUSAO_TESTE_HABILITADA=true`.
7. **Privacidade:** nem endereço nem nome em log ou no registro, sem rastreamento próprio.

## Implementação (F8.4, 2026-12-07)
Operação: [rb-exclusao-teste](../../12-observabilidade/runbooks/rb-exclusao-teste.md), seção 8.
1. **Banco (migração 16).** A aplicação só insere `tenant_id`, `tipo` e `anunciada_para`. O `aceito_em` é sempre o `now()` do banco, e ninguém além do dono das tabelas o altera. `excluir_conta_de_teste` ganhou a condição de Z49, e o caminho `repetida` não mudou.
2. **A hora anunciada também vale.** A hora escrita no e-mail fica em `anunciada_para`. A tela mostra exatamente essa hora, e a exclusão não acontece antes dela. Só com as 23 h, a conta poderia sumir até 1 h antes do prometido. As 23 h continuam como piso independente.
3. **`LIMIT` sem bloqueio.** Os avisos devidos são sorteados a cada volta, e as candidatas à exclusão já vêm filtradas por Z49. Empresas cujo envio falha sempre não ocupam o lugar das outras.
4. **Envio lento ou falho.** Uma falha não sai do passo dos avisos. Depois de 5 min, a volta não começa novos envios e segue para as exclusões. O `projeto-svc` espera 60 s por pedido. O `cadastro-svc` não começa a enviar depois de 30 s e espera o Brevo por 10 s, para o `projeto-svc` não desistir de um e-mail já aceito.
5. **Sem repetição à toa.** Se o provedor aceitou e só o registro falhou, a volta seguinte grava sem reenviar, enquanto o processo não reiniciar.
6. **Conferência antes do envio.** Marca, pagamento, crédito e janela do tipo são relidos. Uma confirmação de pagamento em andamento adia o e-mail.
7. **Respostas de `POST /interno/avisos`.** 204 = aceito para ao menos um dono. 409 `AVISO_SEM_DESTINATARIO`. 503 `AVISO_PROVEDOR_INDISPONIVEL` (Brevo), `AVISO_NAO_CONFIGURADO` (sem chave) ou `SERVICO_INDISPONIVEL` (Zitadel). 403 para a organização dona. Nunca com endereços.

## Consequências
- (+) Ninguém perde a conta sem um e-mail aceito pelo provedor.
- (−) Aceito não é entregue: a mensagem pode ir para o spam ou voltar.
- (−) Uma queda entre o aceite e o registro pode repetir um e-mail, o que é preferível a não avisar.
- (−) Conta sem dono com e-mail não é excluída sozinha; aparece no log.

## Confirmação
- `services/projeto-svc/test/exclusao-teste.test.ts`: Z49.
- `services/cadastro-svc/test/avisos.test.ts`: destinatários, recusas e log sem dado pessoal.
