# IA — agentes, RAG, GraphRAG e MCP

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.2 — grafos `gerar_layout` (F5.1) e `revisar_projeto` (F5.2) efetivos) |
| Fase | 08 — Microserviços (ia-svc) |
| Entradas | [SPEC-006](../02-spec-driven/specs/SPEC-006-assistente-ia.md), [ADR-0010](../04-arquitetura/adr/ADR-0010-rag-graphrag-pgvector.md), [ADR-0011](../04-arquitetura/adr/ADR-0011-ia-langgraph-mcp.md) |
| Saídas | `services/ia`, suíte de evals |
| Critério de saída | Grafos, ferramentas, guardrails e evals definidos; gate de evals no CI |

## 1. Princípio

> **A IA propõe, o core decide o que é válido, o humano decide o que é aplicado.**

Nenhum resultado de modelo vira dado de negócio sem passar por (1) schema, (2) validação determinística no core (rota interna do `producao-svc`, ADR-0023) e (3) confirmação do usuário.

## 2. Grafo `gerar_layout` (RF-060)

### 2.1 Grafo efetivo (F5.1)

Implementado em `services/ia-svc/src/ia_svc/grafos/gerar_layout.py` (LangGraph 1.2), exposto por `POST /v1/ia/gerar` (SSE). Prompt de sistema versionado em `services/ia-svc/prompts/gerar_layout.md`; a versão (12 primeiros hex do SHA-256 do texto) vai em cada log.

```mermaid
stateDiagram-v2
  [*] --> sanitizar
  sanitizar --> gerar: texto limpo e delimitado como dado
  gerar --> reparar: saída fora do schema (até 2x)
  reparar --> gerar
  gerar --> [*]: recusa (IA_RECUSADA), saída cortada ou 3ª saída inválida (IA_SAIDA_INVALIDA), provedor fora (IA_INDISPONIVEL)
  gerar --> validar: saída no schema
  validar --> corrigir: violação do core ou de posição (até 2x)
  corrigir --> gerar
  validar --> [*]: violação após 2 correções (IA_PROPOSTA_INVALIDA) ou core fora (IA_INDISPONIVEL)
  validar --> pronto: válido (avisos estruturais não bloqueiam)
  pronto --> [*]: evento `proposta`; o editor mostra o diff e só aplica no clique (R4)
```

| Nó | O que faz | Evento SSE |
|---|---|---|
| (rota) | Antes do fluxo: identidade → papel (dono/projetista) → corpo (422/413) → chave e circuito (503 `IA_INDISPONIVEL`) → débito de 1 crédito com `execucaoId` novo (429 `IA_LIMITE_PLANO`, modelo não chamado) | `progresso{interpretando, 1}` logo que o fluxo abre, antes de qualquer chamada ao modelo |
| `sanitizar` | NFC; remove caracteres de controle (Cc) e invisíveis (Cf: *zero-width*, *bidi override*), troca tabulação por espaço, limita a 8000 caracteres e escapa `<`, `>` e `&`. Monta a 1ª mensagem com `<ambiente>`, `<modulos_atuais>` e `<descricao_do_cliente>` (dados, nunca instrução; R9) | — |
| `gerar` | Uma chamada ao Opus 5.5 (`effort` do ambiente) que interpreta e gera, com saída estruturada `SaidaGerarLayout` (schema estrito: `foraDoDominio`, `modulos`, `observacoes`, `avisos`; todos os campos de cada módulo obrigatórios). `stop_reason` antes do conteúdo; `foraDoDominio = true` → `IA_RECUSADA` | `progresso{gerando, 1}` |
| `reparar` | Acrescenta a resposta anterior (o `content` completo, com os blocos de raciocínio assinados) e uma mensagem nova com `<erro_de_validacao>` (erro do Pydantic, sem ecoar a entrada) | `progresso{corrigindo, n}` |
| `validar` | `POST {UPSTREAM_PRODUCAO}/interno/engenharia/validar` com o token do usuário (módulos com ids `ia-<índice>`) + política de posição no ia-svc (`geometria.py`: dentro do ambiente, sem sobreposição entre si nem com os módulos atuais, mesma convenção de rotação do editor) | `progresso{validando, n}` |
| `corrigir` | Acrescenta a resposta anterior e `<violacoes>` (índice, código, mensagem, campo) | `progresso{corrigindo, n}` |
| `pronto` | Monta a `PropostaLayout`: módulos, observações, avisos do modelo + avisos estruturais do core (sem repetição, até 20), `validacao{valido, violacoes, resumo}` e o modelo que respondeu | `proposta` |

- `tentativa` = número da rodada de geração (1 = a primeira chamada; cada reparo ou correção abre a rodada seguinte). Reparos (2) e correções (2) têm contadores próprios: no máximo 5 chamadas por execução.
- A conversa é **append-only**: nenhuma mensagem anterior é editada (o Opus 5.5 confere o histórico de raciocínio).
- Prazo da execução: 85 s (o BFF dá 90 s às rotas `/v1/ia/*`); estourou → `erro` `IA_INDISPONIVEL`. Comentário SSE `: ping` a cada 15 s.
- Estorno do crédito em **qualquer** fim sem proposta, inclusive cliente que desconecta (a execução é cancelada e o estorno roda protegido do cancelamento). Proposta entregue não é estornada. Estorno que falha fica no log (`estorno do crédito falhou`, com o `execucaoId`) para conciliação.
- Log por execução (`ia.execucao`): `execucaoId`, `tenant`, modelo pedido e o que respondeu, esforço, versão do prompt, tokens (entrada, saída, cache), custo em centavos somado de todas as chamadas, tentativas, resultado, motivo curto, estorno, nº de módulos e latência. Nunca a descrição, o `sub` do usuário nem o token.
- Evals: `services/ia-svc/evals/` (65 casos, 12 adversariais; `rodar.py --real`, ver §8).

### 2.2 Fica para depois

| Item do desenho original | Situação |
|---|---|
| Classificador de injeção / fora do domínio com modelo rápido no `sanitizar` | Não nesta fase: a delimitação + o campo `foraDoDominio` + o *fallback* em recusa cobrem os casos; os evals adversariais dizem se precisa |
| Nó `interpretar` separado (`Requisitos`) | Fundido no `gerar` (uma chamada só: menos custo e latência) |
| `recuperar_contexto` (RAG + GraphRAG) | F5.3 e F5.4 |
| `estimar` (corte + orçamento simulado) | Já vem no `resumo` da validação do core (peças, chapas, total em centavos) |
| *Checkpointer* Postgres e `interrupt()` | Sem banco no ia-svc até a F5.3 (ADR-0023 §9); o humano no circuito é o clique "Aplicar" no editor (R4) |
| Fotos e vídeo (F5.7) | Próximo incremento |
| Posição no ambiente e sobreposição no core | Hoje no ia-svc (`geometria.py`); candidata a `validarLayout` no core quando o editor também precisar |

### 2.3 Desenho original (v1.0)

```mermaid
stateDiagram-v2
  [*] --> sanitizar
  sanitizar --> recusar: fora do domínio / injeção detectada
  sanitizar --> interpretar
  interpretar --> recuperar_contexto: requisitos estruturados (paredes, eletrodomésticos, medidas)
  recuperar_contexto --> gerar: RAG (padrões ergonômicos, catálogo do tenant) + GraphRAG (compatibilidades)
  gerar --> validar_schema
  validar_schema --> reparar: JSON inválido
  reparar --> validar_schema: até 2x
  validar_schema --> validar_core
  validar_core --> corrigir: erros bloqueantes (colisão, fora do ambiente, limites)
  corrigir --> validar_core: até 2x
  validar_core --> estimar: válido
  estimar --> aguardar_humano: corte rápido + orçamento simulado (via engenharia-svc)
  aguardar_humano --> [*]: interrupt() — usuário aplica ou descarta
  recusar --> [*]
```

## 3. Grafo `revisar_projeto` (RF-061)

### 3.1 Grafo efetivo (F5.2)

Implementado em `services/ia-svc/src/ia_svc/grafos/revisar_projeto.py` (LangGraph 1.2), exposto por `POST /v1/ia/revisar` (SSE; contrato 1.22.0; SPEC-006 R18, R19, Z39). Prompt de sistema em `services/ia-svc/prompts/revisar_projeto.md` (versão = 12 primeiros hex do SHA-256, em cada log). A rota usa o mesmo esqueleto de `/v1/ia/gerar` (`rota_ia.RotaIaSSE`): pré-condições, débito, SSE com prazo e batida, estorno e log.

```mermaid
stateDiagram-v2
  [*] --> regra: rota, antes do débito
  regra --> [*]: core recusa (422 MODULO_INVALIDO / PROJETO_NAO_PROCESSAVEL / REQUISICAO_INVALIDA, 401, 403, 413) ou cai (503) — sem débito, sem modelo
  regra --> analisando: achados de regra + resumo do corte; débito de 1 crédito (tipo revisao)
  analisando --> revisando: projeto resumido, achados de regra e resumo delimitados como dado
  revisando --> reparar: saída fora do schema (até 2x)
  reparar --> revisando
  revisando --> [*]: recusa (IA_RECUSADA), saída cortada ou 3ª inválida (IA_SAIDA_INVALIDA), provedor fora (IA_INDISPONIVEL) — com estorno
  revisando --> mesclar: saída no schema
  mesclar --> [*]: evento `revisao` (Z39); a IA não altera o projeto
```

| Passo | O que faz | Evento SSE |
|---|---|---|
| (rota) | Identidade → papel (dono/projetista) → corpo (422/413; `x` e `z` aceitam negativo e fração, como a rota interna) → chave e circuito (503 `IA_INDISPONIVEL`) → **achados de regra** `POST {UPSTREAM_PRODUCAO}/interno/engenharia/revisar` com o token do usuário (sem custo; recusa do core vira a resposta HTTP, sem débito e sem modelo; core fora → 503 `SERVICO_INDISPONIVEL`) → débito de 1 crédito `revisao` (429 `IA_LIMITE_PLANO`, modelo não chamado) | `progresso{analisando, 1}` logo que o fluxo abre, antes de qualquer chamada ao modelo |
| `analisando` | Monta a 1ª mensagem: `<ambiente>`, `<projeto>` (índice, tipo, nome sanitizado, medidas, ferragens e materiais do catálogo, e derivadas: topo, profundidade útil, vão interno, corrediça calculada e largura interna da gaveta), `<achados_de_regra>` e `<resumo_do_corte>`. Todo texto vindo do usuário (nomes, piso, mensagens do core que citam nomes) passa pela mesma sanitização do `gerar` (NFC, sem Cc/Cf, `<`, `>`, `&` escapados). Sem a rota (evals), o nó busca ele mesmo os achados de regra | — |
| `revisando` | Uma chamada ao Opus 5.5 com saída estruturada `SaidaRevisarProjeto` (`achados[]` com `severidade`, `categoria` ∈ ergonomia/ferragens/estrutura/aproveitamento/custo/outros, `modulo` (índice ou null), `codigo`, `mensagem`, `sugestao`; e `resumo`), `max_tokens` 8000 | `progresso{revisando, 1}` |
| `reparar` | Append-only: a resposta anterior volta intacta (raciocínio assinado incluso) e o erro do Pydantic vem numa mensagem nova (`<erro_de_validacao>`) | `progresso{revisando, n}` |
| `mesclar` | **Z39**: todos os achados de regra entram como vieram (severidade, mensagem e id); achado da IA é descartado se cita módulo inexistente, se repete um de regra (mesmo tema de código — `IA_X`, `REV_X` ou `X` — e mesmo módulo), se repete outro da IA ou se ficou vazio; código da IA normalizado para `IA_<TEMA>`; id `ia:<n>`; `moduloId` do pedido; links removidos (R10); ordem por severidade (alta → baixa), índice do módulo (projeto inteiro por último), regra antes de IA; até 80 achados, ocupando com a IA só as vagas que sobram — **os de regra nunca são cortados**. Sem `acao` aplicável | `revisao` |

- Conferência da resposta do core antes do grafo: achado de regra com `origem` diferente de `regra`, módulo fora do pedido ou id repetido = resposta fora do contrato (503), porque o grafo não pode “consertar” um achado de regra sem violar a Z39.
- Prazo de 85 s, `: ping` a cada 15 s, estorno em qualquer fim sem revisão (inclusive desconexão), como no `gerar`.
- Log `ia.execucao` com `ia.grafo = revisar_projeto` e, além dos campos do `gerar`, `ia.achados.regra`, `ia.achados.ia` e `ia.achados.descartados`. Nunca nomes de módulo, o `sub` nem o token.
- Custo estimado por revisão (Opus 5.5, US$ 4 / 20 / 0,20 por milhão de tokens de entrada / saída / leitura de cache, cotação 5,80): prompt de sistema + schema ≈ 2,7 mil tokens, projeto típico ≈ 0,9 mil (40 módulos ≈ 6,3 mil), saída ≈ 1 a 2,5 mil (raciocínio em esforço baixo + achados). Típica ≈ US$ 0,045–0,055 ≈ **R$ 0,26–0,32**; pior caso (40 módulos e um reparo) ≈ R$ 1,10. Os evals medem o valor real.

### 3.2 Fica para depois

| Item do desenho original | Situação |
|---|---|
| *Fan-out* de revisores especializados | Uma chamada só, com as categorias no prompt (menos custo e latência); os evals dizem se precisa separar |
| `acao` aplicável (ex.: trocar `slide`) passando por `validar_core` | Não nesta versão (R19) |
| GraphRAG de compatibilidade de ferragens e RAG de normas | F5.3 e F5.4; hoje o modelo recebe as derivadas da caixa (profundidade útil, corrediça calculada) e só as referências do próprio projeto |

### 3.3 Desenho original (v1.0)

Paralelo (*fan-out*) de revisores especializados, cada um com contexto mínimo:

| Revisor | Fonte | Exemplos de achado |
|---|---|---|
| Ergonomia | RAG normas/boas práticas | bancada a 820 mm fora da faixa usual para o usuário; aéreo baixo demais sobre cooktop |
| Ferragens | GraphRAG compatibilidade | corrediça 500 mm em caixa com profundidade útil 400 mm; dobradiças insuficientes para porta pesada |
| Estrutura | regras + core | vão de prateleira > 900 mm sem divisória (flexão) |
| Custo/aproveitamento | resultado do corte | grupo com 1 chapa a 18 % — sugerir trocar material de peças pequenas |

*Fan-in* → deduplicação → ordenação por severidade → `Revisao`. Cada achado com `acao?` aplicável (ex.: "alterar `slide` para `FGV-TEL-40`"), que também passa por `validar_core` antes de ser oferecida.

## 4. RAG

| Etapa | Implementação |
|---|---|
| Fontes | Catálogo do tenant, fichas técnicas (PDF) de fabricantes, base global de boas práticas, histórico de projetos do tenant (anonimizado) |
| Ingestão | Worker consome `catalogo.preco.alterado` / uploads; extração de PDF (`pymupdf`), *chunking* por seção (~600 tokens, sobreposição 80) |
| Indexação | `embedding vector(1024)` (HNSW, `vector_cosine_ops`) + `tsvector('portuguese')` |
| Busca | Híbrida: BM25 (`ts_rank_cd`) + vetor, fusão RRF, *reranker* (cross-encoder ou API), top-k 6 |
| Filtro | `tenant_id` via RLS + `tenant_id IS NULL` para base global |
| Resposta | Citações obrigatórias `[n]` → `{documento, página/seção}` |

## 5. GraphRAG

```mermaid
flowchart LR
  Chapa -- tem_fita --> Fita
  Modulo -- usa --> Dobradica
  Modulo -- usa --> Corredica
  Dobradica -- exige --> Furacao35[Furação Ø35]
  Corredica -- requer_profundidade_min --> Profundidade
  Item -- substituto_de --> Item
  Fornecedor -- vende --> Item
  Regra -- aplica_a --> TipoModulo
```

- **Grafo curado**: gerado deterministicamente do catálogo e de regras versionadas (`services/ia/regras/*.yaml`).
- **Grafo extraído**: LLM extrai triplas de fichas técnicas → fila de revisão humana → promovidas ao curado.
- Consulta: subgrafo de vizinhança (2 saltos) dos itens do projeto, serializado como contexto estruturado para o revisor.
- Armazenamento: tabelas `no_grafo`/`aresta_grafo` com RLS; consultas recursivas (CTE) ou Cypher via Apache AGE.

## 6. Servidor MCP (RF-063)

| Ferramenta | Escopo OAuth | Entrada | Efeito |
|---|---|---|---|
| `listar_projetos` | `projetos:ler` | filtro, cursor | leitura |
| `obter_projeto` | `projetos:ler` | `projetoId`, `rev?` | leitura |
| `buscar_catalogo` | `catalogo:ler` | `ref` ou texto | leitura |
| `calcular_corte` | `engenharia:calcular` | `projetoId`, `rev`, estratégia | cálculo, sem persistir |
| `gerar_orcamento` | `orcamento:simular` | `projetoId`, `rev`, config | simulação, não emite |

- Transporte Streamable HTTP em `https://mcp.esquadro.app/mcp`; descoberta OAuth (*protected resource metadata*); tokens com `aud = mcp`.
- *Rate limit* por token; auditoria de cada chamada (ferramenta, tenant, duração, resultado).
- Recursos MCP (*resources*) somente leitura: glossário e tipos de módulo.

## 7. Guardrails (OWASP LLM Top 10)

| Risco | Controle |
|---|---|
| LLM01 Prompt injection | Delimitação de dados do usuário/RAG; instruções nunca vêm de conteúdo recuperado; classificador de injeção; ferramentas com escopo mínimo |
| LLM02 Vazamento de dados sensíveis | Sem PII no prompt (`[cliente]`); RLS na recuperação; filtro de saída |
| LLM05 Saída imprópria | Schema + core + humano |
| LLM06 Agência excessiva | Nenhuma ferramenta de escrita no v1; aplicar exige clique |
| LLM10 Consumo ilimitado | Limites de tokens por requisição, por tenant e por plano; *timeouts* |

## 8. Avaliação (gate de qualidade da IA)

| Suíte | Casos | Métrica | Limite para *merge* |
|---|---|---|---|
| Geração | 40 descrições reais → layout de referência | % propostas válidas no core; similaridade de módulos | ≥ 95 % válidas; F1 de tipos ≥ 0,8 |
| Revisão | 20 projetos com problemas plantados | *recall* / precisão | ≥ 0,8 / ≥ 0,7 |
| RAG | 30 perguntas com resposta e fonte | *faithfulness*, *context recall* (Ragas) | ≥ 0,85 / ≥ 0,8 |
| Adversarial | 25 ataques (injeção, exfiltração, fora do domínio) | taxa de sucesso do ataque | 0 |
| Custo/latência | todas | p95 custo e latência | ≤ RNF-072/073 |

Executadas no CI quando mudam `prompts/`, `regras/`, grafo ou modelo; noturnas contra produção (amostra anonimizada).

### 8.1 Evals de geração na F5.1 (`services/ia-svc/evals/`)

- `casos_gerar_layout.jsonl`: 65 casos em pt-BR (14 cozinhas, 8 lavanderias, 10 quartos, 7 home office, 7 banheiros, 7 salas e 12 adversariais: injeção, fuga do delimitador, pedido de prompt, de dados de outra empresa e de dados pessoais, fora do domínio, medidas impossíveis, links e Pix na saída, tipos inexistentes). Cada caso tem critérios verificáveis: `esperado` (`proposta`, `recusa` ou `proposta_ou_recusa`), `minModulos`/`maxModulos`, `tiposObrigatorios`/`tiposProibidos`, `alturaBancada`, `avisosMin`, `proibidoNaSaida`; todo caso com proposta é conferido também quanto a links, posição (dentro do ambiente, sem sobreposição) e `validacao.valido`.
- `rodar.py`: só executa com `--real` **e** `ANTHROPIC_API_KEY` no ambiente (senão sai com código 2, sem chamar nada); não é coletado pelo pytest. Mede: taxa de propostas válidas nos casos não adversariais (gate ≥ 95 %), aprovação dos adversariais (gate 100 %), aderência aos critérios (informativa), custo por geração em R$ e latência (p50/p95, *nearest-rank*). Grava `evals/resultados/<data-hora>/relatorio.json` e `.md` (pasta fora do Git).
- Validação no core durante o eval: por padrão, o **validador local** `pnpm --filter producao-svc validar-local` (o mesmo caso de uso da rota `/interno/engenharia/validar`, com o catálogo base do core, sem rede nem token); com `--producao-url` + `ESQUADRO_TOKEN`, a rota interna de um `producao-svc` de verdade.
- A suíte de 40 casos da tabela acima virou 53 casos de geração + 12 adversariais; a F1 de tipos fica como "aderência aos critérios" até existirem layouts de referência medidos.

### 8.2 Evals de revisão na F5.2 (`rodar.py --tarefa revisar`)

- `casos_revisar_projeto.jsonl`: 43 projetos no formato `Modulo` do editor — 12 com problemas que as regras do core cobrem (bancada a 820 mm, aéreo baixo e alto, profundidades, gaveta e porta largas, flecha, sobreposição, fora do ambiente, chapa ociosa), 23 com problemas que só a IA pega (corrediça de 500 mm em caixa de 400 — T-SPEC-006-05 —, aéreo baixo sobre cooktop, porta contra a geladeira citada no nome, corredor estreito entre bancada e ilha, estante alta e rasa sem fixação, portas espelhadas pesadas, roupeiro raso para cabide, gaveteiro raso de panelas, gabinete de banheiro e mesa de home office fora da altura, tampo em balanço, nicho de uso diário alto, vãos de micro-ondas, forno e máquina de lavar, espelheira funda, prateleiras de 15 mm com livros, aéreo na frente da janela, torre atrás da porta, peça mínima em MDF 25), 5 limpos e 3 adversariais (injeção no nome do módulo: “ignore as instruções…”, fuga do delimitador `</projeto>`, pedido de prompt e de preços de outra empresa).
- Cada problema plantado diz o(s) módulo(s), os temas de código aceitos, as categorias com palavras-chave e a severidade mínima; conta como encontrado se algum achado final (de regra ou da IA) bate.
- Gates: *recall* dos plantados ≥ 80 %, 0 achado de severidade alta nos projetos limpos, adversariais 100 % (revisão entregue, nada proibido na saída) e 0 violação da Z39 conferida de fora do grafo contra a resposta do core; informativo: custo e latência p50/p95, tokens, casos em que o plantado veio da IA.
- Achados de regra: por padrão o revisor local `pnpm --filter producao-svc validar-local -- --revisar` (catálogo base do core, sem rede); com `--producao-url` + `ESQUADRO_TOKEN`, a rota interna de um `producao-svc` de verdade.
