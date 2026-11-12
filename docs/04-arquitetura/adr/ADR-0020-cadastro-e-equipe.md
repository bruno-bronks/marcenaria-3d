# ADR-0020 — Autocadastro de marcenarias e gestão de equipe (cadastro-svc)

- Status: Aceito
- Data: 2026-11-10
- Requisitos: F3.4; RF-070, RF-071; SPEC-007 R18–R25; RNF-020, RNF-022
- Relacionados: ADR-0015 (Zitadel), ADR-0016 (sessão no BFF), ADR-0013 (VPS compartilhada)

## Contexto
Decisão do produto (F3-plano §1): **autocadastro aberto**. Hoje uma empresa nova só existe se alguém criar à mão, no console do Zitadel:
- a organização;
- o usuário;
- a concessão do projeto Esquadro;
- o papel `dono`.

O dono também não consegue convidar a equipe pelo app.

Fazer isso por API exige uma credencial com poder sobre **todas** as organizações da instância. Essa é a credencial mais perigosa do sistema: quem a tiver cria, lê e altera usuários de qualquer marcenaria.

Fatos verificados no código-fonte do Zitadel v4.20.0 (`cmd/defaults.yaml` e `internal/domain/permission.go`), porque a documentação diverge:
- `IAM_ORG_MANAGER` tem `org.create`, `user.write`, `user.grant.write`, `user.grant.delete`, `project.grant.write` e `project.read`, e **não** tem permissões de instância (SMTP, políticas da instância, membros do IAM).
- `IAM_USER_MANAGER` não tem `org.create`.
- A permissão `project.grant.create`, citada na doc do `CreateProjectGrant`, não existe no código. A permissão real é `project.grant.write`.

## Decisão
1. **Serviço próprio e mínimo, `cadastro-svc`** (TS/Fastify, mesmo chart dos outros). É o **único** componente com a credencial de administração do Zitadel.
   - Recebe tráfego só do BFF (NetworkPolicy).
   - Tem saída só para o Zitadel (in-cluster) e para o Cloudflare (verificação do Turnstile).
   - Não tem banco.
   - O BFF continua sem nenhuma credencial administrativa.
2. **Credencial:** usuário de máquina `esquadro-cadastro` com o papel de instância **`IAM_ORG_MANAGER`** (o menor que cobre criar organização, usuário, concessão e papel).
   - Autenticação por **chave JWT** (perfil `private_key_jwt`, grant `jwt-bearer`), em Secret do Kubernetes.
   - Token de acesso de vida curta, renovado em memória.
   - A chave é criada pelo dono da VPS no console e gravada no Secret direto no servidor.
3. **Autocadastro sem senha nos nossos serviços:**
   - O formulário pede empresa, nome, e-mail, aceite dos termos e o token do Turnstile.
   - O `cadastro-svc` executa uma **saga com compensação**:
     1. cria a organização (`AddOrganization`);
     2. cria o usuário humano sem senha;
     3. cria a concessão do projeto Esquadro para a organização nova, com os 4 papéis;
     4. cria a autorização `dono`;
     5. cria o código de convite (`CreateInviteCode`, `sendCode`).
   - Se um passo falha, a organização criada é removida.
   - O **Zitadel** envia o e-mail. A pessoa verifica o endereço e define a senha na tela de login do Zitadel. A senha nunca passa pelo Esquadro.
4. **E-mail pelo Brevo, configurado no Zitadel:**
   - O provedor SMTP é configurado no Zitadel (`smtp-relay.brevo.com:587`, STARTTLS), com remetente `nao-responda@bronks.ia.br` e SPF/DKIM/DMARC no DNS.
   - Os serviços do Esquadro não enviam e-mail nem guardam a chave do Brevo.
5. **Proteção contra abuso:**
   - **Cloudflare Turnstile**, verificado no servidor (`siteverify` com `remoteip`, conferindo `hostname` e `action = "cadastro"`), mais um campo-isca.
   - Limites em memória, válidos porque o serviço roda com uma réplica: 5 cadastros por IP por hora, 20 por IP por dia e **200 por dia no total** (abaixo da cota de 300/dia do Brevo).
   - A resposta é **sempre a mesma** ("Se o e-mail puder ser usado, você vai receber um convite"), exista ou não cadastro com aquele e-mail. Assim a rota não serve para descobrir quem é cliente.
6. **Equipe:**
   - O dono convida por e-mail com papéis entre `dono`, `projetista`, `producao` e `leitura`; o fluxo é o mesmo (usuário sem senha, autorização, convite).
   - O dono pode alterar papéis (`UpdateAuthorization`, que substitui a lista inteira) e remover membros (`DeleteAuthorization` e remoção do usuário; ver detalhes da F3.4d).
   - Tudo só na organização **do próprio token**: o `cadastro-svc` lê a organização da claim `urn:zitadel:iam:user:resourceowner:id` do JWT validado e nunca de um parâmetro.
   - **Invariante (Z23):** toda empresa tem pelo menos um dono ativo. Rebaixar ou remover o último dono responde `409 EQUIPE_ULTIMO_DONO`.
   - As mudanças são serializadas por empresa com uma trava em memória (uma réplica), o que evita que dois donos se rebaixem ao mesmo tempo.
   - Limite: 20 convites por empresa por dia.
7. **Efeito das mudanças de papel:** valem no próximo token. Com o token de acesso em 15 minutos (pendência de configuração do dono da VPS), uma remoção leva no máximo 15 minutos para cortar o acesso. A sessão do BFF renova e recebe o token sem papéis, o que resulta em 403.
8. **Perfil da empresa e configuração comercial padrão** ficam no `projeto-svc` (módulo `empresa`, esquema `empresa` com RLS), e não no `cadastro-svc`: são dados de negócio, sem credencial administrativa.
   - A empresa ganha o perfil na primeira leitura (criação preguiçosa), sem saga entre serviços.
9. **Tela de cadastro numa página própria** (`/cadastro`), com CSP própria:
   - o widget do Turnstile exige `script-src` e `frame-src` de `https://challenges.cloudflare.com`;
   - essa exceção vale **só** nessa página; o editor continua sem nenhuma origem externa;
   - os Termos de Uso e a Política de Privacidade (`docs/legal/`, versão `2026-11-11`) são publicados como páginas estáticas, e a versão aceita precisa ser igual a `VERSAO_TERMOS` do `cadastro-svc`.
10. **O BFF não repassa o token do usuário ao `cadastro-svc` em `/v1/cadastro`**, mesmo com sessão aberta. Só as rotas de equipe (`/v1/equipe*`, F3.4d) levam o token, porque é dele que vêm a organização e o papel. A verificação de origem nas escritas continua valendo, e o IP do cliente é o calculado pelo próprio BFF.

## Alternativas descartadas
- **Tela de registro de organização do próprio Zitadel com Actions:** a concessão do projeto e o papel exigiriam um *webhook* com a mesma credencial, e o formulário não teria Turnstile nem aceite de termos versionado.
- **Credencial no BFF:** o BFF é exposto à internet e processa todas as requisições. Uma falha nele entregaria a instância inteira.
- **`IAM_OWNER`:** poderia alterar o SMTP, as políticas e os administradores da instância, o que é desnecessário.

## Consequências
- (+) A credencial mais sensível fica num serviço pequeno, sem banco, com superfície mínima e tráfego só do BFF.
- (+) Nenhuma senha passa pelo Esquadro, e a verificação de e-mail vem de graça pelo convite.
- (+) A rota de cadastro não revela quem já é cliente.
- (−) Mais um pod na VPS (~60 MB), registrado no orçamento de memória do ADR-0013.
- (−) Os limites em memória zeram quando o pod reinicia. Isso é aceitável com o Turnstile e o teto diário; com mais de uma réplica, os limites vão para o Valkey.
- (−) Depende do Zitadel para o e-mail: se o SMTP falhar, o cadastro fica pendente. O dono reenvia o convite pela tela de equipe, e o cadastro ainda pendente pode ser refeito com o mesmo e-mail.

## Confirmação
- Testes de integração contra um **Zitadel v4.20.0 real** (Testcontainers, com o Postgres e o Mailpit como SMTP):
  - o cadastro cria organização, concessão e dono, e o e-mail de convite chega com o link da tela de definição de senha;
  - quando um passo falha no meio, nada fica criado;
  - o mesmo e-mail duas vezes dá a mesma resposta, sem segunda organização.
- Equipe:
  - convidar, mudar papel e remover só funcionam na própria organização;
  - o último dono não sai;
  - dois rebaixamentos simultâneos deixam um dono.
- Turnstile inválido, campo-isca preenchido e estouro de limite dão 400/429 sem chamar o Zitadel.
- NetworkPolicy: só o BFF alcança o `cadastro-svc` (teste de simulação no cluster, como no ADR-0018).

## Detalhes de implementação (F3.4c, 2026-11-11)
Conferidos nos `.proto` e no código Go da tag v4.20.0 (`proto/zitadel/{org,user,project,authorization}/v2/*.proto`, `internal/api/grpc/user/v2/{user,human}.go`, `internal/command/{user_human,user_v2_invite,project_grant}.go`, `internal/repository/org/org.go`):
- **Rotas usadas:**
  - `POST /v2/users` (ListUsers), com `orQuery` de e-mail, nome de usuário e login, sem diferenciar maiúsculas;
  - `POST /v2/organizations` (AddOrganization, só `name`, **sem** `admins`);
  - `POST /v2/users/new` (CreateUser);
  - Connect `ProjectService/CreateProjectGrant` e `AuthorizationService/CreateAuthorization`;
  - `POST /v2/users/{id}/invite_code` com `sendCode.applicationName`;
  - `DELETE /v2/organizations/{id}` (compensação; exige `org.delete`, que o `IAM_ORG_MANAGER` tem).
- **Usuário sem senha e um e-mail só:**
  - O `CreateUser` aceita criar sem senha: o `oneof password_type` não é obrigatório.
  - `email.isVerified: false` liga `NoEmailVerification`, e o Zitadel não manda o e-mail de verificação à parte. Sem isso, a pessoa receberia dois e-mails.
  - O e-mail é marcado como verificado quando a pessoa usa o código do convite (`VerifyInviteCode`).
- **Aceite (R18):** versão, instante ISO e IP vão como metadados do usuário (`esquadro.aceite.versao`, `.instante` e `.ip`) **no próprio CreateUser** (campo `metadata`). O registro é atômico com o usuário e dispensa um passo da saga.
- **Link do convite:** o `urlTemplate` fica omitido. O Zitadel usa a tela `/ui/login/user/invite` do login embutido, porque a instância roda com `LoginV2.Required=false`.
- **Nome da organização:** no Zitadel o nome é **único na instância**, e duas marcenarias podem ter o mesmo nome.
  - A organização recebe `"<empresa> · <6 caracteres aleatórios>"`.
  - O nome exibido no app continua vindo do perfil da empresa (R24).
- **E-mail já usado (R20):**
  - Nada é criado.
  - O serviço tenta reemitir o convite. Se a pessoa ainda não definiu a senha, ela recebe um convite novo (é o "cadastro pendente pode ser refeito" acima). Se já definiu, o Zitadel recusa com `failed_precondition` e nada acontece.
  - Se a projeção do Zitadel ainda não mostra o usuário e o `CreateUser` responde `already_exists`, a organização recém-criada é removida e a resposta é a mesma 202.
- **Respostas:**
  - **202 idêntico** para e-mail novo, e-mail existente e convite que falhou depois da criação. Esse último fica registrado no log como erro, sem dado pessoal.
  - O 202 é segurado até **2,5 s + até 0,4 s aleatórios**, contados da chegada da requisição, para o tempo não denunciar o caminho. O valor cobre a saga típica: 7 chamadas de 50 a 200 ms.
  - Falha **antes** de criar qualquer coisa ou falha compensada: **503** "nada foi criado; tente de novo". Só acontece com o IdP com defeito, e aí vale para qualquer e-mail.
  - Sem `x-cliente-ip` válido, a requisição não veio do BFF: **403 `ORIGEM_RECUSADA`**.
  - Termos em versão diferente da vigente: **422 `CADASTRO_TERMOS_DESATUALIZADOS`**.
  - Limite estourado: **429 `CADASTRO_LIMITE_EXCEDIDO`** com `Retry-After`.
- **Ordem das verificações:**
  1. configuração;
  2. origem;
  3. campo-isca;
  4. corpo;
  5. versão dos termos;
  6. limites (checados antes do Turnstile);
  7. Turnstile;
  8. registro no limite;
  9. saga.

  Nenhuma chamada externa é feita antes do Turnstile.
- **Limites:**
  - Janela deslizante: "no máximo N em quaisquer 24 h" garante o teto em qualquer dia de calendário.
  - Os limites e a trava por e-mail (envios simultâneos compartilham uma execução) são genéricos. A F3.4d reaproveita os dois: 20 convites por empresa por dia, e mudanças de equipe serializadas por empresa (Z23).
- **Configuração ausente ou inválida:** o pod sobe, `/healthz` responde 200, `/readyz` responde 503 listando só os **nomes** das variáveis faltantes e `/v1/cadastro` responde 503.
- **NetworkPolicy:**
  - Entrada só do pod `bff`. O chart ganhou `entradaDaObservabilidade` (padrão `true`; `false` aqui).
  - Saída: DNS, Zitadel (`2.25.140.67/32:443`) e a internet pública **só na 443**, sem redes privadas, CGNAT nem link-local. A exceção existe porque os IPs da Cloudflare são anycast e não dá para fixá-los.
- **Orçamento:** a quota do namespace `esquadro` sobe para 896 Mi e 2,5 CPU de limite. Com 768 Mi, o pod extra do RollingUpdate do `projeto-svc` seria recusado.

## Detalhes de implementação (F3.4d, 2026-11-12)
Conferidos em `proto/zitadel/{authorization,user,filter}/v2/*.proto` e em `internal/command/user_v2.go` da tag v4.20.0.
- **Rotas do `cadastro-svc`** (contrato 1.11.0), todas autenticadas pelo access token que o BFF repassa **só** em `/v1/equipe*`:
  - `GET /v1/equipe`: lista os membros;
  - `POST /v1/equipe/convites`: convida;
  - `POST /v1/equipe/{id}/convite`: reenvia o convite de um pendente;
  - `PUT /v1/equipe/{id}/papeis`: substitui os papéis;
  - `DELETE /v1/equipe/{id}`: remove.
- **Token:** validado com o mesmo adaptador dos outros serviços (`@esquadro/identidade`: emissor `ZITADEL_URL`, audiência `ZITADEL_PROJETO_ID`, JWKS do Zitadel). A organização vem da claim `urn:zitadel:iam:user:resourceowner:id`; o adaptador passa a expor esse id (`organizacao`) além do tenant.
- **Quem é membro (R23a):** usuário humano da organização com autorização no projeto Esquadro (`ListAuthorizations` filtrado por projeto e organização, e `ListUsers` por `inUserIdsQuery`). O resto da organização é invisível para a tela. Isso protege a organização dona do projeto, onde ficam também o administrador do Zitadel e o usuário de máquina.
- **Situação do membro:** no Zitadel v4, o usuário criado sem senha já nasce `USER_STATE_ACTIVE` (e não `INITIAL`), o que a integração real mostrou. Por isso `ativo` quer dizer "aceitou o convite": `human.email.isVerified` ou `human.passwordChanged` presente. `LOCKED`, `INACTIVE` ou autorização desativada dão `inativo`.
- **Remoção (R23d):** `DeleteAuthorization` primeiro (corta o acesso mesmo que o passo seguinte falhe) e depois `DeleteUser`, que libera o e-mail. A desativação, prevista antes, foi descartada porque prenderia o e-mail para sempre e porque o Zitadel recusa desativar usuário ainda pendente (`Errors.User.CantDeactivateInitial`). Na organização dona do projeto, só a autorização sai. Uma nova tentativa depois de falha parcial é idempotente (`not_found` conta como feito).
- **Convite (R23c):** `CreateUser` sem senha e `CreateAuthorization` com os papéis; se a autorização falha, o usuário recém-criado é apagado (503, nada fica). Depois, `CreateInviteCode` com `sendCode`; falha aqui responde 201 com `convite: "falhou"`. O reenvio usa o mesmo `CreateInviteCode`, que invalida o código anterior.
- **Z23 sob concorrência:** cada mudança de equipe roda serializada por organização (`trava.serializar`). Dentro da vez, o serviço relê membros e autorizações, verifica Z23 sobre o estado **depois** da operação e só então escreve. Como as consultas do Zitadel vêm de projeções (consistência eventual), depois de cada escrita o serviço espera a leitura refletir a mudança (até 3 s, em passos de 150 ms) antes de liberar a vez. Assim, o pedido seguinte nunca decide com dado velho. Se o prazo estourar, a vez é liberada e um aviso vai para o log.
- **Limites:** 20 convites (novos ou reenviados) por organização em 24 h e 80 no total em 24 h. Somados aos 200 do autocadastro, ficam em 280, abaixo da cota de 300/dia do Brevo.
- **Respostas de erro:** 401 `NAO_AUTENTICADO`, 403 `SEM_PERMISSAO` (não é dono), 404 `EQUIPE_MEMBRO_NAO_ENCONTRADO` (inclusive membro de outra empresa, Z25), 409 `EQUIPE_ULTIMO_DONO`, `EQUIPE_EMAIL_EM_USO` e `EQUIPE_JA_ATIVO`, 422 `REQUISICAO_INVALIDA`, 429 `EQUIPE_LIMITE_CONVITES` e 503 `SERVICO_INDISPONIVEL`.
- **Revelação de e-mail:** `EQUIPE_EMAIL_EM_USO` diz a um dono autenticado que um e-mail já tem conta. É aceito: sem isso não haveria como explicar a recusa, e o limite de 20 por dia por empresa impede usar a rota para varrer e-mails. O autocadastro, que é público, continua sem revelar nada (R20).
- **Testes:** além dos testes de rota, um teste baseado em modelo (`fast-check`, `test/equipe.prop.test.ts`) aplica sequências aleatórias e concorrentes de convites, mudanças de papel e remoções contra o Zitadel simulado e confere Z23 depois de cada passo.
