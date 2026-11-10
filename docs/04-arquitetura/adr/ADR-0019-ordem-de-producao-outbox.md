# ADR-0019 — Ordem de produção a partir da aprovação (consumidor da outbox)

- Status: Aceito
- Data: 2026-11-09
- Requisitos: F3.3; SPEC-005 R1 (fonte única); UC-06 → produção; ADR-0012 (outbox), ADR-0018 (aprovação)

## Contexto
A aprovação do cliente grava `esquadro.comercial.orcamento.aprovado.v1` na `public.outbox`, na mesma transação. Falta o lado que consome: criar a **ordem de produção** presa à versão aprovada. Ainda não há NATS na VPS (ADR-0004 adiado pelo orçamento de memória). O papel `producao` não pode ver preços nem dados do cliente (SPEC-005 R4a).

## Decisão
1. **Módulo `producao` no projeto-svc**, com esquema `producao` e RLS, no mesmo padrão de catálogo e comercial (monolito modular, extraível).
2. **Consumidor da outbox dentro do processo**:
   - a cada 5 s, sob um `pg_try_advisory_lock` (um consumidor por vez, mesmo com mais réplicas), lê as pendentes por uma função `SECURITY DEFINER` que devolve só `(tenant, id, assunto, dados)`;
   - cada mensagem é tratada **numa transação sob o RLS da empresa dona**, que cria o efeito e marca `publicado_em` juntos;
   - **idempotente**: `UNIQUE (tenant, orcamento_id)` na ordem, e reprocessar não duplica;
   - falha: soma `tentativas`, guarda `ultimo_erro`; a partir de 10 tentativas a mensagem para de ser tentada e fica no log para intervenção.
3. **Ordem de produção**:
   - número sequencial por empresa (`OP-0001`) e status `a_fazer → em_producao → pronta → entregue`, com `cancelada` a partir de qualquer status, menos `entregue`;
   - as transições são validadas, e a trilha de eventos só recebe inclusões;
   - presa ao `orcamento_id`, à `projeto_rev` e à versão aprovada.
4. **Base de produção sem preços:**
   - `GET /v1/ordens/{id}/base-producao` devolve o **projeto congelado** da versão aprovada e os materiais com só `ref`, `nome`, `fab`, `tipo`, `cor` e `tex`, **sem preços**;
   - o `producao-svc` gera CSV, DXF e etiquetas por `?ordemId=` a partir dessa base, e não do projeto vivo nem do catálogo atual;
   - papéis: `dono`, `projetista` e `producao`.
5. **Mudança de status:** `dono` e `producao` avançam; `projetista` só consulta.

## Consequências
- (+) Aprovou, a ordem aparece sozinha; a produção trabalha sobre o que o cliente aprovou, imutável.
- (+) O operador de produção não vê preço nem dado pessoal do cliente.
- (+) Quando chegar o NATS, o consumidor troca a leitura da tabela pela assinatura do tópico; o tratamento idempotente continua igual.
- (−) Latência de até ~5 s entre aprovação e ordem; aceitável.
- (−) O consumidor roda dentro do projeto-svc: se ele cair, as mensagens esperam na outbox, sem se perder.

## Confirmação
Testes com Postgres real:
- aprovação vira ordem exatamente uma vez, mesmo processando duas vezes e com dois consumidores ao mesmo tempo;
- mensagem com falha soma tentativas e não trava as outras;
- transições inválidas recusadas;
- a base de produção não contém nenhuma chave de preço;
- produção não muda status de ordem de outra empresa;
- arquivos por `ordemId` iguais (SHA-256) depois de mudar o catálogo e o projeto.
