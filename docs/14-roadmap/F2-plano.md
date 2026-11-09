# Plano da Fase F2 — Paridade com o protótipo

| Campo | Valor |
|---|---|
| Status | Em execução — **F2.1 concluída e publicada** em https://marcenaria.bronks.ia.br (2026-11-09); próximo: F2.2 |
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

Pendências conhecidas: fontes Barlow servidas localmente (hoje caem no fallback do sistema); arrastar módulos no piso com o mouse (hoje pelo inspetor); mutation testing do pacote de estado.

## 3. Gate de saída da F2.1
- Cobertura ≥ 80 % (estado ≥ 95 %), mutação ≥ 70 % no pacote de estado.
- E2E: UC-01 (projetar) e UC-05 parcial (plano de corte na tela) em Chromium; acessibilidade sem violações graves (axe).
- Bundle inicial ≤ 350 kB gzip, sem nenhuma CDN em tempo de execução.
- Funciona **offline** após o primeiro acesso.

## 4. Decisões pendentes (antes da F2.2/F2.3)
1. **Banco do `projeto-svc`:** o Postgres 16 nativo do host (banco e usuário próprios, custo de memória zero) ou um Postgres no k3s (~150 MB, isolado). Recomendação: **nativo do host** enquanto durar o ADR-0013.
2. **Provedor de identidade:** o Keycloak (~700 MB) não cabe com folga na VPS compartilhada. Recomendação: **Zitadel** (~150 MB), já registrado como alternativa no ADR-0009.
