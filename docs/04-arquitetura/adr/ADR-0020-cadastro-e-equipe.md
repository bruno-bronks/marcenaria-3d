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
   - O dono pode alterar papéis (`UpdateAuthorization`, que substitui a lista inteira) e remover membros (`DeleteAuthorization` e desativação do usuário).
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
10. **O BFF não repassa o token do usuário ao `cadastro-svc`**, mesmo com sessão aberta. A verificação de origem nas escritas continua valendo, e o IP do cliente é o calculado pelo próprio BFF.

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
