# ADR-0026 — Servidor MCP no `ia-svc`, com cliente pré-registrado no Zitadel e permissões por papel

- Status: Aceito
- Data: 2026-12-02
- Refina: [ADR-0011](ADR-0011-ia-langgraph-mcp.md) (MCP) e [ADR-0023](ADR-0023-ia-svc-opus-saida-estruturada-creditos.md) §8 (identidade no `ia-svc`)
- Requisitos: RF-063; SPEC-006 R13, R17, R25; Z42

## Contexto
1. A especificação de autorização do MCP trata o servidor como recurso OAuth 2.1: ele publica a *Protected Resource Metadata* (RFC 9728) e o cliente obtém o token no servidor de autorização. Para registrar o cliente, a versão atual permite registro dinâmico (RFC 7591), e o rascunho o substitui pelo *Client ID Metadata Document*.
2. O servidor de autorização em produção é o Zitadel (ADR-0015). A documentação dele descreve o registro dinâmico como desligado por padrão, e listas de terceiros ainda o dão como não implementado. O Zitadel não tem escopos OAuth próprios por aplicação; o que controla acesso são os **papéis** do projeto.
3. O Claude aceita conectores com cliente OAuth pré-registrado ("Use your own OAuth client"), com o *redirect* `https://claude.ai/api/mcp/auth_callback`.
4. A borda é o nginx do host da VPS (ADR-0013), e só o dono da VPS o altera.
5. As ferramentas previstas são de leitura e simulação. Nenhuma precisa do modelo.

## Decisão
1. **Onde:** o `/mcp` fica no `ia-svc`, com o SDK oficial `mcp` 2.x (Python), transporte *Streamable HTTP* sem estado e uma réplica. Não há sessão MCP guardada no servidor: cada requisição traz o token.
2. **Cliente pré-registrado:** um aplicativo novo, "Esquadro MCP", no projeto Esquadro do Zitadel. É público, usa PKCE S256, tem token de acesso JWT, "assert roles" ligado e os *redirect URIs* do Claude. É criado por um script entregue pronto (`infra/k3s-compartilhado/configurar-zitadel-mcp.py`, no padrão do `configurar-zitadel-oidc.py`), que grava o *client id* no Secret opcional `esquadro/ia-mcp` (lido como `IA_MCP_CLIENT_ID`) e o imprime, porque ele não é segredo e vai no conector do Claude. Fica sem registro dinâmico até o Zitadel e a especificação MCP firmarem o mecanismo.
3. **Validação do token:** é a mesma do `ia-svc` (JWKS do Zitadel, `iss`, `aud` = projeto, RS256, `exp` obrigatório), com uma exigência a mais: `client_id` (ou `azp`) igual a `IA_MCP_CLIENT_ID`. O token do editor não abre o `/mcp`, e um token MCP vazado não serve ao editor, porque o BFF usa a sessão por cookie.
4. **Escopos → papéis:** os escopos da SPEC antiga (`projetos:ler`, `orcamento:simular`…) viram regras de papel por ferramenta (SPEC-006 R25). `insufficient_scope` é o código do erro da ferramenta quando falta papel.
5. **Somente leitura:** o `ia-svc` tem uma lista fechada de chamadas de saída (Z42): `GET /v1/projetos`, `GET /v1/projetos/{id}` e `GET /v1/catalogo/itens` no `projeto-svc`, `POST /interno/catalogo/buscar` no `projeto-svc` e `POST /interno/engenharia/simular` no `producao-svc`. Um teste de propriedade garante que nenhuma ferramenta sai dessa lista.
6. **Borda:** um NodePort novo, `30084`, só em `127.0.0.1`, para o `ia-svc`. O nginx do host ganha `location = /.well-known/oauth-protected-resource/mcp` e `location /mcp`, com `proxy_buffering off`, leitura de 120 s e `limit_req` próprio. A mudança vai em `infra/k3s-compartilhado/nginx-marcenaria.conf` e é aplicada pelo dono da VPS com `atualizar-vhost.sh`. A NetworkPolicy do `ia-svc` passa a admitir `10.42.0.1/32`, a borda do host, só nessa porta.
7. **O `ia-svc` entra no Argo agora**, sem a chave da Anthropic: gerar, revisar e perguntar seguem indisponíveis (R12), e o MCP funciona.

## Consequências
- (+) Nenhuma ferramenta escreve, e nenhuma chama o modelo nem gasta crédito.
- (+) O acesso por MCP respeita os mesmos papéis e a mesma RLS do editor.
- (−) Cada cliente MCP novo (outro *redirect*) exige editar o aplicativo no Zitadel.
- (−) Sem escopos reais, não dá para conceder ao agente menos do que o papel do usuário. Um usuário que quer um agente só de leitura precisa de um usuário com papel `leitura`.
- (−) Mais uma porta na borda, com limite de taxa no nginx e no `ia-svc`.

## Confirmação
- `services/ia-svc/tests/test_mcp.py`: 401 com `resource_metadata`, token de outro cliente recusado, papéis por ferramenta, `rate_limited` e Z42 (lista de saída).
- Teste manual do Bronks: conectar o Claude ao `/mcp` com o *client id* e chamar `listar_projetos`. **Feito em 2026-12-02:** login pelo Zitadel com o cliente pré-registrado, as seis ferramentas listadas e `listar_projetos` devolveu os projetos da empresa. O token de acesso do Zitadel traz o `client_id` esperado.
- Na ativação, a quota do namespace `esquadro` (`deploy/bootstrap/namespace-esquadro.yaml`) precisou de um terceiro NodePort e de mais memória para o `ia-svc`.
