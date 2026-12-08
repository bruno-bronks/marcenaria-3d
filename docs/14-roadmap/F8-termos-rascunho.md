# Rascunho dos Termos de Uso v2026-12 (F8.3) — aprovado e aplicado

Este arquivo **não é publicado**. Ele traz só os trechos que mudam em `docs/legal/termos-de-uso.md`. Depois da aprovação, o texto entra nos Termos com nova data de versão, e `VERSAO_TERMOS` do cadastro-svc é atualizada junto. A exclusão em 24 h só vale para contas criadas a partir dessa versão (ADR-0031).

Recomendação: como a exclusão é irreversível, vale uma leitura por advogado antes de publicar.

---

## 6. Planos e pagamento
1. **Planos.** Há três planos pagos. Os preços, o número de pessoas na equipe, as consultas de IA e os projetos novos por mês de cada plano aparecem no serviço, no painel **Plano**, **antes** da contratação. Nenhuma cobrança é feita sem a escolha do dono da conta.

   | Plano | Mensal | Anual | Pessoas | Consultas de IA por mês | Projetos novos por mês |
   |---|---|---|---|---|---|
   | Bronze | R$ 297,00 | R$ 2.970,00 | 1 | 1 | 3 |
   | Prata | R$ 397,00 | R$ 3.970,00 | 2 | 3 | 5 |
   | Ouro | R$ 549,00 | R$ 5.490,00 | 3 | 5 | 10 |

   - Cada uso do assistente de IA (gerar, revisar, perguntar, sugerir item ou rascunho por fotos) gasta 1 consulta. As consultas e os projetos novos voltam a zero no dia 1 de cada mês, no horário de Brasília, e não acumulam.
   - Só o dono da conta convida pessoas, até o limite do plano.
2. **Teste.** Toda conta nova começa com **7 dias do plano Bronze**, sem cobrança e sem pedir cartão.
   - **Se nenhum pagamento for feito até o fim do teste, a conta e todos os seus dados (projetos, catálogo, orçamentos, propostas, documentos e equipe) são apagados definitivamente 24 horas depois do fim do teste.** O serviço avisa no painel e por e-mail ao dono da conta: a partir do 5º dia do teste e de novo quando o teste termina, com a hora prevista da exclusão.
   - Um pagamento confirmado antes da exclusão mantém a conta.
   - Exporte os arquivos de que precisar antes do fim do teste.
3. **Pagamento.** (sem mudança)
4. **Vencimento.** Depois do fim do período pago há **7 dias de carência**, com o plano mantido. Passada a carência, a conta fica **só para consulta**:
   - **nada é apagado:** os projetos, orçamentos, propostas e exportações continuam acessíveis e editáveis;
   - fica impedido **criar projetos**, **convidar pessoas** e **usar o assistente de IA** até um novo pagamento.
5. **Desistência e reembolso.** (sem mudança)
6. **Preços.** (sem mudança)
7. **Nota fiscal.** (sem mudança)
8. **Dados.** Fora o caso do teste sem pagamento (item 2), os dados só são apagados quando a conta é encerrada, com aviso prévio de 30 dias (item 9). Cópias de segurança podem guardar dados apagados por até **7 dias** depois da exclusão, e então são substituídas.

## Política de Privacidade (mudanças)
1. **Item 5, linha do Brevo:** "Envio dos e-mails do serviço (convites, confirmação de e-mail **e avisos do fim do teste**)".
2. **Item 7, primeiro tópico novo:**
   - **Conta de teste sem pagamento:** os dados da conta, inclusive orçamentos e dados de clientes finais, são apagados 24 horas depois do fim do teste de 7 dias. Os prazos dos dois tópicos seguintes não se aplicam a ela. As cópias de segurança do banco são substituídas em até 7 dias. Ficam só um registro técnico da exclusão, sem dados pessoais (identificadores da organização e das cobranças geradas, data e motivo), e os registros de acesso que a lei manda guardar.

   Sem essa exceção, a política atual prometeria guardar a conta por até 6 meses e os orçamentos por 5 anos, o que contradiz a exclusão.

## Decisões do Bronks (2026-12-07)
1. Os backups do banco ficam guardados por uma semana (confere com o `preparar-postgres.sh`: 7 dias).
2. O cliente recebe e-mail de aviso antes da exclusão (SPEC-007 R11b, ADR-0032).

## Aprovação
Aprovado pelo Bronks em 2026-12-08, sem revisão de advogado. Aplicado em `docs/legal` como versão 2026-12-08. A exclusão automática continua desligada até autorização expressa.
