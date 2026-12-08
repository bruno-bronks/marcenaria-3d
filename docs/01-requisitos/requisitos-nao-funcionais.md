# Requisitos não funcionais (atributos de qualidade)

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 01 — Requisitos |
| Entradas | [visao-produto.md](visao-produto.md) |
| Saídas | [visao-arquitetural.md](../04-arquitetura/visao-arquitetural.md), [quality-gates.md](../09-qualidade/quality-gates.md), [observabilidade.md](../12-observabilidade/observabilidade.md) |
| Critério de saída | Todo RNF tem métrica, alvo e método de verificação automatizável |

Formato baseado em cenários de atributo de qualidade (fonte → estímulo → ambiente → resposta → medida).

## Desempenho

| ID | Requisito | Alvo | Verificação |
|---|---|---|---|
| RNF-001 | Cálculo do plano de corte no servidor | p95 < 2 s para 300 peças / 6 materiais | Benchmark k6 + span `corte.calcular` |
| RNF-002 | Cálculo completo (`computeAll`) no navegador | p95 < 300 ms para 150 peças em notebook i5/8 GB | Benchmark Vitest bench + RUM |
| RNF-003 | Cena 3D | ≥ 50 fps com 40 módulos; primeira renderização < 2,5 s (LCP) | Playwright + Lighthouse CI |
| RNF-004 | Latência de API | p95 < 300 ms leitura, < 800 ms escrita (sem IA) | SLO no Grafana |

## Confiabilidade

| ID | Requisito | Alvo | Verificação |
|---|---|---|---|
| RNF-010 | Disponibilidade mensal da API | ≥ 99,5 % (≈ 3 h 39 min de indisponibilidade/mês) | SLO de disponibilidade + sonda externa |
| RNF-011 | Perda máxima de dados (RPO) | ≤ 15 min | WAL contínuo para storage externo; teste de restauração mensal |
| RNF-012 | Tempo de recuperação (RTO) | ≤ 4 h com reconstrução completa de VPS nova | Exercício de DR trimestral cronometrado |
| RNF-013 | Determinismo do core | Mesma entrada → saída byte a byte idêntica em navegador e servidor | Teste de propriedade + teste dourado cruzado |
| RNF-014 | Degradação graciosa | Falha de IA ou fornecedor não impede projetar, orçar e exportar | Teste de caos (desligar `ia-svc`) |

## Segurança e privacidade

| ID | Requisito | Alvo | Verificação |
|---|---|---|---|
| RNF-020 | Conformidade OWASP ASVS 4.0 | Nível 2 | Checklist + DAST |
| RNF-021 | Segredos | Nenhum segredo no navegador, no Git ou em imagem | Gitleaks, Trivy secret scan |
| RNF-022 | Isolamento multiempresa | Nenhuma consulta retorna dado de outro tenant | Row-Level Security no Postgres + teste automatizado de vazamento |
| RNF-023 | LGPD | Base legal registrada, exportação e exclusão de dados do titular em ≤ 15 dias, logs sem dado pessoal | Teste de pipeline de logs + procedimento documentado |
| RNF-024 | Transporte e repouso | TLS 1.2+ (preferir 1.3), HSTS; backups cifrados | Teste SSL Labs ≥ A; política de backup |
| RNF-025 | IA segura | Defesa contra prompt injection (OWASP LLM Top 10), sem dado de outro tenant no contexto, chave do modelo só no servidor | Suíte de evals adversariais |

## Supply chain

| ID | Requisito | Alvo | Verificação |
|---|---|---|---|
| RNF-030 | SBOM | CycloneDX por imagem e por release | Syft no pipeline |
| RNF-031 | Integridade de artefatos | Imagens assinadas (Cosign keyless) e verificadas na admissão do cluster | Política Kyverno |
| RNF-032 | Proveniência | SLSA Build nível 3 (atestação de build) | `slsa-github-generator` |
| RNF-033 | Dependências | 0 vulnerabilidade crítica/alta conhecida em produção há mais de 7 dias | Trivy/Grype + Renovate |

## Manutenibilidade e qualidade

| ID | Requisito | Alvo | Verificação |
|---|---|---|---|
| RNF-040 | Cobertura de testes | ≥ 80 % por serviço, ≥ 95 % em `@esquadro/core` | Vitest/pytest + Sonar |
| RNF-041 | Mutation score | ≥ 70 % no core | Stryker |
| RNF-042 | Complexidade | Complexidade cognitiva ≤ 15 por função | SonarQube |
| RNF-043 | Acoplamento | Domínio sem importação de framework; ciclo de dependências = 0 | dependency-cruiser / import-linter |

## Usabilidade e acessibilidade

| ID | Requisito | Alvo | Verificação |
|---|---|---|---|
| RNF-050 | Acessibilidade | WCAG 2.2 AA nos fluxos fora do canvas 3D; canvas com alternativa em lista navegável | axe-core no Playwright |
| RNF-051 | Idioma | pt-BR completo, com strings externalizadas (pronto para i18n) | Lint de strings |
| RNF-052 | Responsivo | Todo o sistema, inclusive o editor, utilizável em ≥ 360 px, sem rolagem lateral em ≥ 320 px (SPEC-009) | Playwright por faixa de largura |
| RNF-053 | Offline | Editor carrega e funciona sem rede após o primeiro acesso | Teste Playwright com rede desligada |

## Observabilidade

| ID | Requisito | Alvo | Verificação |
|---|---|---|---|
| RNF-060 | Rastreamento | 100 % das requisições com trace W3C propagado, incluindo mensagens NATS | Teste de propagação |
| RNF-061 | Logs | Estruturados em JSON, com `trace_id`, `tenant_id` (hash), sem dado pessoal | Teste de pipeline de logs |
| RNF-062 | Alertas | Todo alerta tem runbook e é baseado em SLO (burn rate) | Revisão de regras |

## Custo e capacidade

| ID | Requisito | Alvo | Verificação |
|---|---|---|---|
| RNF-070 | Infraestrutura | Produção numa VPS Hostinger KVM 8 (8 vCPU, 32 GB, 400 GB NVMe) suportando 150 empresas / 40 usuários simultâneos | Teste de carga k6 |
| RNF-071 | Orçamento de recurso | Soma de `requests` de todos os pods ≤ 70 % da VPS | Política no CI (kube-score + script) |
| RNF-072 | Custo de IA | ≤ R$ 0,40 por geração de projeto (p95) e limite mensal por plano | Métrica `ia.custo.centavos` |
| RNF-073 | Latência de IA | p95 < 20 s para geração; streaming de progresso em < 2 s | SLO dedicado |

## Compatibilidade

| ID | Requisito | Alvo | Verificação |
|---|---|---|---|
| RNF-080 | Navegadores | Últimas 2 versões de Chrome, Edge, Firefox, Safari | Playwright em matriz |
| RNF-081 | Arquivos de produção | DXF abre em AutoCAD, LibreCAD e no software da CNC de referência; CSV abre no Excel pt-BR | Testes dourados + validação manual por release |
| RNF-082 | Compatibilidade de contrato | Nenhuma quebra em versão menor de API/evento | `oasdiff` + AsyncAPI diff no CI |
