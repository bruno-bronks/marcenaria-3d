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

## Implementação da exclusão (F8.2, 2026-12-07)
Detalha os itens 5 a 8 da decisão. Runbook: [rb-exclusao-teste](../../12-observabilidade/runbooks/rb-exclusao-teste.md).

1. **Marca na criação.** A assinatura nasce no primeiro acesso ao `projeto-svc` (qualquer rota que leia o plano ou as consultas de IA). Nesse instante grava `organizacao` (id do Zitadel, do token) e `excluir_ao_fim_do_teste = true` só quando `TERMOS_EXCLUSAO_DESDE` (instante ISO 8601 com fuso, validado na subida; ausente = nunca) está definido, o instante da criação é ≥ ele, a organização é conhecida e a empresa não é cortesia. O gatilho `marca_imutavel` (migração 15) impede mudar a marca e a organização depois, inclusive pelo dono das tabelas.
2. **Papel de banco que apaga.** Nenhum papel novo e nenhum RLS desligado. A aplicação (`esquadro_app`) continua sem `DELETE` nas tabelas append-only; ela só ganha `EXECUTE` em duas funções `SECURITY DEFINER` da migração 15, de dono `esquadro_dono` (o papel das migrações) e `search_path` fixo:
   - `assinatura.candidatas_exclusao_teste(limite)`: lista só assinaturas marcadas, sem pagamento, com 24 h do fim do teste;
   - `assinatura.excluir_conta_de_teste(tenant, organização, cortesia)`: trava a empresa e a linha da assinatura (`FOR UPDATE`), confere de novo a regra inteira com o relógio do banco (marca, sem cortesia, sem plano pago, **nenhum crédito**, organização igual, 24 h passadas, nenhum link de pagamento pedido nas últimas 24 h) e, numa transação, apaga a empresa nas 19 tabelas com `tenant_id` (ordem das chaves estrangeiras) e grava `assinatura.exclusoes_conta` (tenant, organização, instante, motivo, `zitadel_pendente`, ids das cobranças apagadas para estorno). Sem dados pessoais.
   - O RLS continua forçado. O dono só enxerga linhas pela política `exclusao_teste`, restrita à empresa que a própria função põe em `app.exclusao_tenant` (vazia fora dela).
   - **Guarda:** se existir tabela com `tenant_id` fora da lista da função, a exclusão falha inteira (nada apagado). Tabela nova exige atualizar a função e a semente do teste.
3. **Pagamento concorrente vence.** A confirmação de pagamento (webhook ou retorno) segura uma trava consultiva compartilhada da empresa enquanto consulta a InfinitePay e credita. A exclusão tenta a trava exclusiva sem esperar: se não conseguir, pula a empresa nesta volta. Se o crédito travou a assinatura primeiro, a exclusão espera e encontra o plano pago. Um link pedido nas últimas 24 h adia a exclusão, para dar tempo ao webhook. Se a exclusão vencer antes de o webhook chegar, a confirmação responde "desconhecida" e o `order_nsu` fica em `exclusoes_conta.cobrancas` para estorno manual.
4. **Conta excluída não renasce.** O token de acesso vale até 15 min. O gatilho `conta_nao_excluida` recusa criar a assinatura de novo, e a API responde 410 `CONTA_EXCLUIDA`. Escritas que não passam pela assinatura (catálogo, perfil) podem deixar sobras nesse intervalo: cada volta apaga de novo as empresas com o Zitadel pendente e as removidas há menos de 1 h.
5. **Rotina.** Laço no `projeto-svc`: primeira volta 1 min depois da subida, depois a cada `EXCLUSAO_TESTE_INTERVALO_MIN` (15). `pg_try_advisory_lock` faz uma volta por vez entre réplicas. Cada volta registra `conta.excluida` por empresa e `exclusao_teste.volta` com as contagens (excluídas, adiadas, removidas no Zitadel, pendentes). Os serviços TS ainda não exportam métricas: a métrica sai do log no Loki.
6. **Serviço a serviço (Zitadel).** Mecanismo escolhido: **segredo compartilhado** num Secret do k8s (`cadastro-interno`, chave `SEGREDO`, 64 hexadecimais gerados com `openssl rand` pelo dono da VPS), lido pelos dois serviços como `CADASTRO_INTERNO_SEGREDO`.
   - O `projeto-svc` chama `DELETE http://cadastro-svc/interno/organizacoes/{id}` com `Authorization: Bearer <segredo>`. Não há token de usuário.
   - O `cadastro-svc` compara em tempo constante (SHA-256 dos dois lados + `timingSafeEqual`), recusa a organização dona do Esquadro (403) e chama `DeleteOrganization`. O Zitadel apaga junto usuários, concessões e autorizações, e cada pessoa pertence a uma empresa só (Z24). `not_found` conta como feito (204).
   - A rota não passa pelo BFF nem pelo nginx (eles só repassam `/v1/*`). A NetworkPolicy do `cadastro-svc` passa a aceitar o pod do `projeto-svc`, além do BFF, e a do `projeto-svc` libera a saída para o `cadastro-svc`.
   - Só `204` confirma. Qualquer outra resposta deixa `zitadel_pendente = true`, e a próxima volta tenta de novo.
   - Alternativas descartadas: usuário de máquina no Zitadel com JWT, porque exigiria outra credencial e validação de `aud` no `cadastro-svc`; mTLS, porque não há malha de serviço. O segredo é o mais simples compatível com o que já existe (Secrets criados pelo dono da VPS).
7. **Chave e subida.** O `projeto-svc` recusa subir com `EXCLUSAO_TESTE_HABILITADA=true` sem `COBRANCA_HABILITADA=true`, `TERMOS_EXCLUSAO_DESDE`, `DATABASE_URL`, `CADASTRO_SVC_URL` e `CADASTRO_INTERNO_SEGREDO`. Desligada, o Secret é opcional e o pod sobe sem ele.
8. **Avisos.** `GET /v1/assinatura` devolve `exclusaoEm` (fim do teste + 24 h) para todos os papéis quando a conta tem a marca, não é cortesia e nunca pagou (contrato 1.28.0). O app mostra:
   - ao dono, do 5º dia até o fim do teste: "Seu teste termina em … Assine um plano para manter seus projetos.";
   - nas últimas 24 h, uma faixa presa no topo com a data e a hora de Brasília. O dono vê o botão "Assinar"; os outros papéis veem uma versão sem botão, que pede para falar com o dono.
9. **Outros serviços.** `producao-svc`, `ia-svc` e `bff` não têm banco nem dados por empresa: não há o que apagar neles.

## Consequências
- (+) Os limites ficam simples de explicar: usuários, consultas e projetos novos por mês.
- (+) Nenhuma conta antiga, paga ou de cortesia é apagada por essa regra, e nada é apagado antes de haver como pagar.
- (+) A exclusão é verificável por propriedade (Z47) e repetível sem dano.
- (−) Sem e-mail, quem não abre o app não vê o aviso antes de a conta sumir. O e-mail de aviso é a primeira melhoria a fazer.
- (−) A exclusão é irreversível. Os backups do Postgres guardam os dados até o fim da retenção deles, o que precisa constar na Política de Privacidade.
- (−) O segredo compartilhado dá a quem o tiver o poder de remover qualquer organização, exceto a dona. Ele fica só no Secret do k8s e nos dois pods, e a rota só aceita o pod do `projeto-svc` (NetworkPolicy). Para trocá-lo, basta recriar o Secret e reiniciar os dois pods.
- (−) Se a empresa nunca acessou o `projeto-svc` antes de `TERMOS_EXCLUSAO_DESDE`, ela recebe a marca no primeiro acesso, mesmo tendo se cadastrado antes, com os Termos antigos. O `projeto-svc` não conhece a versão aceita no cadastro, que fica nos metadados do usuário no Zitadel. Por isso convém publicar os Termos e definir o instante no mesmo dia, e escolher um instante posterior ao último cadastro com a versão antiga.

## Confirmação
- `packages/core/test/assinatura.prop.test.ts`: Z29 com os planos novos e `excluivel`.
- `services/projeto-svc/test/exclusao-teste.test.ts`: Z47 com empresas vizinhas, repetição e concorrência; chave desligada não apaga nada.
- `services/projeto-svc/test/limite-projetos.test.ts`: Z48 em volta da virada do mês e com criações simultâneas.
- `services/cadastro-svc/test/interno.test.ts`: remoção da organização idempotente e só pela rota interna (segredo em tempo constante, organização dona protegida).
- `apps/web/test/assinatura.test.ts` e `apps/web/e2e/plano.spec.ts`: avisos por dia e por papel.
