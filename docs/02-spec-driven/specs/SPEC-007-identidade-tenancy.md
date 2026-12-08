# SPEC-007 — Identidade, empresas, planos e aprovação do cliente

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.6: planos Bronze, Prata e Ouro; exclusão do teste nunca pago, com e-mail antes) |
| Requisitos | RF-033, RF-070…RF-074, RNF-020, RNF-022, RNF-023 |
| Contexto | Identidade (genérico, comprado) + Comercial (planos, aprovação) |
| Serviço | Zitadel (IdP, ADR-0015), `bff` (sessão), `cadastro-svc` (autocadastro e equipe, ADR-0020), `projeto-svc` (módulos `comercial` e `empresa`) |

## 1. Objetivo
Garantir que cada pessoa veja e faça só o que deve, dentro da sua empresa, e que o cliente final aprove a proposta com o mínimo de atrito.

## 2. Regras

### Autenticação (RF-070)
- **R1.** Zitadel como provedor OIDC (ADR-0015, substitui o Keycloak); instância única, **organizações** do Zitadel representam tenants (`tenant = UUIDv5(id da organização)`).
- **R2.** Login por e-mail/senha (Argon2, política mínima 12 caracteres + verificação em lista de senhas vazadas), Google, link mágico. MFA TOTP/WebAuthn opcional, obrigatório para o papel `dono`.
- **R3.** Front usa padrão **BFF**: fluxo *Authorization Code + PKCE* executado pelo BFF; o navegador recebe só cookie de sessão `HttpOnly; Secure; SameSite=Lax`. Tokens de acesso nunca ficam no navegador.
- **R4.** Serviços validam JWT emitido pelo Keycloak (assinatura, `aud`, `exp`, `iss`) e leem `tenant_id`, `roles`, `scope`.

### Autorização e multiempresa (RF-071, RNF-022)
- **R5.** Papéis: `dono` (tudo, inclusive cobrança e usuários), `projetista` (projetos, catálogo, orçamentos), `producao` (ler projetos, exportações de produção, etiquetas), `leitura`.
- **R6.** Toda tabela de negócio tem `tenant_id NOT NULL`; **Row-Level Security** do Postgres com `current_setting('app.tenant_id')` definido por transação a partir do token. A aplicação nunca monta filtro de tenant manualmente como única defesa.
- **R7.** Teste obrigatório no CI: para cada endpoint, requisição com token do tenant A tentando ler/alterar recurso do tenant B → 404 (sem revelar existência). O teste lê **todas as rotas registradas** no servidor e falha se alguma não tiver caso de isolamento (rota nova sem teste quebra o CI).
- **R8.** Decisões de autorização finas (ex.: "projetista só edita projetos onde é responsável", se ativado pelo dono) via política declarativa (Cerbos ou OPA) — fora do código de domínio.

### Autocadastro de empresas (RF-070, RF-071 — ADR-0020)
- **R18.** Formulário público de cadastro com:
  - nome da empresa (2–80 caracteres) e nome da pessoa (2–80);
  - e-mail;
  - aceite dos termos de uso e da política de privacidade, gravando a **versão** aceita e o instante;
  - token do Cloudflare Turnstile.

  Não pede senha nem CNPJ: o CNPJ (ou CPF) fica opcional, no perfil (R24).
- **R19.** O cadastro cria a organização no IdP, o usuário sem senha, a concessão do projeto Esquadro e o papel `dono`, numa saga com compensação: se um passo falha, nada fica criado. O IdP envia o convite por e-mail, e a pessoa confirma o endereço e define a senha na tela do IdP. **Nenhuma senha passa pelos serviços do Esquadro.**
- **R20.** A resposta do cadastro é **idêntica** com e-mail novo ou já usado (202 e a mesma mensagem). A rota não revela quem é cliente.
- **R21.** Antibuso:
  - Turnstile verificado no servidor, conferindo `hostname` e `action`;
  - campo-isca;
  - limites de 5 cadastros por IP por hora, 20 por IP por dia e 200 por dia no total.

  Estourou o limite: 429 com `Retry-After`. Nos três casos o IdP não é chamado.
- **R22.** Só o `cadastro-svc` tem credencial administrativa do IdP (`IAM_ORG_MANAGER`), e ele só recebe tráfego do BFF. Exceção (v1.5.2, F8.2): o `projeto-svc` chama as rotas internas de remoção da organização da conta excluída (R11a) e de aviso por e-mail (R11b, v1.6.1), com segredo compartilhado, nunca pelo BFF.

### Equipe (RF-071)
- **R23.** O `dono` convida por e-mail com um ou mais papéis (R5), altera papéis e remove membros, **sempre na própria empresa**: a organização vem do token, nunca da requisição.
  - **Toda empresa mantém pelo menos um dono ativo** (Z23). Rebaixar ou remover o último dono responde 409 `EQUIPE_ULTIMO_DONO`.
  - Limite de 20 convites por empresa por dia.
  - Mudanças valem no próximo token de acesso (no máximo 15 minutos).
- **R23a. Quem é membro.** Membro é a pessoa (usuário humano) da organização que tem autorização no projeto Esquadro. Usuários sem essa autorização (administradores do provedor de identidade, usuários de máquina) não aparecem nem podem ser alterados pela tela de equipe.
  - **Situação:** `ativo` (aceitou o convite: e-mail confirmado ou senha definida), `pendente` (convite ainda não aceito) ou `inativo` (bloqueado ou desativado no provedor, ou autorização desativada).
  - **Dono ativo**, para Z23, é o membro `ativo` com o papel `dono`. Um convidado pendente com papel `dono` não conta.
- **R23b. Só o dono** lista, convida, reenvia convites, altera papéis e remove. A lista mostra nome, e-mail, papéis e situação: são dados pessoais da equipe, e por isso os outros papéis recebem 403.
- **R23c. Convite.**
  - Entrada: nome, e-mail e de 1 a 4 papéis.
  - E-mail que já tem conta no Esquadro, nesta ou em outra empresa, responde 409 `EQUIPE_EMAIL_EM_USO`: cada pessoa pertence a uma empresa só (Z24).
  - O convite pendente pode ser reenviado (conta no limite diário). Membro que já está ativo não recebe convite: 409 `EQUIPE_JA_ATIVO`.
  - Se o envio do e-mail falhar depois de criar o membro, a resposta continua 201, com `convite: "falhou"`, e o dono reenvia.
- **R23d. Remoção.** Tira o acesso ao Esquadro e apaga o usuário, liberando o e-mail para um convite futuro (inclusive por outra empresa). Na organização dona do projeto Esquadro, o usuário **não** é apagado: só perde a autorização.
  - O dono pode remover a si mesmo ou rebaixar a si mesmo, desde que fique outro dono ativo.

### Perfil da empresa e configuração comercial padrão (RF-033)
- **R24.** Perfil:
  - **nome** (obrigatório);
  - razão social, CNPJ ou CPF com dígitos verificadores validados, telefone, e-mail comercial e endereço (todos opcionais);
  - cor principal em `#RRGGBB`, com contraste mínimo de 4,5:1 contra texto branco;
  - logo PNG, JPEG ou WebP de até 256 KB e 1024 px, com o tipo conferido pelos *magic bytes*. **SVG é recusado** (pode carregar script).

  O editor **prepara a imagem antes do envio**: qualquer imagem comum (inclusive SVG, desenhado num canvas) é reduzida e convertida para PNG, WebP ou JPEG dentro dos limites. O servidor continua validando tudo e recusando SVG.

  Todos os papéis leem; só o `dono` altera.
- **R25.** A configuração comercial padrão da empresa (margem, impostos, mão de obra, frete, instalação, prazo, validade, garantia, parcelas, desconto à vista, perda de fita) vale para **projetos novos**. Projetos existentes não mudam sozinhos: o editor oferece "Usar o padrão da empresa". Só o `dono` altera.
- **R26.** A proposta (HTML para impressão, ADR-0017) e a página pública do cliente mostram a logo, a cor e os dados da empresa.
  - A identidade é **apresentação**, não condição comercial: sai do perfil atual, mesmo numa versão emitida.
  - Preços, prazos e condições continuam vindo só da versão congelada (SPEC-003 R13).

### Planos e cobrança (RF-072)
- **R9.** Planos (ADR-0021; **v1.5, decisão do Bronks em 2026-12-06**, [ADR-0031](../../04-arquitetura/adr/ADR-0031-planos-bronze-prata-ouro-e-exclusao-do-teste.md)). Os valores ficam no core como padrão e podem ser sobrescritos pela configuração do servidor, validada na subida. A cobrança só é aberta (`COBRANCA_HABILITADA`) com os Termos de Uso atualizados.

  | Plano | Mensal | Anual | Usuários | Consultas de IA/mês | Projetos novos/mês |
  |---|---|---|---|---|---|
  | `bronze` | R$ 297,00 | R$ 2.970,00 | 1 | 1 | 3 |
  | `prata` | R$ 397,00 | R$ 3.970,00 | 2 | 3 | 5 |
  | `ouro` | R$ 549,00 | R$ 5.490,00 | 3 | 5 | 10 |

  - O anual vale 12 meses e custa 10 mensalidades; no cartão, pode ser parcelado em até 12x pela própria InfinitePay.
  - **Consulta de IA:** toda ação de IA gasta 1 consulta (SPEC-006 R6).
  - **Projetos novos/mês:** conta os projetos criados (inclusive duplicados e importados) no mês corrente, no fuso de Brasília, zerando no dia 1. Arquivar não devolve a vaga; desarquivar não gasta vaga.
  - Não há plano gratuito.
- **R9a. Teste.** A empresa nasce com **7 dias do plano Bronze**, contados do primeiro acesso autenticado (logo depois do cadastro).
  - Toda empresa criada depois da publicação dos Termos v2026-12 nasce com `excluirAoFimDoTeste = true` (R11a). Empresas anteriores ficam com `false`.
  - **Cortesia:** organizações listadas na configuração (a organização dona do Esquadro) têm o `ouro` sem vencimento, não são cobradas e nunca são excluídas por R11a.
- **R9b. Plano efetivo** num instante `t`, nesta ordem:
  1. cortesia → `ouro` (`cortesia`);
  2. `t` ≤ fim do pago → plano pago (`ativa`);
  3. `t` ≤ fim do pago + 7 dias → plano pago (`carencia`, com aviso);
  4. `t` < fim do teste → `bronze` (`teste`);
  5. senão → sem plano (`expirada`).
- **R9c. Bloqueio suave.** Nada é apagado por limite. Ler, editar e exportar o que já existe continua liberado enquanto a conta existir. O limite só barra **crescer**:
  - criar, duplicar ou importar projeto quando os projetos criados no mês já atingiram o limite → 402 `PLANO_LIMITE_PROJETOS`;
  - convidar quando os membros (ativos e pendentes, R23a) já atingiram o limite → 402 `PLANO_LIMITE_USUARIOS`;
  - na situação `expirada` não há plano: criar projeto, convidar e usar IA dão 402 `PLANO_EXPIRADO`.

  Se a empresa já passou do limite de usuários (por exemplo, depois de trocar de plano), nada é retirado: só convidar fica bloqueado até ela mudar de plano ou remover pessoas.
  - No editor, um projeto criado offline que estoura o limite fica **só neste navegador**, com aviso, até haver vaga.
- **R9d. Quem vê:** todos os papéis veem o plano efetivo, os limites e o uso (as mensagens de limite dependem disso). Só o `dono` vê os preços e pede cobranças. Todos os papéis arquivam e desarquivam, se puderem escrever projetos (R5).
- **R10. Cobrança por ciclo pela InfinitePay** (ADR-0021). A InfinitePay só tem links avulsos, sem recorrência, e o webhook não é assinado. Por isso:
  - o dono escolhe plano e ciclo, e o servidor cria a **cobrança** (id = `order_nsu`) e o link;
  - um link pendente é reaproveitado por 7 dias para o mesmo plano e ciclo; depois, nasce outra cobrança. Um link antigo pago depois disso continua sendo honrado;
  - o webhook e o retorno do navegador só **disparam a confirmação**. A verdade é o `payment_check` feito pelo servidor com o handle do Esquadro, o `order_nsu`, o `slug` e o `transaction_nsu`, exigindo `paid = true` e `amount` igual ao valor da cobrança;
  - cada cobrança e cada `transaction_nsu` creditam **no máximo uma vez** (Z30).
- **R10a. Crédito.** Seja `inicio = max(agora, fim do pago, fim do teste)`:
  - primeiro pagamento ou mesmo plano: o fim do pago passa a ser `inicio + ciclo` (1 ou 12 meses);
  - outro plano pago: o que resta do período pago do plano anterior vira dias do novo plano, na proporção dos preços mensais (arredondado para baixo), e o fim do pago passa a ser `agora + dias convertidos + ciclo`. O plano novo vale na hora.
- **R11. Vencimento.**
  - Carência de 7 dias depois do fim do pago (R9b).
  - Avisos **no app**, para o dono: a partir do 5º dia do teste, nos 7 dias antes do vencimento e durante a carência. A única exceção por e-mail é R11b (ADR-0032).
  - Depois da carência, a situação é `expirada` (R9c): só leitura. Os dados de quem **já pagou** só são apagados se a conta for encerrada, com aviso de 30 dias.
- **R11a. Exclusão do teste nunca pago** (v1.5, ADR-0031, Z47). Uma empresa é excluída quando, ao mesmo tempo:
  - `excluirAoFimDoTeste = true`, não é cortesia e **nunca teve pagamento confirmado**;
  - já se passaram **24 h** desde o fim do teste.

  A exclusão apaga todos os dados da empresa (projetos, revisões, catálogo, orçamentos, links públicos, documentos da base de conhecimento, créditos e cobranças pendentes) e a organização no Zitadel, com os usuários que só pertencem a ela. Fica só um registro mínimo, sem dados pessoais (id da organização, instante da exclusão e motivo), para auditoria. A exclusão é idempotente e roda numa rotina periódica, ligada só por `EXCLUSAO_TESTE_HABILITADA=true`.
  - Nas últimas 24 h, o app mostra ao dono uma faixa fixa com a hora da exclusão e o botão "Assinar". Um pagamento confirmado antes da exclusão cancela a exclusão.
- **R11b. E-mail antes da exclusão** (v1.6, ADR-0032, Z49). Os donos de uma empresa sujeita a R11a (marcada, sem cortesia, sem pagamento) recebem dois e-mails:
  - `teste_acabando`: a partir do 5º dia do teste, com a data do fim do teste e da exclusão;
  - `exclusao_24h`: quando o teste termina, com a hora da exclusão.

  Cada aviso é registrado uma vez por empresa, sem endereço nem nome. **A empresa só pode ser excluída 23 h depois de o provedor aceitar o `exclusao_24h`** para pelo menos um dono. Sem isso (provedor fora, sem dono com e-mail), a exclusão espera e o log mostra a pendência. O e-mail leva ao app, nunca a um link de pagamento direto.

### Aprovação do cliente (RF-074) e contrato (RF-073)
- **R12.** Link público por orçamento `enviado`: token aleatório de 256 bits, armazenado com hash, validade = validade do orçamento, revogável.
- **R13.** A página pública mostra 3D somente leitura, módulos, valores, condições e botões "Aprovar" / "Pedir ajuste". Aprovação registra data/hora, IP, *user agent* e aceite das condições (evidência), e publica `esquadro.comercial.orcamento.aprovado.v1`.
- **R14.** Contrato: gerado do orçamento aprovado com template da empresa; assinatura eletrônica por provedor via `AssinaturaPort` (ex.: Clicksign, D4Sign, ZapSign); PDF assinado guardado no storage com hash.

### LGPD (RNF-023)
- **R15.** Dados pessoais de clientes finais (nome, telefone, endereço) em colunas dedicadas, cifradas em repouso (pgcrypto ou cifra na aplicação) e nunca em logs, traces ou prompts de IA (substituídos por `[cliente]`).
- **R16.** Endpoints de titular: exportar e excluir dados de um cliente final; exclusão anonimiza orçamentos (mantém valores para fins fiscais).
- **R17.** Registro de operações de tratamento e DPA disponível ao tenant.

## 3. Exemplos

| ID | Entrada | Esperado |
|---|---|---|
| T-SPEC-007-01 | Token do tenant A, `GET /v1/projetos/{id do B}` | 404 |
| T-SPEC-007-02 | SQL direto com `app.tenant_id = A` em `SELECT * FROM projeto` | Só linhas de A (teste de RLS no banco) |
| T-SPEC-007-03 | Papel `producao`, `POST /v1/orcamentos/{id}/emitir` | 403 |
| T-SPEC-007-04 | Link público após aprovação | Nova tentativa de aprovar → 409; visualização continua |
| T-SPEC-007-05 | Webhook de cobrança repetido 3× | Um único efeito (idempotência por `event_id`) |
| T-SPEC-007-06 | Log de criação de projeto com cliente "Marina" | Nenhuma ocorrência de "Marina" no Loki |
| T-SPEC-007-07 | Cadastro com e-mail já usado | 202 com a mesma mensagem do e-mail novo; nenhuma organização nova |
| T-SPEC-007-08 | Falha ao criar a concessão do projeto no meio do cadastro | Organização removida; nada sobra no IdP |
| T-SPEC-007-09 | Único dono tenta virar `projetista` | 409 `EQUIPE_ULTIMO_DONO` |
| T-SPEC-007-10 | Dono da empresa A convida, altera ou remove usuário da B | 404 |
| T-SPEC-007-11 | Logo SVG ou PNG renomeado de `.exe` | 422 |
| T-SPEC-007-12 | Rota nova registrada sem caso no teste de isolamento | CI falha |
| T-SPEC-007-13 | Dois donos ativos se rebaixam ao mesmo tempo | Um pedido 200, o outro 409 `EQUIPE_ULTIMO_DONO`; sobra um dono |
| T-SPEC-007-14 | Convite para e-mail que já é membro de outra empresa | 409 `EQUIPE_EMAIL_EM_USO`; nada criado |
| T-SPEC-007-15 | Papel `projetista` chama `GET /v1/equipe` | 403 |
| T-SPEC-007-16 | Único dono ativo + um convidado `dono` pendente; o ativo se remove | 409 `EQUIPE_ULTIMO_DONO` |
| T-SPEC-007-17 | Empresa no Bronze que já criou 3 projetos no mês (fuso de Brasília) cria o 4º | 402 `PLANO_LIMITE_PROJETOS`; arquivar um não libera vaga; no dia 1 do mês seguinte → 201 (Z48) |
| T-SPEC-007-18 | Teste de 7 dias termina sem pagamento | Situação `expirada` no 8º dia, sem carência; criar projeto e usar a IA → 402 `PLANO_EXPIRADO`; nada apagado pela F8.1 |
| T-SPEC-007-19 | Webhook com `paid: true` no corpo, mas o `payment_check` responde `paid: false` | Nada muda |
| T-SPEC-007-20 | Prata mensal pago durante o teste | Fim do pago = fim do teste + 1 mês |
| T-SPEC-007-21 | `transaction_nsu` já creditado chega para outra cobrança | Recusado; nenhum crédito novo |
| T-SPEC-007-22 | Empresa no Prata com 2 pessoas convida a 3ª | 402 `PLANO_LIMITE_USUARIOS`; na situação `expirada`, 402 `PLANO_EXPIRADO` |
| T-SPEC-007-23 | Dez criações de projeto simultâneas numa empresa Bronze sem projetos no mês | Exatamente 3 respostas 201; as outras 402 (bloqueio por empresa na transação) |
| T-SPEC-007-24 | Banco com planos `oficina` e `industria` gravados recebe a migração 14 | Viram `prata` e `ouro`; CHECK só aceita os ids novos; RLS continua forçado |
| T-SPEC-007-25 | Empresas de teste marcadas, vencidas há 25 h e há 23 h, uma paga, uma cortesia e uma sem a marca; rotina roda duas vezes | Só a vencida há 25 h some, em todas as tabelas com `tenant_id`; as outras ficam idênticas; a segunda volta não muda nada; organização removida uma vez (Z47) |
| T-SPEC-007-26 | Webhook de pagamento em confirmação quando a rotina chega à empresa | A rotina pula a empresa; o crédito entra; ela nunca mais é excluível |
| T-SPEC-007-27 | `DELETE /interno/organizacoes/{id}` no `cadastro-svc` sem segredo, com segredo errado ou com token de usuário | 401, sem chamar o Zitadel; com o segredo: 204, e repetir também dá 204 |
| T-SPEC-007-28 | Conta excluída, token ainda válido, `GET /v1/assinatura` | 410 `CONTA_EXCLUIDA`; nenhum teste novo criado |
| T-SPEC-007-29 | Empresa excluível sem `exclusao_24h`, com ele aceito há 22,9 h, há 23 h, e com pagamento depois do aviso | Só a de 23 h é excluída (Z49) |
| T-SPEC-007-30 | Provedor de e-mail fora durante uma volta | Nada registrado nem excluído; log `aviso.pendente`; as outras empresas seguem; a volta seguinte tenta de novo |
| T-SPEC-007-31 | Quatro rotinas ao mesmo tempo, repetidas | Um e-mail e um registro por empresa e tipo |
| T-SPEC-007-32 | `POST /interno/avisos` para uma empresa com dois donos ativos, um dono bloqueado e um projetista | Um e-mail para cada dono ativo, nunca dois endereços na mesma mensagem; nada pessoal no log |
| T-SPEC-007-33 | `POST /interno/avisos` sem segredo, com corpo fora do esquema, sem dono ativo, sem a chave do Brevo | 401, 422, 409 `AVISO_SEM_DESTINATARIO`, 503 `AVISO_NAO_CONFIGURADO`; nenhum e-mail |
| T-SPEC-007-34 | A aplicação tenta gravar `aceito_em` no passado, alterar ou apagar um aviso | Recusado pelo banco |

## Decisões de implementação (F8.1, 2026-12-06)
- **Ids antigos.** `oficina` → `prata`, `industria` → `ouro`, `inicial` → sem plano. A migração 14 do `projeto-svc` troca os ids gravados em `assinatura.plano_pago` e `assinatura.cobranca.plano`; a leitura também aplica o mapeamento (`planoDoIdGravado`) por segurança.
- **Contagem do mês (Z48).** Conta as linhas de `projeto` com `criado_em` no mês de Brasília (UTC−3, virada às 03:00 UTC do dia 1), arquivadas incluídas. Contar e inserir acontecem na mesma transação, sob `pg_advisory_xact_lock` por empresa; criar, duplicar e importar passam pelo limite; desarquivar não. Projetos criados no mês antes do deploy contam.
- **Situação `expirada`.** Criar, duplicar e importar projeto, convidar pessoa e debitar consulta de IA respondem 402 `PLANO_EXPIRADO` (com `situacao: "expirada"`). Ler, editar, exportar e arquivar continuam.
- **Marca `excluirAoFimDoTeste`.** A coluna `excluir_ao_fim_do_teste` (default `false`) nasce na migração 14; gravar `true` para quem aceitou os termos novos (`TERMOS_EXCLUSAO_DESDE`) e a exclusão em si (R11a) ficam para a F8.2.

## Decisões de implementação (F8.2, 2026-12-07)
Detalhe técnico em [ADR-0031, "Implementação da exclusão"](../../04-arquitetura/adr/ADR-0031-planos-bronze-prata-ouro-e-exclusao-do-teste.md); operação no [runbook](../../12-observabilidade/runbooks/rb-exclusao-teste.md).
- **Marca (R9a).** Gravada no primeiro acesso ao `projeto-svc`, junto com o id da organização. Vale `true` só com `TERMOS_EXCLUSAO_DESDE` definido, instante da criação ≥ ele, organização conhecida e fora da cortesia. Nunca muda depois (gatilho no banco).
- **Quem apaga.** A função `SECURITY DEFINER` `assinatura.excluir_conta_de_teste` (migração 15, dono `esquadro_dono`) confere tudo de novo com a assinatura travada. "Nunca pagou" quer dizer sem plano pago e **sem nenhuma linha em `assinatura.credito`**. A função apaga as 19 tabelas com `tenant_id` numa transação e grava `assinatura.exclusoes_conta` sem dados pessoais. A aplicação não ganhou `DELETE` nas tabelas, e o RLS continua forçado.
- **Pagamento vence.** A confirmação segura a trava da empresa, e a exclusão pula quem está travado. Um link pedido nas últimas 24 h adia a exclusão. Um pagamento que chega depois da exclusão não recria nada, e o `order_nsu` fica no registro para estorno.
- **Zitadel.** O `cadastro-svc` ganhou `DELETE /interno/organizacoes/{id}`. A rota usa o segredo do Secret `cadastro-interno`, compara em tempo constante, protege a organização dona e trata `not_found` como feito. O `projeto-svc` repete a cada volta até receber 204.
- **Conta excluída.** Não renasce com o token ainda válido: 410 `CONTA_EXCLUIDA`. As sobras gravadas nesse intervalo saem nas voltas seguintes (até 1 h depois da remoção no Zitadel).
- **Avisos (R11).** `exclusaoEm` em `GET /v1/assinatura` vem para todos os papéis (contrato 1.28.0). O dono vê o aviso do 5º dia ("Seu teste termina em … Assine um plano para manter seus projetos.") e, nas últimas 24 h, uma faixa presa no topo com a data e a hora de Brasília e o botão "Assinar". Os outros papéis veem a mesma faixa, sem botão, pedindo para falar com o dono.
- **Chave.** O serviço recusa subir com `EXCLUSAO_TESTE_HABILITADA=true` sem a cobrança aberta, sem `TERMOS_EXCLUSAO_DESDE`, sem o banco ou sem a URL e o segredo do `cadastro-svc`.

## Decisões de implementação (F8.4, 2026-12-07)
Detalhe técnico em [ADR-0032, "Implementação"](../../04-arquitetura/adr/ADR-0032-email-de-aviso-antes-da-exclusao.md).
- **Janelas.** `teste_acabando` só entre o 5º dia e o fim do teste; `exclusao_24h` a partir do fim do teste. Quem perdeu a primeira janela recebe só o segundo.
- **`exclusaoEm` (contrato 1.28.1).** Durante o teste: fim do teste + 24 h. Teste vencido e aviso ainda não aceito: agora + 24 h. Aviso aceito: a hora escrita no e-mail, que não muda mais. A exclusão não acontece antes dessa hora.
- **Donos.** Usuário humano ativo da organização, com o papel `dono` e o convite aceito. Basta o provedor aceitar para um deles.
- **Sem a chave do Brevo.** O `cadastro-svc` sobe e responde 503 ao aviso; nada é excluído.

## Histórico
- v1.6.1 (2026-12-07) — Decisões de implementação da F8.4; T-SPEC-007-29 a 34.
- v1.6 (2026-12-07) — R11b: e-mail aos donos antes da exclusão, condição para excluir (ADR-0032, Z49).
- v1.5.2 (2026-12-07) — Decisões de implementação da F8.2; R22 com a exceção da rota interna; T-SPEC-007-25 a 28.
- v1.5.1 (2026-12-06) — Decisões de implementação da F8.1; T-SPEC-007-17, 18, 20 e 22 com os planos novos; T-SPEC-007-23 e 24.
- v1.5 (2026-12-06) — R9–R11a: planos Bronze, Prata e Ouro, teste de 7 dias, situação `expirada`, projetos novos por mês e exclusão do teste nunca pago (ADR-0031).
- v1.0 (2026-11-08) — Especificação inicial.
- v1.4 (2026-11-12) — R9–R11 reescritos: planos com valores provisórios, teste de 14 dias, plano efetivo, bloqueio suave, cobrança por ciclo pela InfinitePay com confirmação no servidor e crédito proporcional na troca de plano (F3.5, ADR-0021); T-SPEC-007-17 a 22.
- v1.3 (2026-11-12) — R23a–R23d: quem é membro, situação, convite, reenvio e remoção (F3.4d); T-SPEC-007-13 a 16.
- v1.2 (2026-11-10) — R24: logo preparada no navegador (redução e conversão, inclusive de SVG) antes do envio.
- v1.1 (2026-11-10) — R1 passa a Zitadel (ADR-0015); R7 cobre todas as rotas registradas; R18–R26 (autocadastro, equipe, perfil e padrão comercial — F3.4, ADR-0020).
