# F5 — IA: agentes, RAG, GraphRAG e MCP (plano)

| Campo | Valor |
|---|---|
| Status | Em andamento (plano aprovado em 2026-11-29) |
| Requisitos | RF-060…RF-064, RF-042 (passo 3), RNF-014, RNF-025, RNF-072, RNF-073; RSK-02 |
| Especificação | [SPEC-006](../02-spec-driven/specs/SPEC-006-assistente-ia.md), [ia-agentes.md](../08-microservicos/ia-agentes.md), [ADR-0010](../04-arquitetura/adr/ADR-0010-rag-graphrag-pgvector.md), [ADR-0011](../04-arquitetura/adr/ADR-0011-ia-langgraph-mcp.md) |
| Critério de saída | Gates de evals atingidos (propostas válidas ≥ 95 %, recall de problemas plantados ≥ 80 %, 0 vazamento nos adversariais); custo p95 por geração medido e dentro do teto decidido (§2, A5); RSK-02 eliminado (nenhuma chamada de IA sai do navegador) |

## 1. Decisões do Bronks (2026-11-29)

| Tema | Decisão | Consequência |
|---|---|---|
| Modelo | **Claude Opus 5.5 com esforço baixo** (`claude-opus-5-5`, `output_config.effort: "low"`) para gerar e revisar | É o modelo mais capaz, rodando com menos raciocínio. O custo estimado é de R$ 0,45 a R$ 0,60 por geração, antes do cache de prompt. O valor real é medido nos evals (A5). |
| Linguagem | **Python, como planejado** (ADR-0001/0011): FastAPI + LangGraph | Um runtime novo no cluster. O core é TypeScript, então a validação passa por uma rota interna (A1). |
| Escopo | **Plano completo**: gerar, revisar, perguntar com fontes, MCP, GraphRAG e sugestão de item | Seis incrementos (§3), cada um no ar antes do próximo. |
| Limite de uso | **Por plano de assinatura**, em créditos mensais por empresa | Excedido = `429 IA_LIMITE_PLANO` até virar o mês (§4). |

## 2. Achados ao preparar o plano

| # | Achado | Tratamento |
|---|---|---|
| A1 | A SPEC-006 R3 manda validar no `engenharia-svc`, que não existe: o core roda no navegador, no `producao-svc` e no `projeto-svc`. | Rota **interna** `POST /interno/engenharia/validar` no `producao-svc`, que já carrega o core: recebe módulos, devolve violações (`validarModulo`, `validarEstrutura`) e um resumo de corte e preço simulado. Fica fora do BFF e só é acessível pelo `ia-svc`, com NetworkPolicy. |
| A2 | A SPEC-006 R13 cita Keycloak; o provedor de identidade em produção é o **Zitadel**. | O MCP usa OAuth 2.1 com o Zitadel (escopos como *scopes* do projeto). A SPEC-006 v1.1 corrige isso. |
| A3 | A Anthropic não oferece modelo de *embeddings*. O RAG híbrido (R7) precisa de vetores, e um modelo local na VPS de 2 núcleos não é viável. | **F5.3 começa com busca full-text do Postgres** (`tsvector`, dicionário `portuguese`) + reranking pelo próprio Claude. Vetores (pgvector + um provedor de embeddings) entram só se os evals de perguntas mostrarem ganho. Decisão do provedor fica para a F5.3. **F5.3 (2026-12-01, ADR-0024):** só *full-text*, sem provedor de *embeddings*; vetores entram se os evals de perguntas pedirem. |
| A4 | O Opus 5.5 tem regras próprias na API: o raciocínio não pode ser desligado (só o esforço controla), `tool_choice` forçado devolve 400 e não aceita *prefill*. | Saída estruturada com `output_config.format` (schema Pydantic = contrato `PropostaLayout`), `effort: "low"`. **Fallback em recusa ligado** (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`): se o classificador de segurança recusar, a API refaz no modelo de reserva na mesma chamada. Toda resposta verifica `stop_reason` antes de ler o conteúdo. |
| A5 | O RNF-072 (≤ R$ 0,40 por geração, p95) foi escrito antes da escolha do modelo; com Opus 5.5 em esforço baixo a estimativa fica entre R$ 0,45 e R$ 0,60. | O custo é **medido** nos evals da F5.1, com cache de prompt (sistema + catálogo resumido). Se o p95 passar de R$ 0,40, o Bronks escolhe entre: aceitar o novo teto (revisar o RNF-072), reduzir o contexto ou testar o Sonnet 5.5 nos mesmos evals. Nada é trocado sem a decisão dele. |
| A6 | O Postgres roda **no host da VPS** (ADR-0014), não no cluster; um banco novo exige o dono da VPS. | **Créditos ficam no `projeto-svc`**, junto da assinatura (o plano já é calculado lá), com débito idempotente por execução (Z38). O `ia-svc` não tem banco até a F5.3; lá, a base de conhecimento ganha esquema `ia` próprio com RLS. **F5.3 (ADR-0024):** a base ficou no esquema `conhecimento` do `projeto-svc`, pelo mesmo motivo dos créditos; nada para o dono da VPS. Se a F5.3 adotar vetores, o dono da VPS instala o pacote `postgresql-<versão>-pgvector`, com o comando entregue pronto. |
| A7 | Os evals chamam a API de verdade e custam dinheiro (cerca de 60 casos × R$ 0,50 ≈ R$ 30 por rodada); o repositório agora é público, e *pull requests* de *forks* não recebem segredos. | Evals rodam no CI **só quando muda prompt, modelo, schema ou grafo** (filtro de caminhos) e no `main`, nunca em PR de fork. Testes do dia a dia usam respostas gravadas (sem custo). |
| A8 | A chave da API da Anthropic é um segredo novo. | O Bronks cria a chave no Console da Anthropic e a grava ele mesmo no Secret `ia-anthropic` do cluster e no segredo do GitHub Actions (para os evals). A chave nunca passa pelo chat nem pelo repositório. |
| A9 | A VPS tem 2 núcleos e já sofreu com CPU (incidente de 2026-11-16). | O `ia-svc` é quase todo espera de rede: 1 réplica, *requests* 50m/192Mi, *limits* 500m/384Mi, Uvicorn com 1 *worker* assíncrono. Nenhum modelo roda localmente. |

## 3. Incrementos (cada um vai ao ar antes do próximo)

| Incremento | Entrega | RF | Depende do Bronks? |
|---|---|---|---|
| **F5.0 — Fundação** | SPEC-006 v1.1 (A1–A4), ADR-0023 (modelo, saída estruturada, fallback, custos), contrato `/v1/ia/*`; `services/ia-svc` (FastAPI, Python 3.12, `uv`, ruff, mypy, pytest, Bandit), imagem assinada no `release.yml`; rota interna de validação no `producao-svc`; esquema `ia` com créditos por plano; BFF repassa `/v1/ia/*`; degradação (R12) | 064 | Criar a chave da Anthropic e gravá-la no Secret (A8) |
| F5.1 — Gerar layout | Grafo `gerar_layout` (sanitizar → interpretar → gerar → validar schema → validar no core → corrigir ≤ 2×); progresso por SSE; no editor, painel "Gerar com IA" que mostra o *diff* e só aplica no clique (R4); evals de geração (≥ 60 casos, incluindo adversariais) | 060 | Aprovar o resultado dos evals e o custo medido (A5) |
| F5.2 — Revisar projeto | Revisão determinística no core, grátis e sempre visível no editor (SPEC-006 R18: geometria, ergonomia, flecha, ferragens, chapa ociosa) + revisão pela IA por cima dela (R19, 1 crédito, Z39: a IA só acrescenta); evals com problemas plantados (recall ≥ 80 %) | 061 | Não |
| F5.3 — Perguntar com fontes | Base de conhecimento por empresa + global (catálogo, fichas técnicas enviadas pelo usuário em PDF, boas práticas); busca full-text + reranking (A3); respostas sempre com citações ou "Não encontrei isso nas fontes" | 062 | Fichas técnicas reais dos fornecedores que ele usa |
| F5.4 — GraphRAG | Grafo curado em tabelas de arestas (`Item —compatível_com→ Item`, `Ferragem —exige→ Furação`, `Material —tem_fita→ Fita`), usado na revisão e para sugerir substitutos | 061, 042 | Não |
| F5.5 — Servidor MCP | `/mcp` (Streamable HTTP) com OAuth 2.1 pelo Zitadel e escopos; ferramentas só de leitura e simulação: `listar_projetos`, `obter_projeto`, `buscar_catalogo`, `calcular_corte`, `gerar_orcamento` (simula, não emite) | 063 | Testar a conexão de um cliente MCP (ex.: Claude) à conta dele |
| F5.7 — Rascunho por fotos e vídeo (incluído em 2026-11-30) | Entrada de imagens (fotos ou quadros extraídos de um vídeo curto) no `gerar_layout`: a IA estima paredes, aberturas e pontos, e propõe módulos; todas as medidas vêm marcadas como **estimadas** e o editor exige confirmação antes de orçar. Evals com ambientes reais medidos na trena (erro medido e publicado). **(2026-12-03, ADR-0028):** rota própria `POST /v1/ia/rascunho-fotos`, até 6 imagens preparadas no navegador, 2 créditos provisórios, nada guardado; `room.medidasEstimadas` bloqueia emissão e produção no servidor (Z44); aberturas e pontos só na conferência | 065 | Fotos/vídeos de ambientes reais com as medidas conferidas |
| F5.6 — Sugerir item de catálogo | Referência desconhecida → item sugerido com `source = "ia-nao-verificado"`, revisado pelo usuário. **(2026-12-02, ADR-0027):** pedido explícito no painel Catálogo (0,2 crédito, dono e projetista), preço só com fonte e com o valor presente no trecho (Z43), gravação pelo usuário em `PUT /v1/catalogo/itens/{ref}` | 042 | Não |

## 4. Créditos de IA por plano (proposta, ajustável)

Unidade: **crédito**. Geração de layout = 1, revisão = 1, pergunta = 0,2 (cinco perguntas por crédito). Créditos zeram no dia 1 de cada mês (fuso de Brasília) e não acumulam.

| Plano | Mensalidade | Créditos/mês | Custo máximo estimado de IA (R$ 0,50/crédito) |
|---|---|---|---|
| Inicial | grátis | 5 | R$ 2,50 |
| Oficina | R$ 149,00 | 60 | R$ 30,00 (20 % da mensalidade) |
| Indústria | R$ 399,00 | 250 | R$ 125,00 (31 %) |

Valores confirmados pelo Bronks antes do F5.1 ir ao ar; ficam na tabela de planos (como usuários e projetos), não no código.

## 5. Ordem dentro de cada incremento
SPEC → Z (se houver invariante: ex. créditos nunca negativos e débito idempotente por execução) → ADR → contrato → testes (com respostas gravadas do modelo) → código → SAST (Bandit, Semgrep, Trivy) → CI/CD → GitOps → evals com a API real.

## 6. Fora da F5 (registrado)
- Ferramentas MCP que alteram dados.
- Langfuse *self-hosted* (não cabe na VPS atual); os *traces* ficam no OpenTelemetry já existente.
