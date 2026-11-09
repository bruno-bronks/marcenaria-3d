# Plano da Fase F2 — Paridade com o protótipo

| Campo | Valor |
|---|---|
| Status | Em execução — F2.1, F2.2 e F2.3 no ar (2026-11-09); F2.5 em entrega; depois F2.4 e acabamentos |
| Fase | F2 do [roadmap](roadmap-fases.md) |
| Entradas | [SPEC-001](../02-spec-driven/specs/SPEC-001-modulo-parametrico.md), [SPEC-002](../02-spec-driven/specs/SPEC-002-plano-de-corte.md), [SPEC-003](../02-spec-driven/specs/SPEC-003-orcamento-custos.md), [frontend.md](../08-microservicos/frontend.md), protótipo `esquadro.html` |
| Critério de saída da F2 | Cenários UC-01, UC-03, UC-04 e UC-05 verdes; 3 marceneiros usando por 2 semanas sem voltar ao protótipo |

## 1. Estratégia: incrementos que vão ao ar

Cada incremento atravessa o pipeline inteiro (testes → imagem assinada → GitOps → `marcenaria.bronks.ia.br`). O protótipo continua disponível até o fim da F2 (*Strangler Fig*).

| Incremento | Entrega | RF | Depende de |
|---|---|---|---|
| **F2.1 — Editor local-first** | `apps/web`: editor 3D completo rodando no navegador com o `@esquadro/core` (peças, corte, orçamento), op-log com desfazer/refazer, IndexedDB, importação do protótipo e de JSON. **Funciona sem servidor.** | RF-001…005, 007, 010–013, 020–024, 030–033, 080, 081 | — |
| F2.2 — Projetos no servidor | `projeto-svc` com Postgres, API do OpenAPI, revisões e sincronização do op-log | RF-006, RF-080 | decisão de banco (§4) |
| F2.3 — Identidade | BFF + provedor OIDC; login e multiusuário básico | RF-070, RF-071 | decisão de IdP (§4) |
| F2.4 — Catálogo | `catalogo-svc`: catálogo por empresa, importação CSV/JSON, conectores **no servidor** | RF-040…043 | F2.2, F2.3 |
| F2.5 — Produção | `producao-svc`: CSV, DXF, etiquetas, proposta PDF | RF-050…053 | F2.2 |

## 2. F2.1 — Editor local-first

### Decisões
- **UI:** Svelte 5 (ADR-0006a).
- **Cálculo:** `@esquadro/core` num Web Worker; a UI nunca bloqueia (RNF-002, RNF-003).
- **Estado:** store com **op-log de comandos** (padrão Command): cada alteração é uma operação serializável, que serve a desfazer/refazer, persistência e, na F2.2, sincronização.
- **Persistência:** IndexedDB (projetos + op-log). O `localStorage` do protótipo é só lido, para importação.
- **Publicação:** contêiner estático (nginx não-root) no k3s; o nginx do host roteia `/` para o web e `/v1` para os serviços.

### Tarefas (cada uma com o teste que a prova, escrito antes)

| # | Tarefa | Teste |
|---|---|---|
| 1 | Pacote `@esquadro/editor-estado`: comandos (adicionar, remover, alterar parâmetro, mover, override de peça, ambiente, configurações), aplicação pura, desfazer/refazer | unidade + propriedade: `desfazer(aplicar(p, c)) = p`; replay do op-log reproduz o estado |
| 2 | Importação do protótipo (`esquadro:v1:*`) e de JSON exportado, via `normalizarProjeto` | golden: os 21 projetos de caracterização importados geram o mesmo `consolidar` |
| 3 | Persistência IndexedDB (projeto + op-log), com recuperação após recarregar | unidade com `fake-indexeddb` |
| 4 | Worker de cálculo (Comlink) com *debounce* | unidade: resultado igual ao `consolidar` direto |
| 5 | Viewer Three.js: peças como caixas (mm → m), materiais por item do catálogo, seleção, vistas 3D/frente/planta, cotas, paredes, explodir, abrir portas | unidade do mapeamento peça → malha; E2E: clicar seleciona o módulo |
| 6 | Painéis: módulos (adicionar/listar), ambiente/cliente, inspetor (módulo e peça, fita por borda), catálogo (consulta) | componentes (Testing Library) |
| 7 | Documentos: orçamento, lista de material, plano de corte (SVG), configurações comerciais | componentes + E2E |
| 8 | Barra: novo, projetos, exportar/importar JSON, tema claro/escuro | E2E |
| 9 | Imagem estática + chart + vhost (`/`) | smoke no pipeline + E2E contra o ambiente |

### Fora da F2.1 (de propósito)
- Exportações de produção (CSV, DXF, etiquetas, proposta): vão para o servidor na F2.5 (SPEC-005 R1, fonte única). Até lá, o protótipo continua disponível para elas.
- IA e conectores: o painel mostra "disponível em breve" (o protótipo chamava APIs de fornecedor pelo navegador, com chave exposta — RSK-01).

## 2.1 Resultado da F2.1 (2026-11-09)

| Tarefa | Estado |
|---|---|
| 1–2 `@esquadro/editor-estado` (comandos, desfazer/refazer, op-log, importação) | ✅ 32 testes, 100 % linhas; propriedade do histórico em sequências aleatórias |
| 3–4 IndexedDB (snapshot + op-log) e cálculo em Web Worker | ✅ o teste de compactação expôs leitura antes da fila esvaziar → `aguardarGravacao()` |
| 5 Viewer Three.js (layout puro testado) | ✅ texturas, portas e gavetas, explodir, cotas, paredes, seleção por clique |
| 6–8 Painéis, inspetor, documentos, barra | ✅ 48 testes de unidade/componente; `svelte-check` sem avisos de a11y |
| 9 Imagem, chart, GitOps | ✅ `esquadro-web` (nginx 1.30.4 não-root, CSP sem origens externas) `Synced/Healthy` no k3s |
| E2E (Chromium, local, CI **e produção**) | ✅ 7/7: cena desenhada, worker, validação, Ctrl+Z, corte, IndexedDB, **offline**, axe sem violações graves |
| Bundle inicial | ✅ ~46 kB gzip (Three.js em chunk à parte, 142 kB) |

Pendências conhecidas da F2.1 — **resolvidas em 2026-11-09** (seção 10).

## 3. Gate de saída da F2.1
- Cobertura ≥ 80 % (estado ≥ 95 %), mutação ≥ 70 % no pacote de estado.
- E2E: UC-01 (projetar) e UC-05 parcial (plano de corte na tela) em Chromium; acessibilidade sem violações graves (axe).
- Bundle inicial ≤ 350 kB gzip, sem nenhuma CDN em tempo de execução.
- Funciona **offline** após o primeiro acesso.

## 4. Decisões (tomadas em 2026-11-09)
1. **Banco do `projeto-svc`:** Postgres 16 **nativo** da VPS, com banco e papéis próprios e RLS → [ADR-0014](../04-arquitetura/adr/ADR-0014-postgres-nativo-vps.md).
2. **Provedor de identidade:** **Zitadel**, no mesmo Postgres nativo, com o padrão BFF mantido → [ADR-0015](../04-arquitetura/adr/ADR-0015-zitadel.md).

## 5. F2.2 — Projetos no servidor

### Pré-requisito de plataforma
`infra/k3s-compartilhado/preparar-postgres.sh` (executado pelo dono da VPS): banco `esquadro`, papéis `esquadro_dono`/`esquadro_app`, uma linha no `pg_hba`, `listen_addresses = '*'` (5432 segue fechada pelo UFW), **um reinício do Postgres**, Secret `esquadro/postgres-projeto` e `pg_dump` diário.

### Tarefas (teste antes de cada uma)

| # | Tarefa | Teste |
|---|---|---|
| 1 | Migrações versionadas (`projeto`, `projeto_revisao` *append-only*, `op_log_recebido`, `outbox`) com RLS `FORCE` e políticas por `tenant_id` | Testcontainers (Postgres 16.15): RLS isola dois tenants (T-SPEC-007-02); o usuário da aplicação não tem `BYPASSRLS` |
| 2 | Repositório com `SET LOCAL app.tenant_id` por transação | sem `app.tenant_id` a consulta falha, nunca retorna tudo |
| 3 | API do OpenAPI: `listarProjetos`, `criarProjeto`, `obterProjeto`, `salvarProjeto` (`If-Match` → 409 `PROJETO_CONFLITO`), `listarRevisoes` | Schemathesis contra o contrato + testes de rota; 404 uniforme entre tenants (Z22) |
| 4 | Sincronização do op-log: `POST /v1/projetos/{id}/operacoes` (lote idempotente por `dispositivoId`+`seq`) | reenviar o mesmo lote não duplica; o replay no servidor = estado do navegador (mesmo `@esquadro/editor-estado`) |
| 5 | Front: fila de envio com retentativa; indicador "salvo no servidor / só neste navegador" | E2E com a rede desligada e religada |
| 6 | Tenant provisório até a F2.3: um tenant fixo configurado no servidor (sem login, só o dono) | a configuração de produção exige a variável; teste de que a API recusa sem ela |
| 7 | Chart: `saidaPara` `10.42.0.1/32:5432`, Secret do banco, *Job* de migração (`PreSync` do Argo CD) | kubeconform + smoke após o deploy |

### Andamento (2026-11-09)
| Tarefa | Estado |
|---|---|
| Pré-requisito: Postgres nativo preparado | ✅ 5432 fechada para fora; papéis sem `BYPASSRLS`; demais sites intactos após o reinício |
| 1–2 Migrações + RLS + `comTenant` | ✅ testes com Postgres 16.15 real: RLS forçada em todas as tabelas, consulta sem tenant **falha**, tenant não vaza no pool, revisões append-only |
| 3 API do contrato 1.1.0 | ✅ CRUD, `If-Match` (409/428), revisões, 404 uniforme entre tenants (Z22) |
| 4 Sincronização do op-log | ✅ idempotente por dispositivo+seq, rejeições com motivo, dois dispositivos convergem |
| 6 Tenant provisório | ✅ API exige `TENANT_PADRAO` (UUID) |
| 7 Chart (Secret, saída 5432, migração na partida com trava) | ✅ |
| Achado | O smoke test mostrou o processo **morrendo** num restart do Postgres (evento `error` do pool sem tratamento) → corrigido e coberto por teste |
| 5 Sincronização no front | ✅ fila de saída própria no IndexedDB (numeração permanente por projeto), envio por operações idempotentes, recepção de mudanças de fora, indicador "Salvo na nuvem", projetos da nuvem no diálogo Projetos — 17 testes contra servidor falso com a semântica do projeto-svc |
| Achado | O op-log local **recomeça do seq 1** a cada abertura; usá-lo no envio faria o servidor descartar alterações como "repetidas" (idempotência por dispositivo+seq) → fila de saída com contador próprio, avançado só na mesma transação que grava |
| Achado | Atualizar o estado de sincronização regravando o registro inteiro voltaria o contador se o editor gravasse no meio → `atualizarSync` mexe só nos campos pedidos |
| Achado | O primeiro teste de idempotência passava **mesmo sem idempotência** (o reenvio era recusado e o editor convergia por outro caminho, com aviso falso) → teste exige reenvio ignorado em silêncio; verificado com defeito injetado |
| Isolamento entre contas no mesmo navegador | ✅ cada projeto guarda o dono; projeto de outra conta nunca é enviado para a conta atual |

**Decisão de segurança:** em produção a API de projetos fica **desligada** (sem `TENANT_PADRAO`) até o login da F2.3. Sem autenticação, qualquer pessoa leria e alteraria projetos com dados pessoais de clientes (LGPD). O serviço sobe com o banco migrado e a saúde verificada; a sincronização do editor entra junto com o login.

### Gate de saída da F2.2
Projeto criado num navegador abre em outro; conflito de revisão tratado; RLS comprovada no CI; nenhuma credencial fora do Secret; demais projetos da VPS intactos depois do reinício do Postgres.

## 6. F2.3 — Identidade

### Andamento (2026-11-09)
| Tarefa | Estado |
|---|---|
| Zitadel v4.20.0 no k3s, login embutido, Postgres nativo | ✅ [ADR-0015](../04-arquitetura/adr/ADR-0015-zitadel.md) |
| Projeto Esquadro, papéis `dono`/`projetista`/`producao`/`leitura`, aplicação OIDC do BFF | ✅ `configurar-zitadel-oidc.py` (idempotente, service user com ORG_OWNER) |
| BFF: code + PKCE, sessão em cookie cifrado, renovação, logout com revogação, proxy `/v1` | ✅ [ADR-0016](../04-arquitetura/adr/ADR-0016-sessao-bff-cookie-cifrado.md), 30 testes contra IdP falso |
| projeto-svc valida JWT (RS256, `iss`, `aud`, `exp`), tenant = UUIDv5 da organização, papéis por organização | ✅ 15 testes com Postgres real: 401/403, isolamento entre empresas, autoria = usuário |
| Editor: Entrar / conta / Sair; service worker fora de `/auth/` | ✅ 9 testes de componente; E2E 7/7 |
| Contrato 1.2.0: cookie `__Host-esq-sessao`, 403 nas operações de projeto | ✅ Redocly sem erros |
| Achado | O template de NetworkPolicy gerava `from: []` com `ingressoDe` vazio, o que **libera qualquer origem** no Kubernetes → corrigido |
| Deploy: imagem do BFF, Secrets, vhost `/auth` e `/v1` → BFF | ✅ projeto-svc sem NodePort (só o BFF o alcança) |
| **Decisão de produto (2026-11-09): meio-termo.** Editor aberto como demonstração local (RNF-053); faixa "Demonstração" com Entrar; **exportar pede login**; offline segue completo | ✅ 61 testes de unidade/componente, E2E 7/7 |

| **Login de ponta a ponta em produção** (2026-11-09): Entrar → Zitadel (senha + MFA) → callback → sessão → nome e papéis no editor | ✅ sem erros no BFF; nenhum token recusado no projeto-svc |
| Achado | O teto de memória do k3s (800M/1G, ADR-0013) estrangulou o plano de controle depois de Zitadel + BFF (`k3s-server` ~800 MB): API sem resposta, carga 47 na VPS → 1200M/1536M; demais sistemas sem reinício nem perda de saúde |

Observação: o bloqueio de exportação é uma **regra de produto**, não um controle de segurança. Os dados de demonstração já estão no navegador do próprio visitante. O que é protegido de fato (projetos no servidor, dados de clientes) exige token na API.

## 7. F2.5 — Produção

Decisões: [ADR-0017](../04-arquitetura/adr/ADR-0017-producao-svc-exportacoes-sincronas.md) e [SPEC-005 v1.1](../02-spec-driven/specs/SPEC-005-exportacoes-producao.md).

| Tarefa | Estado |
|---|---|
| `@esquadro/identidade`: validação do JWT e papéis num pacote só (projeto-svc + producao-svc) | ✅ 15 testes, 100 % linhas / 97 % ramos |
| `producao-svc`: CSV, DXF R12, etiquetas (A4 3 × 8 e térmica 100 × 50) com QR, proposta e WhatsApp, sempre da revisão salva no servidor | ✅ 17 testes: T-SPEC-005-01…06, papéis, 409/422/404/401, injeção de CSV, XSS (escape + CSP sandbox) |
| DXF abre no `ezdxf` sem erro (T-SPEC-005-02) | ✅ amostra com os 8 tipos de módulo: 97 peças, 541 entidades, 0 erros; passo no CI |
| BFF: `/v1/exportacoes` → producao-svc, cabeçalhos do arquivo de volta | ✅ 31 testes |
| Editor: aba "Arquivos e etiquetas" — sincroniza antes, gera da revisão da nuvem, refaz em 409, explica sobra | ✅ 103 testes de unidade/componente, E2E 7/7 |
| Contrato 1.3.0: `GET /v1/exportacoes/{tipo}` | ✅ Redocly sem erros |
| Fora deste incremento (F2.5b) | DXF por peça (RF-056), CorteCloud/LeoPlan, croqui e book técnico, imagem do 3D na proposta |

## 8. F2.4 — Catálogo da empresa

Decisões em [SPEC-004 v1.1 §7](../02-spec-driven/specs/SPEC-004-catalogo-e-conectores.md): módulo no projeto-svc, catálogo efetivo por sobreposição, centavos na API. Conectores de fornecedor ficam para quando houver uma API real.

| Tarefa | Estado |
|---|---|
| Core: normalização, leitura de planilha, importação com relatório, catálogo efetivo, conversão de centavos | ✅ 44 testes (propriedade incluída), core 99,7 % linhas / 96 % ramos |
| projeto-svc: esquema `catalogo` com RLS, histórico append-only, `GET/DELETE /v1/catalogo/itens`, `POST /v1/catalogo/importacoes` (prévia/confirmação) | ✅ 10 testes com Postgres real |
| producao-svc: arquivos com o catálogo da empresa (fim da limitação do ADR-0017) | ✅ teste: item da empresa muda o material no CSV e o total da proposta |
| Editor: catálogo efetivo único (cálculo, 3D, inspetor, painéis), carregamento com ETag e cópia offline, importação com prévia, envio dos itens antigos do navegador | ✅ 9 testes novos; 113 no total |
| Contrato 1.4.0 | ✅ Redocly sem erros |
| Achado | **Defeito da F2.1:** o orçamento do editor sempre calculava com o catálogo base; item próprio aparecia no 3D, mas o preço era ignorado → corrigido; Palco e Inspetor também montavam o catálogo em ordens diferentes |
| Achado | O teste de propriedade achou preço `0,001` gravado como R$ 0,00; o teste de linhas achou o número da linha deslocado por linha vazia; o teste com banco real achou "mudança" falsa a cada reimportação (o `jsonb` reordena as chaves) → todos corrigidos |

## 9. Cadeia de suprimentos — validação de contratos (2026-11-09)

| Achado | Ação |
|---|---|
| O CI validava os contratos com `npx` **sem lockfile**: dependências indiretas eram instaladas na hora, fora da política de 7 dias. Uma execução falhou porque um pacote (`@aws-sdk/core@3.980.2`) tinha sido publicado minutos antes | Ferramentas fixadas no pacote `tools/contratos`, no lockfile do workspace |
| Ao fixar, a política de confiança do pnpm **barrou** `rollup@2.80.0` (sem proveniência, depois de versões com proveniência), puxado pelo `@asyncapi/cli` — o `npx` instalava sem checar | Troca do CLI pela biblioteca `@asyncapi/parser` (não depende do Rollup): nenhuma exceção aberta na política |

## 10. Acabamentos da F2.1 (2026-11-09) — executados pelo roteador de modelos

| Tarefa | Modelo (roteador) | Estado |
|---|---|---|
| QR das etiquetas agrupando módulos vizinhos | Sonnet (médio) | ✅ ~48 % menor; QR decodificado no teste |
| Fontes Barlow e Barlow Condensed servidas pelo site (Fontsource, `font-src 'self'`) | Sonnet (médio) | ✅ 6 woff2 (~131 kB); JS inicial inalterado; E2E confere a carga |
| Arrastar módulos no piso com o mouse | Opus (complexo) | ✅ limites do ambiente com rotação, grade de 10 mm, um passo de desfazer, Esc cancela; E2E com mouse real (falha com o arrastar desligado) |
| Mutation testing do estado do editor | Opus (complexo, piso de CI) | ✅ **89,4 %** (gate 70 %), em todo push e no nightly |

Achados da mutação:
- **Configuração:** o teste de importação lia os projetos de referência por caminho relativo (`../../core/...`), que não existe na cópia isolada do Stryker. Os 115 mutantes de `importacao.ts` apareciam "sem cobertura", e a pontuação caía para 62 %. Agora o core expõe esses projetos como subpath do pacote.
- **Lacunas de teste reais:** a robustez da importação de um `localStorage` corrompido ou fora do formato não tinha testes. Foram 23 testes novos, e `importacao.ts` subiu de 65,5 % para 92,2 %.
- **Gate inoperante:** o job de mutação só rodava em pull request, e o projeto faz push direto na `main`, então ele nunca rodava. Agora o estado do editor é verificado em todo push.
