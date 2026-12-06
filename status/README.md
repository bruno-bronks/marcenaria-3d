# Página de status do Esquadro 3D (F6.3)

Sonda externa, histórico de disponibilidade e página estática pública. Plano: [F6-plano.md](../docs/14-roadmap/F6-plano.md) (achado A5, incremento F6.3); SLO: [observabilidade.md](../docs/12-observabilidade/observabilidade.md).

## O que é medido

A cada 5 minutos, o workflow [`status.yml`](../.github/workflows/status.yml) faz só requisições `GET` leves, sem login e sem dados de cliente:

| Componente | Verificação | Passa quando |
|---|---|---|
| Site | `https://marcenaria.bronks.ia.br/healthz` e `/` | 200 com `ok`; 200 com o `<title>` do Esquadro 3D |
| API | `https://marcenaria.bronks.ia.br/v1/publico/propostas/<token da sonda>` | 404 com o JSON de erro do serviço e `codigo` = `PROPOSTA_NAO_ENCONTRADA` |
| Login | `https://auth.bronks.ia.br/.well-known/openid-configuration` | 200, JSON com `issuer` = `https://auth.bronks.ia.br` |
| Conector do Claude | `https://marcenaria.bronks.ia.br/.well-known/oauth-protected-resource/mcp` | 200, JSON com `resource` e `authorization_servers` |

Cada requisição tem 10 s de tempo limite e não segue redirecionamentos. Um componente que falha é testado de novo 20 s depois; só a falha nas duas tentativas conta como indisponível (evita falso alarme).

### Por que esta rota para a API

O `/readyz` do bff não passa pela borda: o nginx da VPS só expõe `/`, `/auth/`, `/v1/` e `/mcp` (`infra/k3s-compartilhado/nginx-marcenaria.conf`), e um `/readyz` no domínio cai no editor web, não no bff. A rota anônima da proposta pública atravessa **nginx → bff → projeto-svc → Postgres**: o token da sonda (`sonda-de-status-000…`, 43 caracteres) tem o formato aceito pela rota, então o projeto-svc procura o hash dele no banco e responde 404 `PROPOSTA_NAO_ENCONTRADA` em `application/problem+json`. Os tokens reais são 32 bytes aleatórios, então esse nunca existe. Um 404 em HTML (página do editor), um 502 do bff ou um 500 por falta de banco são falhas. O custo é uma consulta por índice a cada 5 minutos, e os 4xx ficam fora do SLI de disponibilidade da API.

## Onde ficam os dados

Ramo órfão `status`, que só tem JSON e é criado pelo próprio workflow na primeira execução:

- `historico.json`: uma amostra por execução nas últimas 48 h (estado, tempo de resposta, tentativas, motivo da falha).
- `diario.json`: verificações e sucessos por dia e por componente nos últimos 90 dias, mais o estado atual. É o único arquivo que a página lê. O dia é cortado à meia-noite de Brasília (UTC-3).
- `publicacao.json`: hora da última publicação no Pages.

Quando o ramo chega a 288 commits (cerca de um dia), ele é compactado num único commit órfão com o estado atual, para não inchar os clones do repositório. O histórico que importa já está nos próprios JSON.

## Quando a página é publicada

O job de deploy só roda se o GitHub Pages estiver ligado **e** se houver ao menos um destes motivos:

1. execução manual;
2. primeira publicação;
3. algum componente mudou de estado (no ar, com falhas, fora do ar);
4. já se passaram 55 minutos ou mais desde a última publicação (a regra é "de hora em hora", com folga para o atraso do agendamento).

Entre uma publicação e outra, a página busca o `diario.json` ao vivo do ramo `status` em `raw.githubusercontent.com`, que o GitHub guarda em cache por até 5 minutos. Ela usa o mais recente entre esse arquivo e a cópia publicada junto com ela. Assim, o aviso **"A sonda está atrasada"** (última verificação com mais de 20 minutos) só aparece quando a sonda realmente parou, e não só porque a página foi publicada há 50 minutos.

## Avisos por issue

Quando um componente falha em 2 verificações seguidas, o workflow abre a issue **"Fora do ar: <componente>"**, se ainda não houver uma aberta com esse título. Quando o componente volta, ele fecha a issue com um comentário que informa o período em que ficou fora. Os avisos chegam como qualquer notificação de issue do GitHub (e-mail ou app). Uma issue aberta à mão com exatamente esse título também é fechada quando o componente volta.

## Limitações

- **O agendamento do GitHub não é pontual.** O `*/5` costuma atrasar alguns minutos e, em horários de pico, o GitHub pode pular execuções. Dias com menos de 288 verificações são normais.
- **Esta não é a sonda de 1 minuto do SLO** (observabilidade.md §1). Até existir outra, a disponibilidade de 99,5 % da sonda externa é medida com granularidade de 5 minutos. Uma queda menor que o intervalo entre duas execuções pode passar despercebida, e cada falha confirmada pesa cerca de 5 minutos.
- A medição sai das máquinas do GitHub (Azure, principalmente nos EUA): mede o que um visitante de fora vê, inclusive DNS e TLS. Não mede a latência a partir do Brasil.
- Num repositório público, o GitHub desliga workflows agendados depois de 60 dias sem atividade no repositório. Se a página parar, reative o workflow em Actions → status → "Enable workflow".
- O Login mede o Zitadel compartilhado (`auth.bronks.ia.br`), e não só o Esquadro 3D.

## Como ligar o GitHub Pages (uma vez, com autorização do dono do repositório)

Pela interface: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

Ou pela linha de comando, com permissão de administrador no repositório:

```sh
gh api -X POST repos/bruno-bronks/marcenaria-3d/pages -f build_type=workflow
```

Depois, rode o workflow uma vez à mão (**Actions → status → Run workflow**, ou `gh workflow run status.yml --repo bruno-bronks/marcenaria-3d`). A página fica em `https://bruno-bronks.github.io/marcenaria-3d/`. Antes disso, o workflow já pode rodar: ele grava os dados no ramo `status` e só pula a publicação.

### Domínio próprio (opcional, depois)

1. No DNS de `bronks.ia.br`, crie `status.marcenaria` (ou `status`) como `CNAME` para `bruno-bronks.github.io`.
2. Em **Settings → Pages → Custom domain**, informe o domínio e marque **Enforce HTTPS** quando o certificado sair. Com a origem "GitHub Actions" não é preciso arquivo `CNAME`.
3. Nada muda no workflow: a página busca os dados ao vivo pelo endereço completo do `raw.githubusercontent.com`.

## Desenvolvimento

```sh
node --test "status/test/*.test.mjs"   # agregação, sonda (fetch simulado), avisos e página
node status/sonda.mjs                  # uma rodada real contra os alvos (só GETs); imprime a amostra
node status/exemplo.mjs                # regrava status/test/fixtures/diario-exemplo.json (dados de EXEMPLO, data fixa)
node status/exemplo.mjs --servir       # prévia em http://127.0.0.1:4173 com dados de exemplo terminando agora
```

No Node 22, `node --test` não aceita uma pasta como argumento: use o padrão `"status/test/*.test.mjs"`. Os dados de `status/test/fixtures` são sintéticos e nunca vão para o ramo `status`.

A página (`pagina/`) é estática e não depende de CDN, fontes externas, cookies ou rastreadores. Ela tem uma CSP restrita, que só libera o próprio site e `raw.githubusercontent.com`; o texto entra por `textContent` e o tema claro ou escuro segue `prefers-color-scheme`. A barra de 90 dias tem um resumo para leitores de tela, e os dias com falhas aparecem numa lista que abre pelo teclado.
