# Ensaio de carga (F6.1)

Mede o Esquadro 3D com **40 usuários virtuais por 10 minutos sobre 150 empresas**, com limites iguais aos SLOs
([observabilidade.md §1](../../docs/12-observabilidade/observabilidade.md), RNF-001 e RNF-004). Plano: [F6-plano.md](../../docs/14-roadmap/F6-plano.md) (A1–A3).

**Nunca contra a produção.** A VPS tem 2 núcleos divididos com outros projetos (A1). O ensaio roda inteiro numa
máquina do GitHub: Postgres, serviços compilados do próprio commit e um emissor OIDC de teste.

## Peças

| Arquivo | O que faz |
|---|---|
| `emissor.mjs` | Faz o papel do Zitadel. Gera um par RSA (RS256) em memória e serve a descoberta OIDC e o JWKS em `https://localhost` (porta 443) com um certificado autoassinado. Grava `tokens.json` (150 empresas × `dono`, `projetista`, `producao`, `leitura`, validade de 2 h, com o cookie de sessão do BFF de cada um), `tls.crt` e `sessao.chave`. |
| `preparar-banco.sql` | Papéis `esquadro_dono` e `esquadro_app` (sem BYPASSRLS) e permissões iguais às da VPS (ADR-0014). As migrações são aplicadas pelo projeto-svc na partida. |
| `subir-servicos.sh` | Sobe projeto-svc, producao-svc e bff (`dist/main.js`) com o limite de CPU (veja abaixo) e espera o `/readyz` de cada um. |
| `semear.mjs` | Pelo BFF, para cada empresa: perfil, um item no catálogo da empresa, 3 a 10 projetos tirados dos projetos de caracterização do core e um orçamento emitido com link público. Grava `semente.json`. |
| `cenarios.js` | Cenários do k6, limites e resumo em Markdown e JSON. |
| `fumaca-node.mjs` | Executa o próprio `cenarios.js` no Node, com uma imitação mínima do k6, para conferir rotas e checks sem o binário do k6. **Não mede carga.** |

## Como a autenticação de teste funciona

- Os serviços já aceitam o emissor por variável de ambiente (`OIDC_ISSUER`/`OIDC_AUDIENCE` no projeto-svc e no producao-svc, `ZITADEL_ISSUER` no bff). Nenhum código de produção muda.
- O projeto-svc só aceita issuer `https://<domínio>` sem porta. Por isso o emissor escuta em `https://localhost` na 443. No CI, isso exige `sysctl net.ipv4.ip_unprivileged_port_start=443`; no Windows, porta baixa não exige administrador. Os serviços confiam no certificado por `NODE_EXTRA_CA_CERTS`.
- Os tokens têm o formato do Zitadel: `aud` com o id do projeto (`AUDIENCIA`, numérico), a claim `urn:zitadel:iam:user:resourceowner:id` com a organização (só dígitos) e a claim de papéis `{ "<papel>": { "<org>": "<domínio>" } }`. O tenant (UUIDv5 da organização), o RLS e as regras de papel são os mesmos da produção.
- O BFF não faz login no ensaio. Cada sessão nasce no emissor, selada com a `SESSION_KEY` gerada ali, no mesmo envelope AES-256-GCM de `services/bff/src/sessao.ts`. O k6 manda o cookie `__Host-esq-sessao` e, nas escritas, o `Origin` igual ao `APP_URL`, como o navegador.
- A chave de assinatura nunca vai para o disco. A chave privada do TLS é apagada assim que o servidor a carrega. No CI, `tokens.json`, `sessao.chave` e os `.env` ficam em `$RUNNER_TEMP`, fora do checkout, nunca entram em artefato e são apagados no fim do job. Um token deste emissor não vale na produção: o issuer e a chave são outros.

## Como a CPU é limitada (CI)

O plano pede 2 núcleos no total, o tamanho da VPS. Os serviços ficam numa fatia `esquadrocarga.slice` com `CPUQuota=200%`. Cada um roda no próprio escopo, com a cota do pod de produção (`deploy/apps/*/values.yaml`):

| Unidade | Cota | Origem |
|---|---|---|
| `carga-projeto-svc.scope` | 50 % | `limits.cpu: 500m` |
| `carga-producao-svc.scope` | 50 % | `limits.cpu: 500m` |
| `carga-bff.scope` | 30 % | `limits.cpu: 300m` |
| Postgres (service container) | `--cpus 0.7` | o que sobra dos 2 núcleos |

- **Como sobe:** `sudo systemd-run --scope --slice=esquadrocarga.slice -p CPUQuota=50% -- runuser -u runner -- …`. O `--user` não funciona no runner: o usuário `runner` não tem sessão nem barramento do systemd. Por isso o escopo é criado com `sudo` e o processo volta ao usuário do job com `runuser`.
- **Conferência:** depois da partida, o script lê `cpu.max` do cgroup v2 de cada unidade e **falha o job se a cota não estiver aplicada**. Melhor falhar do que medir sem limite.
- **Estrangulamento:** um passo final publica no resumo do job o `cpu.stat` de cada unidade (uso, períodos e tempo estrangulados).
- **Variáveis:** `CPU_TOTAL`, `CPU_PROJETO`, `CPU_PRODUCAO` e `CPU_BFF` mudam as cotas.

## Cenários e o que cada um mede

Cada VU fica numa empresa sorteada de forma determinística: uma permutação das 150 com `SEMENTE`. Com até 150 VUs, nenhuma empresa é dividida e não há conflito de revisão entre VUs. A cada iteração, o VU faz **uma** ação sorteada e pausa de 1 a 3 s (`PAUSA_MIN_S`, `PAUSA_MAX_S`).

| Ação | Peso | Requisições (tag `rota`) | Grupo |
|---|---|---|---|
| Abrir o editor | 32 | `projetos.listar`, `assinatura.obter`, `empresa.obter`, `catalogo.itens`, `catalogo.compatibilidade`, `projetos.obter`, `projetos.orcamentos` | leitura |
| Sincronizar (op-log) | 20 | `projetos.operacoes` (1 a 5 comandos `cliente.alterar`/`projeto.renomear`) | escrita |
| Salvar o projeto | 10 | `projetos.obter` + `projetos.salvar` (PUT com `If-Match`) | leitura, escrita |
| Calcular o corte | 10 | `projetos.obter` + `exportacoes.dxf` (plano de corte calculado no producao-svc) | leitura, corte |
| Emitir orçamento | 8 | `orcamentos.emitir`, `orcamentos.link`, `publico.proposta` (anônima) | escrita, leitura |
| Proposta pública | 12 | `publico.proposta` com o link semeado, sem sessão | leitura |
| Exportar | 8 | `exportacoes.proposta` (pelo orçamento) e `exportacoes.etiquetas` ou `exportacoes.csv` | exportacao |

Limites (`thresholds`). Se um deles falha, o k6 sai com código 99 e o job falha:

| Grupo | Limite | Origem |
|---|---|---|
| `http_req_duration{grupo:leitura}` | p95 < 300 ms | RNF-004 |
| `http_req_duration{grupo:escrita}` | p95 < 800 ms | RNF-004 |
| `http_req_duration{grupo:corte}` | p95 < 2 s | RNF-001 (os projetos têm de 2 a 216 peças, todos ≤ 300; metade com corte `otimizada-v1`) |
| `http_req_duration{grupo:exportacao}` | p99 < 60 s | SLO de exportação (SPEC-005) |
| `http_req_failed` | < 0,5 % | SLO de disponibilidade |
| `checks` | > 99,5 % | corpo coerente (op-log aplicado, DXF com chapas) |

O resumo em Markdown vai para o `$GITHUB_STEP_SUMMARY`. `resumo.md` e `resumo.json` (dados completos do k6) vão para o artefato `carga-resultado`.

## Decisões e diferenças em relação ao roteiro

- **Corte no servidor:** `POST /v1/corte/planos` está no contrato, mas não foi implementado. O corte no servidor existe hoje dentro das exportações do producao-svc (ADR-0017). O grupo `corte` mede `GET /v1/exportacoes/dxf`, que calcula o plano completo e gera o DXF. Isso é um pouco mais que o cálculo puro e, portanto, conservador.
- **Exportação sem job:** `/v1/jobs/{id}` também não foi implementado. As exportações são síncronas (ADR-0017), então "solicitar e consultar job" virou uma requisição só.
- **Empresas:** não há rota para criar empresa. No produto, a organização nasce no Zitadel pelo cadastro-svc (ADR-0020), e o projeto-svc conhece só o tenant do token. A semeadura não usa SQL direto. A assinatura nasce em teste (plano Oficina, 50 projetos ativos) no primeiro acesso, como numa empresa recém-cadastrada.
- **Projetos de caracterização fora da carga:** os de borda (`borda-*`) e os que têm peça maior que a chapa, conforme a própria saída golden. O core recusa emiti-los e exportá-los (`ORC_PLANO_COM_SOBRA`), e o ensaio mede o caminho feliz.
- **Fora do ensaio:** IA (custa crédito) e cadastro. No BFF, os dois apontam para uma porta fechada.

## Rodar no CI

Actions → **carga** → *Run workflow* (entradas `vus`, de 1 a 150, e `duracao`, de `1m` a `30m` ou de `10s` a `1800s`). O workflow também roda todo domingo às 04:00 (BRT).

## Rodar localmente (sem Docker)

Postgres nativo (aqui, o 18 do Windows; a produção usa o 16), num cluster descartável:

```bash
PGB="/c/Program Files/PostgreSQL/18/bin"; D="$TEMP/pg-carga"
"$PGB/initdb.exe" -D "$D" -U postgres -A trust -E UTF8 --no-locale
"$PGB/pg_ctl.exe" -D "$D" -l "$D.log" -o "-p 55432 -c fsync=off -c listen_addresses=127.0.0.1" -w start
"$PGB/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d postgres -f testes/carga/preparar-banco.sql

npx -y pnpm@10.34.8 --filter projeto-svc --filter producao-svc --filter bff build
node testes/carga/emissor.mjs &                                  # porta 443 livre; saída em testes/carga/.saida
LIMITAR_CPU=0 PGPORT=55432 bash testes/carga/subir-servicos.sh   # sem systemd: sem limite de CPU
node testes/carga/semear.mjs
node testes/carga/fumaca-node.mjs                                # sem k6: confere rotas e checks
# com o k6 instalado: VUS=5 DURACAO=1m k6 run testes/carga/cenarios.js

"$PGB/pg_ctl.exe" -D "$D" -m fast stop && rm -rf "$D"            # no fim, encerre também os node em 8080–8082 e 443
```

No Linux com systemd e sudo, `subir-servicos.sh` sem `LIMITAR_CPU=0` aplica as mesmas cotas do CI.

## Limitações

- **A máquina do GitHub não é a VPS.** O processador, o disco e a rede são outros. Na VPS, os 2 núcleos também atendem k3s, Zitadel, observabilidade e outros projetos. Lá não há Traefik, nginx nem TLS na frente do BFF, e o Postgres é nativo, não um contêiner. O ensaio limita a CPU, não reproduz a disputa com vizinhos. Passar aqui é condição necessária, não prova de que a VPS aguenta.
- O cgroup limita o tempo de CPU, não a frequência nem o cache. Um núcleo do runner pode ser mais rápido que um da VPS.
- O k6 roda na mesma máquina, fora da fatia limitada. A latência medida não inclui a internet do usuário.
- Os tokens não são renovados (validade de 2 h). Por isso a duração máxima é de 30 min.
- O `fumaca-node.mjs` é sequencial. Ele confere a lógica dos cenários, não o desempenho.
