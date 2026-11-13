# ADR-0021 — Planos, assinatura e cobrança pela InfinitePay

- Status: Aceito
- Data: 2026-11-12
- Requisitos: F3.5; RF-072; SPEC-007 R9–R11 (v1.4); Z29–Z31
- Relacionados: ADR-0013 (VPS compartilhada), ADR-0018 (NetworkPolicy), ADR-0020 (cadastro e equipe), F3-plano §1 (escolha da InfinitePay)

## Contexto
A F3 só fecha com o primeiro tenant pagante. A InfinitePay foi a escolha do produto. A documentação do Checkout (lida em 2026-11-12, https://www.infinitepay.io/checkout-documentacao) mostra:
- **Criar link:** `POST https://api.checkout.infinitepay.io/links` com `handle` (a InfiniteTag, sem chave) **ou** `X-Api-Key`. Campos: `items[{quantity, price, description}]` (preço em centavos), `order_nsu`, `redirect_url`, `webhook_url`, `customer`, `address`. As `options` (validade, parcelas assumidas, só Pix etc.) exigem chave.
- **Sem recorrência**, sem cancelar link, sem estorno pela API e **sem sandbox** (teste é compra real de R$ 1,00 estornada no app). Mínimo de R$ 1,00. O nome do campo da URL na resposta não está documentado.
- **Webhook sem assinatura.** O corpo (pagamento aprovado) traz `invoice_slug`, `amount`, `paid_amount`, `installments`, `capture_method`, `transaction_nsu`, `order_nsu`, `receipt_url` e `items`. Espera 2xx em cerca de 1 s; falhas são reenviadas (quantidade e intervalo não documentados).
- **`POST /payment_check`** com `handle`, `order_nsu`, `transaction_nsu` e `slug` responde `{ success, paid, amount, paid_amount, installments, capture_method }`, sempre com HTTP 200 (divergência = `success`/`paid` falsos). `paid_amount` pode ser maior que `amount` (juros do parcelamento repassados).
- **Retorno do navegador** (`redirect_url`): `receipt_url`, `order_nsu`, `slug`, `capture_method` e `transaction_nsu`.

## Decisão
1. **Onde:** módulo `assinatura` no `projeto-svc` (monolito modular, como `comercial` e `empresa`), esquema `assinatura` com RLS. Os limites de projetos são aplicados ali mesmo, na mesma transação da criação. Não nasce um serviço novo: memória da VPS (ADR-0013) e um banco só.
2. **Plano efetivo calculado, nunca guardado** (Z29): `@esquadro/core` tem a função pura `planoEfetivo(assinatura, agora)`. Não há job para virar status. A tabela guarda só fatos: início do teste, plano pago, fim do pago e créditos.
3. **Assinatura preguiçosa:** a linha nasce no primeiro acesso autenticado da empresa (como o perfil, ADR-0020 §8), com `fim_teste = agora + 14 dias`.
   - Organizações em `ASSINATURA_CORTESIA` (ids do Zitadel; a dona do Esquadro) são `industria` sem vencimento.
   - As empresas que já existiam no deploy ganham o teste a partir dali.
4. **Planos na configuração:** os preços e limites provisórios ficam no código como padrão e podem ser trocados por `PLANOS` (JSON validado na subida; valor inválido derruba o pod, como as outras configurações).
   - `COBRANCA_HABILITADA=false` até os valores definitivos e a atualização dos Termos de Uso (§6 fala hoje em "somente leitura" depois da carência; o comportamento novo é mais brando e precisa estar escrito antes de cobrar).
5. **Limite de usuários no `cadastro-svc`:** antes de convidar, ele lê `GET /v1/assinatura` no `projeto-svc` **com o mesmo token do dono** (sem credencial nova) e compara com os membros ativos e pendentes. Se o `projeto-svc` não responder, o convite falha com 503 (falha fechada). NetworkPolicy: saída `cadastro-svc → projeto-svc:8080` e entrada correspondente.
6. **Cobrança (F3.5b):**
   - **Só o `handle`, sem chave de API:** não há segredo para guardar. O preço da validade é não ter `options.valid_until`: a janela de 7 dias para reaproveitar o link é controlada por nós, e um link antigo pago é honrado.
   - **Sem dados do cliente no link** (`customer` e `address` omitidos): a InfinitePay pede os dados na página dela (minimização, LGPD).
   - **Confirmação só no servidor:** webhook (`POST /v1/cobrancas/webhook`, público) e retorno (`POST /v1/assinatura/cobrancas/{id}/confirmar`, com sessão) chamam o mesmo `confirmar(order_nsu, slug, transaction_nsu)`, que faz o `payment_check` e exige `success ∧ paid ∧ amount = valor da cobrança`. O corpo do webhook nunca é usado como verdade.
   - **Idempotência (Z30):** tabela `assinatura.credito` com `UNIQUE (cobranca_id)` e `UNIQUE (transacao)`. Crédito e extensão do fim do pago acontecem na mesma transação. Repetições respondem 200 sem efeito.
   - **Webhook:** o BFF o encaminha sem sessão e **sem a verificação de origem** (a InfinitePay não manda `Origin`), com corpo de até 8 KB e limite por IP. O `projeto-svc` responde 200 para `order_nsu` desconhecido (não revela quais cobranças existem) e 503 quando o `payment_check` falha, para a InfinitePay tentar de novo. O `payment_check` tem tempo-limite de 5 s.
   - **NetworkPolicy:** o `projeto-svc` ganha saída para a internet pública **só na 443**, sem redes privadas, como o `cadastro-svc`. O domínio da InfinitePay não tem IP fixo publicado. Quando houver egress por FQDN, troca para `api.checkout.infinitepay.io`.
7. **Avisos só no app** (R11): o painel e uma faixa no topo para o dono. Nada de e-mail de cobrança nesta fase.

## Alternativas descartadas
- **Trocar de provedor para ter recorrência (Asaas, Pagar.me):** a decisão do produto foi a InfinitePay; a recorrência por link a cada ciclo é suficiente para o volume inicial.
- **Confiar no corpo do webhook:** sem assinatura, qualquer um forjaria um pagamento.
- **Bloqueio total (somente leitura) depois da carência:** com um plano grátis, cair para o `inicial` com bloqueio só do crescimento é mais justo e mais simples (uma regra só, R9c).
- **Job agendado para mudar status:** o cálculo puro no instante da leitura não tem estado para dessincronizar.

## Consequências
- (+) Nenhum segredo novo (handle é público); nenhum serviço novo.
- (+) Um pagamento perdido pelo webhook ainda é confirmado pelo retorno do navegador; um retorno perdido, pelo webhook.
- (−) Se os dois se perderem (pessoa fecha a aba e o webhook falha em todas as tentativas), o crédito exige ação manual: o pagamento aparece no app da InfinitePay, e o dono do Esquadro lança o crédito com os dados do comprovante (rota administrativa futura; por ora, procedimento no runbook).
- (−) Sem sandbox: o teste de ponta a ponta é uma compra real de R$ 1,00, estornada no app.
- (−) O `projeto-svc` passa a falar com a internet (443).

## Confirmação
- Propriedades no core (Z29, Z31): plano efetivo total; crédito nunca termina antes de `agora + ciclo`; conversão proporcional ≥ 0.
- Testes de rota no `projeto-svc` com InfinitePay simulada: webhook forjado sem efeito (T-SPEC-007-19), webhook e retorno repetidos e concorrentes com um crédito só (T-SPEC-007-05), transação reaproveitada recusada (T-SPEC-007-21).
- Limites: T-SPEC-007-17 e T-SPEC-007-22.
- Antes de habilitar a cobrança: compra real de R$ 1,00 com um plano de teste, conferida no app da InfinitePay e estornada.

## Detalhes de implementação (F3.5a e F3.5b, 2026-11-12)
- **Banco** (migrações 7 e 8, esquema `assinatura`, RLS em tudo):
  - `assinatura`: só fatos (fim do teste, plano pago, fim do pago). A aplicação insere e lê; o `UPDATE` só alcança `plano_pago`, `fim_pago` e `atualizada_em`, e só acontece junto de um crédito.
  - `cobranca`: imutável. O link é criado na InfinitePay **antes** da linha (que guarda a URL), com o id já gerado; se a gravação falhar, sobra um link órfão que nunca credita nada.
  - `credito`: append-only, com `PRIMARY KEY (cobranca_id)` e `UNIQUE (transacao)`. As restrições valem entre empresas (não passam pelo RLS), então a transação de uma empresa nunca credita outra (Z30).
  - `assinatura.empresa_da_cobranca(uuid)` (`SECURITY DEFINER`, com política de leitura para `esquadro_dono`) é o único acesso sem empresa: o webhook descobre a empresa e o resto roda sob o RLS dela.
- **Crédito:** `SELECT … FOR UPDATE` na assinatura serializa webhook e retorno da mesma empresa; dentro da vez, crédito já existente → `ja_creditada`; violação do `UNIQUE (transacao)` → `transacao_reutilizada` e nada muda.
- **Limite de projetos:** `pg_advisory_xact_lock` por empresa em criar e desarquivar, com a contagem dos ativos na mesma transação.
- **Link:** o campo da URL na resposta não está documentado. O adaptador aceita `url`, `link`, `checkout_url`, `payment_url` ou `link_url` (também dentro de `data`), **só https e só em domínio `infinitepay.io`**; qualquer outra coisa → 503. Conferir no primeiro teste real.
- **Retorno:** `redirect_url = APP_URL/?retorno=pagamento&cobranca=<id>`. O app lê `slug` e `transaction_nsu`, chama `POST /v1/assinatura/cobrancas/{id}/confirmar` e limpa a barra de endereço.
- **Webhook:** `POST /v1/cobrancas/webhook`; corpo de até 8 KB; 60 por minuto por IP; `order_nsu` que não é UUID, desconhecido ou sem `invoice_slug`/`transaction_nsu` → 200 sem consultar ninguém.
- **Configuração:** `INFINITEPAY_HANDLE` (com ou sem `$`), `APP_URL` e `COBRANCA_HABILITADA`; ligar a cobrança sem os dois primeiros derruba a subida.
- **Crédito manual (runbook):** se webhook e retorno se perderem, o dono do Esquadro confere o pagamento no app da InfinitePay e lança o crédito com `order_nsu`, `slug` e `transaction_nsu` do comprovante, chamando a confirmação (a verificação continua sendo o `payment_check`). Rota administrativa: pendência.
