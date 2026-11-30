# Roadmap por fases

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | Transversal (planejamento) |
| Entradas | Todo o conjunto `docs/`, [ROTEIRO.md](../../ROTEIRO.md) |
| Saídas | Releases incrementais |
| Critério de saída | Cada fase entregue só após passar por **todos** os gates aplicáveis |

Cada fase percorre o fluxo inteiro (Requisitos → … → Observabilidade) para o seu escopo. A estratégia de migração é **Strangler Fig**: o protótipo `esquadro.html` continua utilizável até a paridade da Fase 2.

```mermaid
gantt
  title Esquadro 3D — fases (estimativa para 1–2 pessoas)
  dateFormat  YYYY-MM-DD
  axisFormat  %b/%y
  section Fundação
  F0 Caracterização + core          :f0, 2026-11-16, 4w
  F1 Plataforma + pipeline          :f1, after f0, 4w
  section Produto
  F2 Paridade com o protótipo       :f2, after f1, 8w
  F3 Comercial + multiempresa       :f3, after f2, 6w
  F4 Produção avançada              :f4, after f3, 6w
  F5 IA (agentes, RAG, MCP)         :f5, after f3, 8w
  section Escala
  F6 Endurecimento + lançamento     :f6, after f4, 4w
  F7 Ver no meu espaço (RA)         :f7, after f5, 3w
```

## F0 — Caracterização e extração do core (4 semanas) — ✅ concluída, ver [relatório](F0-relatorio.md)
**Objetivo:** congelar o comportamento do protótipo e extrair `@esquadro/core` com determinismo comprovado.
- Monorepo (pnpm, Turborepo, uv), convenções, CI mínimo (lint, testes).
- Testes de caracterização (golden files) de `buildParts`, `hardwareFor`, `packSheets`, `computeAll` com 21 projetos.
- Extração para TS puro: módulo, peças (Composite), ferragens, corte (Strategy), orçamento (centavos).
- Propriedades Z1–Z19 com fast-check; mutation ≥ 70 %.
- **Pronto quando:** golden 100 % idênticos; propriedades verdes; core sem dependência de DOM.
- RF: 010–013, 020–024, 030–032 · ADR: 0005.

## F1 — Plataforma e pipeline (4 semanas)
**Objetivo:** "caminho até produção" funcionando antes de qualquer feature nova.
- VPS staging e produção (cloud-init, hardening, k3s, Tailscale), Argo CD, Kyverno, cert-manager, Sealed Secrets.
- CloudNativePG com backup externo + **primeiro ensaio de restauração**.
- NATS, Valkey, MinIO, stack de observabilidade, OTel Collector.
- Pipeline completo (G1–G4) com um serviço "esqueleto" (`projeto-svc` hello) atravessando todos os gates, incluindo DAST e canary.
- **Pronto quando:** deploy de produção 100 % por Git; trace ponta a ponta; DR ensaiado.

**Andamento (2026-11-09) — caminho completo funcionando: commit → CI → imagem assinada → GitOps (Argo CD) → k3s → HTTPS público.**

| Item | Estado |
|---|---|
| Repositório `github.com/bruno-bronks/marcenaria-3d` (privado) | ✅ |
| Serviço esqueleto `projeto-svc` (Fastify 5.12.7, health/readiness, RFC 9457, cabeçalhos de segurança, encerramento gracioso, logs JSON com redação), em TDD | ✅ 9 testes |
| Imagem distroless não-root | ✅ construída; smoke test com `--read-only --cap-drop ALL`; SIGTERM encerra em 0,5 s |
| CI `ci.yml`: tipos, testes, cobertura, golden, contratos, Gitleaks, Semgrep, Trivy | ✅ **verde no GitHub** |
| Release `release.yml`: imagem → GHCR, SBOM CycloneDX, Grype (0 crítica), assinatura e atestação Cosign | ✅ **verde no GitHub** (atestação SLSA do GitHub só quando o repo for público) |
| Cadeia de suprimentos: actions por SHA, pnpm 10 com `minimumReleaseAge`/`trustPolicy`, lockfile regenerado, Renovate | ✅ 30 achados do Semgrep e 6 CVEs do Trivy corrigidos ([sast-sbom §3](../09-qualidade/sast-sbom.md)) |
| GitOps: chart comum, Argo CD (App of Apps), políticas Kyverno | ✅ `helm lint` + kubeconform estrito (k8s 1.31); manifest aponta para o digest assinado real |
| k3s mínimo na VPS compartilhada ([ADR-0013](../04-arquitetura/adr/ADR-0013-k3s-minimo-vps-compartilhada.md)) | ✅ **no ar**: k3s v1.36.5, Argo CD core v3.5.6, `projeto-svc` `Synced/Healthy` pelo digest assinado; outros projetos intactos |
| Domínio público com TLS | ✅ **https://marcenaria.bronks.ia.br** — Let's Encrypt (renovação automática pelo certbot), HTTP→HTTPS 301, HSTS; nginx do host → NodePort em localhost; outros sites intactos |
| Bucket de backup, OTel/observabilidade, ensaio de DR | ⏳ entram com o primeiro serviço com dados (F2) ou na VPS dedicada |

**Contexto — VPS (resolvido pelo ADR-0013):** `2.25.140.67` hospeda mais de 25 contêineres de outros projetos, com nginx nas portas 80/443, 2 vCPU, 2,7 GB de RAM livres e disco 83 % ocupado. O plano do ADR-0002 (k3s + Traefik + UFW *default deny* + troca da porta SSH + cerca de 12 GB de stack) derrubaria esses serviços. Nada foi alterado no servidor (só leitura). A decisão está com o produto.
- RNF: 010–012, 030–033, 060–062, 070–071 · ADR: 0002, 0003, 0004, 0007, 0008.

## F2 — Paridade com o protótipo (8 semanas)
**Objetivo:** substituir o protótipo para o uso diário.
- `apps/web` (Vite, Three.js ESM, viewer, painéis), offline com op-log, importação do `localStorage`.
- `projeto-svc`, `engenharia-svc`, `catalogo-svc` (importação CSV/JSON, conectores **no servidor**), `bff`, Keycloak (login).
- Orçamento simulado, proposta HTML → PDF básico, CSV, DXF, etiquetas (`producao-svc`).
- **Pronto quando:** cenários UC-01, UC-03, UC-04, UC-05 verdes; 3 marceneiros usando por 2 semanas sem voltar ao protótipo.
- RF: 001–006, 040–043, 050–052, 080–081 · RSK-01, RSK-03, RSK-04, RSK-05 eliminados.

## F3 — Comercial e multiempresa (6 semanas)
- Orçamentos versionados e imutáveis, link público, aprovação do cliente, saga até ordem de produção.
- Papéis, RLS completa, planos e cobrança (Pix/cartão), WhatsApp.
- **Pronto quando:** teste de isolamento de tenant cobrindo 100 % dos endpoints; UC-06 verde; primeiro tenant pagante.
- RF: 033–034, 044–045, 053–054, 070–072, 074.

## F4 — Produção avançada (6 semanas)
- Corte otimizado no servidor (work queue), retalhos, Sistema 32, minifix detalhado.
- Croqui 2D com cotas, book técnico PDF, DXF por peça com camadas por ferramenta, exportação CorteCloud (LeoPlan retirado em 2026-11-29).
- **Pronto quando:** corte otimizado nunca pior que o rápido e no mínimo teórico de chapas em ≥ 85 % dos grupos do corpus (critério revisto em 2026-11-14, ver [F4-plano](F4-plano.md) §4.4); arquivos aceitos pelos softwares de destino.
- RF: 012 (completo), 025–026, 055–056.

## F5 — IA: agentes, RAG, GraphRAG e MCP (8 semanas, paralela à F4)
- `ia-svc`: grafo `gerar_layout` com validação pelo core, `revisar_projeto` com revisores especializados.
- RAG híbrido (pgvector + full-text), GraphRAG curado, ingestão de fichas técnicas.
- Servidor MCP com OAuth 2.1 e ferramentas de leitura/simulação.
- Suíte de evals como quality gate; limites de custo por plano.
- **Pronto quando:** gates de evals atingidos; custo p95 ≤ RNF-072; RSK-02 eliminado.
- RF: 042 (passo 3), 060–064 · ADR: 0010, 0011.

## F6 — Endurecimento e lançamento (4 semanas)
- Pentest externo, correções; revisão LGPD (DPA, registro de tratamento); contrato com assinatura eletrônica (RF-073).
- Testes de carga no alvo (40 usuários simultâneos, 150 tenants simulados).
- Documentação de usuário, onboarding, página de status.
- **Pronto quando:** 0 achado alto do pentest; SLOs atendidos por 30 dias em staging com carga sintética.

## F7 — Ver no meu espaço: realidade aumentada no celular (3 semanas) — incluída em 2026-11-30
- Exportar o projeto (ou um módulo) para os formatos dos visualizadores nativos: glTF/GLB (Android) e USDZ (iPhone), gerados do mesmo resultado do core, com materiais do catálogo.
- Botão "Ver no meu espaço" no editor e no link público da proposta; sem óculos e sem aplicativo. Aparelho sem suporte vê o 3D interativo comum.
- Testes: arquivo gerado abre nos visualizadores de referência; medidas do modelo = medidas do projeto (tolerância de 1 mm); determinismo (mesma revisão → mesmo arquivo).
- **Pronto quando:** o Bronks abre uma proposta real no próprio celular, posiciona o móvel no cômodo e confere o tamanho com a trena.
- RF: 090–091.

## Depois do lançamento
Ciclo contínuo de [melhoria](../13-melhoria-continua/melhoria-continua.md). Gatilhos já mapeados: exportação LeoPlan se um cliente pedir (exige formato aceito pelo LeoPlan), multi-nó (ADR-0002), Qdrant (ADR-0010), corte guilhotinável para seccionadora (SPEC-002 §10), app de chão de fábrica (leitura de QR → `producao.peca.cortada`).
