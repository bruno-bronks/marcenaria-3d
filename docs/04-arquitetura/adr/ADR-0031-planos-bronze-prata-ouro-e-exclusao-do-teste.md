# ADR-0031 — Planos Bronze, Prata e Ouro; exclusão da conta de teste nunca paga

- Status: Aceito
- Data: 2026-12-06
- Substitui em parte: [ADR-0021](ADR-0021-planos-e-cobranca-infinitepay.md) (tabela de planos, plano gratuito e teste)
- Requisitos: SPEC-007 R9–R11a (v1.5), SPEC-006 R6 (v1.8); Z29, Z47, Z48

## Contexto
1. O Bronks definiu os preços e limites definitivos: três planos pagos, sem plano gratuito, com usuários, consultas de IA e projetos novos por mês.
2. Ele quer que a conta de teste que não vira cliente seja apagada 24 h depois do fim do teste de 7 dias.
3. Os Termos em vigor (2026-11-11) prometem aviso de 30 dias antes de apagar dados, e há contas criadas sob essa promessa.
4. A conta vive no Postgres (dados, com RLS por empresa) e no Zitadel (organização e usuários).
5. A cobrança ainda não está aberta. Apagar a conta de alguém que não tinha como pagar seria injusto e arriscado.

## Opções consideradas
1. Plano efetivo continua com um plano gratuito como piso.
2. **Sem plano gratuito: depois do teste ou da carência, a situação é `expirada` (só leitura); a conta de teste nunca paga, criada sob os Termos novos, é excluída 24 h depois do fim do teste por uma rotina idempotente, ligada por uma chave própria.**
3. Excluir todas as contas sem plano, inclusive as antigas e as de quem já pagou.

## Decisão
Opção 2.
1. **Planos no core:** `bronze`, `prata` e `ouro` substituem `inicial`, `oficina` e `industria` em `PLANOS_PADRAO`. A configuração do servidor ainda pode sobrescrever os valores (ADR-0021 §3). Assinaturas antigas com plano pago em ids antigos não existem (a cobrança nunca abriu), mas a leitura mapeia `oficina → prata` e `industria → ouro` por segurança, e a cortesia passa a ser `ouro`.
2. **Consulta de IA:** `CUSTO_IA_DECIMOS` vale 10 para todos os tipos. O tipo continua sendo registrado em cada consumo, para relatório.
3. **Projetos novos por mês:** o limite conta as linhas de projeto criadas no mês corrente (fuso de Brasília) pela coluna de criação, inclusive arquivadas e apagadas. A contagem e a criação acontecem na mesma transação, com bloqueio por empresa, para dois cliques simultâneos não passarem do limite.
4. **Situação `expirada`:** sem plano, nada novo (projeto, convite, IA), mas ler, editar e exportar continua.
5. **Marca no cadastro:** `excluirAoFimDoTeste` nasce `true` só para empresas criadas depois da publicação dos Termos v2026-12. É gravada uma vez e nunca muda. Empresas antigas ficam `false` e nunca são excluídas por essa regra.
6. **Rotina de exclusão:** um laço no `projeto-svc`, a cada 15 min, com bloqueio consultivo do Postgres para haver uma execução por vez. Em cada empresa excluível (Z47), numa transação: confere de novo a condição, apaga os dados da empresa em todas as tabelas e grava o registro mínimo (`exclusoes_conta`: organização, instante, motivo). Depois, pede ao `cadastro-svc` (rota interna) para remover a organização no Zitadel. Se essa etapa falhar, a próxima volta tenta de novo, porque o registro diz que falta o Zitadel.
7. **Chave:** `EXCLUSAO_TESTE_HABILITADA` vem desligada. O Bronks liga depois de aprovar os Termos e com a cobrança aberta.
8. **Avisos:** no app, a partir do 5º dia do teste, e uma faixa fixa nas últimas 24 h com a hora da exclusão. Não há e-mail nesta fase.

## Consequências
- (+) Os limites ficam simples de explicar: usuários, consultas e projetos novos por mês.
- (+) Nenhuma conta antiga, paga ou de cortesia é apagada por essa regra, e nada é apagado antes de haver como pagar.
- (+) A exclusão é verificável por propriedade (Z47) e repetível sem dano.
- (−) Sem e-mail, quem não abre o app não vê o aviso antes de a conta sumir. O e-mail de aviso é a primeira melhoria a fazer.
- (−) A exclusão é irreversível. Os backups do Postgres guardam os dados até o fim da retenção deles, o que precisa constar na Política de Privacidade.

## Confirmação
- `packages/core/test/assinatura.prop.test.ts`: Z29 com os planos novos e `excluivel`.
- `services/projeto-svc/test/exclusao-teste.test.ts`: Z47 com empresas vizinhas, repetição e concorrência; chave desligada não apaga nada.
- `services/projeto-svc/test/limite-projetos.test.ts`: Z48 em volta da virada do mês e com criações simultâneas.
- `services/cadastro-svc/test/`: remoção da organização idempotente e só pela rota interna.
