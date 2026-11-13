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

## 4. F3.2 — Link público e aprovação ([ADR-0018](../04-arquitetura/adr/ADR-0018-link-publico-proposta.md))

| Tarefa | Estado |
|---|---|
| Migração 4: `comercial.link_publico` (só o SHA-256 do token), `comercial.resolver_link` (SECURITY DEFINER, só tenant + orçamento), `public.outbox` | ✅ |
| Core: `visaoDoCliente` (lista de permitidos: sem custo, margem, preços, telefone, endereço) | ✅ 4 testes com varredura de chaves e valores proibidos |
| projeto-svc: gerar link, ver e decidir sem login, aprovação + outbox na mesma transação | ✅ 13 testes com Postgres real (5 aprovações simultâneas → 1 evento e 1 mensagem) |
| BFF: IP do cliente calculado pelo próprio BFF (valor forjado pelo navegador é descartado) | ✅ |
| Editor: "Enviar ao cliente" (link + WhatsApp com mensagem pronta) | ✅ |
| Página pública `/p/o/<token>` (3D em modo leitura, aprovar/pedir ajuste) | ✅ (executor-complexo) |
| Contrato OpenAPI 1.6.0; AsyncAPI `OrcamentoAprovado` | ✅ |
| Achado | Na autenticação do projeto-svc, a leitura e a validação do corpo rodavam **antes** do login: POST anônimo recebia 422 em vez de 401, e o servidor processava até 3 MB sem autenticação. A autenticação foi para o `onRequest`. |
| Achado | Todo deploy derrubava requisições por 1–2 s (502): com 1 réplica, o pod antigo fechava antes de sair da rota. Entrou um `preStop` com espera de 5 s (ação nativa; a imagem é distroless) e um teste de simulação no cluster. |
| Achado | A outbox gravava `total`/`aprovadoEmMs` **sem `projetoRev`**, divergindo do contrato AsyncAPI (que também exigia `projetoId` como UUID por engano). Produtor alinhado e teste campo a campo. |

## 5. F3.3 — Ordem de produção ([ADR-0019](../04-arquitetura/adr/ADR-0019-ordem-de-producao-outbox.md))

| Tarefa | Estado |
|---|---|
| Migração 5: esquema `producao` (ordem + trilha de eventos, RLS, só o status é atualizável), `public.outbox_pendentes` (SECURITY DEFINER), tentativas e último erro na outbox | ✅ |
| Identidade: `podeVerOrdens` (dono, projetista, produção) e `podeAtualizarOrdem` (dono, produção) | ✅ |
| projeto-svc: consumidor da outbox (5 s, advisory lock, uma transação por mensagem sob o RLS da empresa, 10 tentativas) | ✅ |
| projeto-svc: rotas `/v1/ordens`, status com máquina de estados, `base-producao` sem preços | ✅ testes com Postgres real (rodam no CI) |
| producao-svc: CSV, DXF e etiquetas por `?ordemId=` a partir da base (cópia só dos campos técnicos) | ✅ 11 testes (executor-complexo): SHA-256 igual após mudar projeto vivo e catálogo; base "suja" com preço não vaza |
| Editor: painel Produção (fila por status, avançar, baixar arquivos) | ✅ 29 testes unitários + 3 E2E com axe (executor-medio) |
| Contrato OpenAPI 1.7.0; AsyncAPI `OrdemCriada` alinhado (`projetoId` não é UUID; `codigo`, `versao`) | ✅ |
| Pendência consciente | `OrdemCriada` ainda não é publicada: não há consumidor. Entra quando houver NATS ou notificação ao cliente. |

## 6. F3.4 — Empresas e equipe ([ADR-0020](../04-arquitetura/adr/ADR-0020-cadastro-e-equipe.md), SPEC-007 v1.1 R18–R26)

### Decisões (2026-11-10)
| Tema | Decisão |
|---|---|
| E-mail | **Brevo**, configurado como SMTP do Zitadel; o Zitadel envia convites e verificações. Os serviços do Esquadro não enviam e-mail. |
| Antirrobô | **Cloudflare Turnstile**, verificado no servidor, com campo-isca e limites por IP e por dia. |
| CNPJ | **Opcional, no perfil** (CNPJ ou CPF); o cadastro pede só empresa, nome e e-mail. |
| Credencial | Usuário de máquina com `IAM_ORG_MANAGER` (o menor papel suficiente, conferido no código do Zitadel v4.20.0), só no `cadastro-svc`. |

### Ordem (cada passo vai ao ar antes do próximo)
| Passo | Entrega | Depende de configuração externa |
|---|---|---|
| F3.4a | Teste de isolamento cobrindo **todas** as rotas registradas (R7); ajuste visual do painel Produção | não — ✅ 22 rotas, teste falha se uma rota nova ficar sem caso |
| F3.4b | Perfil da empresa (logo, cor, CNPJ/CPF) e configuração comercial padrão (R24–R26); proposta e página do cliente com a identidade | não — ✅ migração 6; 82 testes no core, 77 no projeto-svc, 17 no producao-svc, 65 + 7 E2E na web |
| F3.4c | `cadastro-svc` e tela pública de cadastro (R18–R22) | Brevo + DNS, Turnstile, usuário de máquina no Zitadel |
| F3.4d | Tela de equipe: convidar, alterar papéis, reenviar convite e remover (R23–R23d, Z23–Z25) | não (a mesma credencial da F3.4c) — ✅ contrato 1.11.0; 100 testes no cadastro-svc (com modelo fast-check de Z23) + 5 de integração contra Zitadel v4.20.0 real; 34 no bff; 347 + 2 E2E na web |

### Preparação do dono da VPS (em paralelo com F3.4a/b)

**Andamento (2026-11-11):**
- **E-mail:** ✅ funcionando, com o teste do Zitadel entregue na caixa de entrada.
  - Brevo com o domínio `marcenaria.bronks.ia.br`; autenticação (código, DKIM, DMARC) publicada no Registro.br; branding pendente.
  - Remetente `Esquadro <nao-responda@marcenaria.bronks.ia.br>` verificado; o endereço encaminha para o e-mail do dono pelo ImprovMX (MX no Registro.br).
  - SMTP do Zitadel: `smtp-relay.brevo.com:587` com STARTTLS (a NetworkPolicy só libera 443 e 587).
  - **A chave SMTP vence em 2027-11-11:** gerar outra antes.
- **Turnstile:** pendente.
- **Usuário de máquina `IAM_ORG_MANAGER`:** pendente (F3.4c).
1. **Brevo:** criar a conta, autenticar o domínio `bronks.ia.br` (os registros SPF, DKIM e DMARC que o Brevo mostrar, no DNS) e gerar uma **chave SMTP**.
2. **Zitadel → SMTP:** no console, em configurações da instância → SMTP:
   - host `smtp-relay.brevo.com`, porta 587, TLS ligado;
   - usuário = login SMTP do Brevo; senha = chave SMTP, digitada direto no console;
   - remetente `nao-responda@bronks.ia.br`, nome "Esquadro";
   - **ativar** o provedor e enviar o e-mail de teste.
3. **Turnstile:** no painel da Cloudflare → Turnstile → adicionar widget para `marcenaria.bronks.ia.br` (modo gerenciado). A *site key* é pública; a *secret key* vai para o Secret do `cadastro-svc` na F3.4c, pelo comando que será entregue pronto.

## 7. F3.5 — Planos e cobrança ([ADR-0021](../04-arquitetura/adr/ADR-0021-planos-e-cobranca-infinitepay.md), SPEC-007 v1.4 R9–R11)

### Decisões do produto (2026-11-12)
- **Planos:** estrutura de 3 planos (`inicial` grátis, `oficina`, `industria`) com **valores provisórios**, trocáveis na configuração; a cobrança só abre com os valores definitivos.
- **Teste:** 14 dias do `oficina` a partir do cadastro.
- **Ciclos:** mensal e anual (anual = 10 mensalidades, parcelável em até 12x no cartão).

### Incrementos
| # | Entrega | Depende do dono da VPS |
|---|---|---|
| F3.5a | Assinatura e plano efetivo (core), teste de 14 dias, cortesia, `GET /v1/assinatura`, limite de projetos (com arquivar e desarquivar), limite de usuários no convite, painel Plano e avisos | não — ✅ em produção (2026-11-12), contrato 1.12.0 |
| F3.5b | Cobrança: link InfinitePay, webhook, confirmação no servidor, crédito idempotente e proporcional, retorno do navegador | ✅ código e contrato 1.13.0, **cobrança desligada**. Falta para ligar: "Habilitar checkout integrado" na conta, valores definitivos, Termos §6 atualizados e um pagamento real de R$ 1,00 (estornado) |
