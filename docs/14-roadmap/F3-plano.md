# Plano da Fase F3 — Comercial e multiempresa

| Campo | Valor |
|---|---|
| Status | Em execução — F3.1 (2026-11-09) |
| Fase | F3 do [roadmap](roadmap-fases.md) |
| Requisitos | RF-033, RF-034, RF-053, RF-054, RF-071, RF-072, RF-074; UC-06 |
| Entradas | [SPEC-003](../02-spec-driven/specs/SPEC-003-orcamento-custos.md) (R13–R15), [SPEC-005](../02-spec-driven/specs/SPEC-005-exportacoes-producao.md), [SPEC-007](../02-spec-driven/specs/SPEC-007-identidade-tenancy.md) |
| Critério de saída | Isolamento entre empresas testado em 100 % das rotas; UC-06 verde (o cliente aprova pelo celular); primeiro tenant pagante |

## 1. Decisões do produto (2026-11-09)

| Tema | Decisão | Consequência técnica |
|---|---|---|
| Provedor de pagamento | **InfinitePay** | A API de Checkout cria **links de pagamento avulsos** (Pix e cartão) e **não tem cobrança recorrente**; o webhook **não é assinado**. Fonte: [documentação do Checkout](https://www.infinitepay.io/checkout-documentacao). A recorrência é nossa: a cada ciclo o sistema gera um link para a empresa, avisa, **confirma o pagamento no servidor** (`payment_check`, nunca pelo corpo do webhook) e renova o plano, com carência. Não há débito automático em cartão: o cliente paga cada ciclo pelo link. |
| Entrada de novas marcenarias | **Autocadastro aberto** | O serviço de cadastro precisa de uma credencial de **administrador da instância** no Zitadel (criar organização, dono, concessão do projeto Esquadro e papel `dono`). Essa credencial fica isolada num componente mínimo, com limites de taxa, verificação de e-mail e proteção contra abuso. ADR na F3.4. |
| Proposta em PDF (RF-053) | **HTML para impressão + identidade da empresa** | Mantém o ADR-0017 (sem Chromium na VPS); a proposta ganha logo, cores e dados da empresa. |

## 2. Incrementos (cada um vai ao ar antes do próximo)

| Incremento | Entrega | RF |
|---|---|---|
| **F3.1 — Orçamentos imutáveis** | Emitir orçamento = **versão congelada** (v1, v2…) do projeto numa revisão: preços do catálogo efetivo, configuração comercial e resultado em centavos, com hash de integridade. A proposta passa a sair da versão emitida, não do projeto vivo. Validade calculada (R14), sem job. | 034, 053 |
| F3.2 — Link público e aprovação | Link assinado, sem login, para o cliente: proposta e 3D em modo leitura no celular, **Aprovar** ou **Pedir ajuste**; expira após a decisão; evento `orcamento.aprovado` na outbox. | 074, 054 |
| F3.3 — Ordem de produção | Aprovação gera a ordem de produção (saga); a produção trabalha sobre a versão aprovada; status da ordem. | — |
| F3.4 — Empresas e equipe | **Autocadastro** de marcenaria; convidar usuários e definir papéis no app; perfil da empresa (logo, CNPJ, cores) e configuração comercial padrão (RF-033); teste automático de isolamento cobrindo **todas** as rotas. | 033, 071 |
| F3.5 — Planos e cobrança | Planos com limites (usuários, projetos ativos); ciclo de cobrança com link InfinitePay, confirmação no servidor, carência e bloqueio suave. | 072 |

## 3. F3.1 — Orçamentos imutáveis

### Decisões
- **Emitir direto, sem rascunho persistido.** O rascunho é o próprio projeto, já calculado ao vivo no editor. `POST /v1/orcamentos { projetoId, rev }` cria a próxima versão já `emitida`. A operação `emitirOrcamento` do contrato é absorvida por `criarOrcamento` (contrato 1.5.0).
- **Onde:** módulo `comercial` no `projeto-svc` (monolito modular, como o catálogo — SPEC-004 §7), esquema `comercial` com RLS. O servidor calcula com o mesmo `@esquadro/core` e o catálogo efetivo da empresa, na revisão pedida (fonte única).
- **Imutabilidade no banco:** a aplicação **não tem UPDATE nem DELETE** na tabela de versões; a mudança de status é uma tabela de eventos append-only, e o status atual é o último evento (ou `expirado`, calculado pela validade).
- **R5:** item sem preço bloqueia a emissão (`422 ORC_ITEM_SEM_PRECO`, com as referências).
- **Integridade:** `hash = sha256(jsonCanonico(snapshot))` gravado na emissão e conferido a cada leitura (detecta adulteração direta no banco).

### Tarefas (teste antes de cada uma)
| # | Tarefa | Teste |
|---|---|---|
| 1 | Core: `congelarOrcamento(projeto, rev, catalogo, emitidoEm)` → snapshot com só os itens usados, resultado em centavos e hash | unidade + propriedade: recalcular o snapshot reproduz os mesmos centavos; mudar o catálogo depois não muda o snapshot |
| 2 | Migração 3: esquema `comercial`, `orcamento` (imutável) e `orcamento_evento` (append-only), RLS forçada | Postgres real: a aplicação não consegue UPDATE/DELETE; outra empresa não vê |
| 3 | API: `POST /v1/orcamentos`, `GET /v1/projetos/{id}/orcamentos`, `GET /v1/orcamentos/{id}` (409 se a revisão mudou; 422 sem preço; versão sequencial por projeto sem buracos sob concorrência) | rotas + concorrência (duas emissões simultâneas → v1 e v2) |
| 4 | producao-svc: proposta e WhatsApp a partir da **versão emitida** (`?orcamentoId=`), com o hash conferido | proposta de v1 continua igual depois de mudar preços e projeto |
| 5 | Editor: aba Orçamento → **Emitir orçamento** (sincroniza antes), lista de versões com total, data, validade e status, e **Abrir proposta** por versão | componentes + E2E |
| 6 | Contrato 1.5.0 e SPEC-003 v1.2 | Redocly/AsyncAPI sem erros |

### Andamento da F3.1 (2026-11-09)
| Tarefa | Estado |
|---|---|
| 1 Core `congelarOrcamento` / `verificarOrcamento` | ✅ 11 testes nos 21 projetos de referência; hash + recálculo |
| 2–3 projeto-svc: migração 3, emissão, listagem, leitura | ✅ testes com Postgres no CI: v1…v5 simultâneas sem buraco, 409, 422, imutabilidade pelo banco, adulteração → 500 |
| 4 producao-svc: proposta e WhatsApp da versão emitida | ✅ 8 testes (executor-complexo/Opus): proposta da v1 idêntica (SHA-256) depois de mudar catálogo e projeto |
| 5 Editor: "Orçamentos emitidos" (emitir, versões, proposta, WhatsApp) | ✅ 11 testes de componente/lógica; E2E 10/10 |
| 6 Contrato 1.5.0, SPEC-003 v1.2 | ✅ |
| Achado | O editor dizia "o orçamento não pode ser emitido" com peça maior que a chapa, mas nada impedia → `422 ORC_PLANO_COM_SOBRA` no core + botão desabilitado |
| Achado | Teste de imutabilidade abortava a transação pelo RLS (sem `app.tenant_id`) antes de testar a permissão, e devolvia ao pool uma conexão com transação abortada → teste corrigido com `ROLLBACK` garantido |
