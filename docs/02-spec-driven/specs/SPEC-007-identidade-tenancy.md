# SPEC-007 — Identidade, empresas, planos e aprovação do cliente

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.3) |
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
- **R22.** Só o `cadastro-svc` tem credencial administrativa do IdP (`IAM_ORG_MANAGER`), e ele só recebe tráfego do BFF.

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
- **R9.** Planos `Inicial`, `Oficina`, `Indústria` com limites: usuários, projetos ativos, gerações de IA/mês, conectores de fornecedor. Limites avaliados no BFF/serviço com contador no Valkey + verdade no Postgres.
- **R10.** Cobrança recorrente por provedor brasileiro com Pix e cartão (ex.: Asaas, Pagar.me ou Stripe BR) via adaptador `CobrancaPort`; *webhooks* assinados e idempotentes atualizam o status da assinatura.
- **R11.** Inadimplência: 7 dias de carência → modo somente leitura (exportações continuam) → nunca apagar dados sem aviso de 30 dias.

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

## Histórico
- v1.0 (2026-11-08) — Especificação inicial.
- v1.3 (2026-11-12) — R23a–R23d: quem é membro, situação, convite, reenvio e remoção (F3.4d); T-SPEC-007-13 a 16.
- v1.2 (2026-11-10) — R24: logo preparada no navegador (redução e conversão, inclusive de SVG) antes do envio.
- v1.1 (2026-11-10) — R1 passa a Zitadel (ADR-0015); R7 cobre todas as rotas registradas; R18–R26 (autocadastro, equipe, perfil e padrão comercial — F3.4, ADR-0020).
