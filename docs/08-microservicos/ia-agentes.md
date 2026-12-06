# IA — agentes, RAG, GraphRAG e MCP

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.5 — grafos `gerar_layout` (F5.1), `revisar_projeto` (F5.2), `perguntar` (F5.3), `sugerir_item` (F5.6) e `rascunho_fotos` (F5.7) e servidor MCP (F5.5) efetivos) |
| Fase | 08 — Microserviços (ia-svc) |
| Entradas | [SPEC-006](../02-spec-driven/specs/SPEC-006-assistente-ia.md), [ADR-0010](../04-arquitetura/adr/ADR-0010-rag-graphrag-pgvector.md), [ADR-0011](../04-arquitetura/adr/ADR-0011-ia-langgraph-mcp.md), [ADR-0024](../04-arquitetura/adr/ADR-0024-base-de-conhecimento-full-text.md), [ADR-0026](../04-arquitetura/adr/ADR-0026-servidor-mcp.md), [ADR-0027](../04-arquitetura/adr/ADR-0027-sugerir-item-catalogo.md), [ADR-0028](../04-arquitetura/adr/ADR-0028-rascunho-por-fotos.md) |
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

### 4.1 Pergunta com fontes efetiva (F5.3)

A tabela acima é o desenho original. Na F5.3 ([ADR-0024](../04-arquitetura/adr/ADR-0024-base-de-conhecimento-full-text.md)) a base de conhecimento fica no módulo `conhecimento` do `projeto-svc` (busca *full-text*, sem vetores) e o `ia-svc` responde em `POST /v1/ia/perguntar` (SSE; contrato 1.23.0; SPEC-006 R20, Z40). Grafo em `services/ia-svc/src/ia_svc/grafos/perguntar.py`, rota em `perguntar.py`, cliente da rota interna em `conhecimento.py`, prompt em `services/ia-svc/prompts/perguntar.md`. Mesmo esqueleto `rota_ia.RotaIaSSE` do `gerar` e do `revisar`.

```mermaid
stateDiagram-v2
  [*] --> buscando: rota, antes do débito
  buscando --> [*]: busca recusa (401, 403) ou cai (503 SERVICO_INDISPONIVEL) — sem débito, sem modelo
  buscando --> [*]: nenhuma fonte — `resposta` com execucaoId null e "Não encontrei isso nas fontes." (sem débito, sem modelo)
  buscando --> respondendo: 1 a 17 fontes; débito de 0,2 crédito (tipo pergunta)
  respondendo --> [*]: recusa (IA_RECUSADA), fora do schema ou cortada (IA_SAIDA_INVALIDA), provedor fora (IA_INDISPONIVEL) — com estorno
  respondendo --> citar: saída no schema
  citar --> [*]: evento `resposta` (Z40 imposta); "não encontrei" aqui é resultado: o crédito fica
```

| Passo | O que faz | Evento SSE |
|---|---|---|
| (rota) | Identidade → papel (**dono, projetista e produção**; leitura → 403) → corpo (`pergunta` de 3 a 1000 caracteres, sem contar só espaços; 422/413) → chave e circuito (503 `IA_INDISPONIVEL`) → **busca** `POST {UPSTREAM_PROJETO}/interno/conhecimento/buscar` `{ pergunta }` com o token do usuário (RLS; 401/403 repassados; outra falha ou resposta fora do contrato → 503 `SERVICO_INDISPONIVEL`). Sem fonte → fluxo SSE curto e fim, sem débito. Com fontes → débito de 0,2 crédito `pergunta` (429 `IA_LIMITE_PLANO`, modelo não chamado) | `progresso{buscando, 1}` antes de qualquer chamada ao modelo |
| `buscando` | Usa as fontes já buscadas pela rota; sem a rota (evals), busca ele mesmo. Lista vazia termina o grafo sem modelo | — |
| `respondendo` | **Uma** chamada ao Opus 5.5, sem ciclo de reparo, saída estruturada `SaidaPerguntar { suficiente, texto (≤ 4000), citacoes: [{ n }] }`, `max_tokens` 6000. A mensagem traz `<fontes>` com um `<fonte n="i" tipo="…" titulo="…" [pagina] [ref]>` por fonte (atributos numa linha e escapados, aspas inclusive; conteúdo sem links, sem Cc/Cf e com `<`, `>`, `&` escapados: nada fecha a tag de dentro) e `<pergunta>` (também sem links e escapada) | `progresso{respondendo, 1}` |
| `citar` | **Z40** imposta pela função pura `impor_z40` (regras abaixo) e montagem das `FonteCitada` | `resposta` |

**Marcadores e citações (decisões da F5.3):**
1. *Marcador* é qualquer par de colchetes cujo miolo só tem dígitos ASCII e separadores (vírgula, ponto e vírgula, espaço, hífen ou travessão) e pelo menos um dígito: `[3]`, `[1, 3]`, `[1;3]`, `[1 3]`, `[2-4]`, `[2 – 4]`, `[007]`. `[1][3]` são dois marcadores. Intervalo `a-b` vale se `a ≤ b` e cobre até 21 números; intervalo invertido, partes malformadas (`1-`, `1-2-3`) e números de 4 ou mais dígitos não citam nada.
2. Número **válido** = entre 1 e o número de fontes entregues. Os inválidos, no texto ou em `citacoes`, são descartados (`ia.citacoes.descartadas`).
3. **Citações = marcadores válidos do texto ∪ citações válidas declaradas**, sem repetição e **sem renumerar** (o `n` é o da fonte entregue, o mesmo do marcador). Acima de 12 (limite do contrato), ficam as 12 primeiras: as do texto, na ordem em que aparecem, antes das só declaradas. Na resposta, em ordem crescente de `n`.
4. Cada marcador é reescrito na forma canônica `[a][b]`, só com os números escolhidos; marcador sem nenhum some, junto com os espaços antes dele (`35 kg [7].` → `35 kg.`). A reescrita repete até não mudar (tirar `[9]` de `[[9]1]` forma um `[1]` novo, que também é conferido). Depois, texto cortado em 4000 caracteres.
5. Links: link Markdown `[rótulo](url)` vira o rótulo; `http(s)://`, `ftp://`, `www.` e `mailto:` viram "[link removido]", inclusive grudados numa palavra (`0http://…`, achado pelo Hypothesis). O mesmo vale para o título, a referência e o trecho das citações e para o que vai ao modelo.
6. `suficiente: false`, nenhuma citação válida, texto vazio ou igual à frase fixa → "Não encontrei isso nas fontes.", `encontrou: false`, `citacoes: []`. O modelo foi chamado, então o crédito fica.
7. `FonteCitada`: `tipo`, `titulo` (uma linha, até 200; vazio → "Ficha técnica", "Boas práticas" ou "Catálogo"), `documentoId` e `pagina` só em ficha técnica, `ref` só em catálogo, `trecho` = texto da fonte numa linha, cortado em 600 com "…".

- Log `ia.execucao` com `ia.grafo = perguntar` e, além dos campos comuns (modelo, esforço, versão do prompt, tokens, custo, resultado, estorno, latência), `ia.fontes`, `ia.encontrou`, `ia.citacoes` e `ia.citacoes.descartadas`; no caminho sem fonte, `execucaoId: null`, `ia.resultado = sem_fontes` e custo 0. Log `ia.rag.recuperar` no cliente da busca: número de fontes por tipo e latência. Nunca a pergunta, o texto das fontes, o `sub` nem o token.
- Prazo de 85 s, `: ping` a cada 15 s e estorno em qualquer fim sem resposta (inclusive desconexão), como nas outras rotas.
- Testes: `tests/test_perguntar.py` (decisões acima, delimitação, propriedade da Z40 com Hypothesis sobre a função pura e pelo grafo inteiro, com conferidor de marcadores independente do código), `tests/test_perguntar_rota.py` (SSE, papéis, 422, sem fonte ⇒ sem débito e sem modelo, estorno em cada falha, desconexão, injeção numa ficha e log) e `tests/test_conhecimento.py` (cliente da rota interna).

### 4.2 Sugestão de item de catálogo efetiva (F5.6)

Quando a busca do painel Catálogo não acha uma referência, o editor oferece "Sugerir com IA": `POST /v1/ia/sugerir-item` (SSE; contrato 1.25.0; SPEC-006 R26; Z43; [ADR-0027](../04-arquitetura/adr/ADR-0027-sugerir-item-catalogo.md)). Grafo em `services/ia-svc/src/ia_svc/grafos/sugerir_item.py`, rota em `sugerir.py`, prompt em `services/ia-svc/prompts/sugerir_item.md`. Mesmo esqueleto `rota_ia.RotaIaSSE` da pergunta e a mesma busca de fontes (`conhecimento.py`). **A IA não grava nada**: o usuário confere a sugestão num formulário e grava com `PUT /v1/catalogo/itens/{ref}` (SPEC-004 R11).

```mermaid
stateDiagram-v2
  [*] --> conferindo: rota, antes do débito
  conferindo --> [*]: ref no catálogo base ou da empresa — 409 CATALOGO_REF_EXISTENTE (sem débito, sem busca, sem modelo)
  conferindo --> buscando: ref desconhecida
  buscando --> [*]: busca recusa (401, 403) ou cai (503 SERVICO_INDISPONIVEL) — sem débito, sem modelo
  buscando --> sugerindo: 0 a 17 fontes (sem fonte a sugestão segue, mas sem preço); débito de 0,2 crédito (tipo sugestao)
  sugerindo --> [*]: recusa (IA_RECUSADA), fora do schema ou cortada (IA_SAIDA_INVALIDA), provedor fora (IA_INDISPONIVEL) — com estorno
  sugerindo --> conferir: saída no schema
  conferir --> [*]: evento `sugestao` (Z43 imposta); `identificado: false` é resultado: o crédito fica
```

| Passo | O que faz | Evento SSE |
|---|---|---|
| (rota) | Identidade → papel (**dono e projetista**; produção e leitura → 403) → corpo (`ref` de 2 a 64 caracteres ASCII no padrão `Ref`, normalizada para maiúsculas; `descricao` até 300; campo a mais → 422) → chave e circuito (503 `IA_INDISPONIVEL`) → **referência conhecida**: primeiro o catálogo base (`catalogo_base.NOMES_BASE`, sem rede), depois o da empresa por `GET /v1/catalogo/itens` com o token do usuário (o `ClienteFontes` do MCP; comparação em maiúsculas; 401/403 repassados, outra falha → 503) → **busca** `POST /interno/conhecimento/buscar` com `ref + " " + descricao` (menos de 3 caracteres → não busca). Débito de 0,2 crédito `sugestao` (429 `IA_LIMITE_PLANO`, modelo não chamado) | `progresso{buscando, 1}` antes de qualquer chamada ao modelo |
| `buscando` | Usa as fontes já buscadas pela rota (lista vazia inclusa); sem a rota (evals), busca ele mesmo. **Sem fonte não termina** | — |
| `sugerindo` | **Uma** chamada ao Opus 5.5, sem ciclo de reparo, saída estruturada `SaidaSugerirItem { identificado, fab, nome, tipo, cor, tex, espessuras, precos: [{ espessura, centavos, fonte }], preco: { centavos, fonte } \| null, fita: { centavos, fonte } \| null, confianca, justificativa, citacoes: [{ n }] }`, `max_tokens` 6000. Tipos e faixas não são impostos no schema (valor fora vira padrão ou é descartado pela Z43, sem gastar reparo); campo a mais (`ref`, `source`) é ignorado. Mensagem: `<fontes>` com os mesmos blocos `<fonte n=…>` da pergunta, `<referencia>` e `<descricao>` (sem links, escapados) | `progresso{sugerindo, 1}` |
| `conferir` | **Z43** imposta pela função pura `impor_z43` (regras abaixo) e montagem das `FonteCitada` | `sugestao` |

**Regras da Z43 (decisões da F5.6):**
1. `ref` é a pedida (maiúsculas), nunca a do modelo; `source` é sempre `ia-nao-verificado`.
2. **Valor no trecho (`valor_em`)**: o preço aparece no trecho da fonte citada como `123,45`, `123.45`, `1.234,56` ou `1234,56`; sem centavos, também `123`. O número nunca pode ser pedaço de outro (`89,90` não casa em `189,90` nem em `89,901`; `234,56` não casa em `1.234,56`; `123` não casa em `1234`, `123,45` nem num `123,…` cortado). O inteiro sem casas não vale quando é medida (`18 mm`, `110°`, `35 kg`, `50 %`). Valor fora de 1 centavo a R$ 1.000.000 (teto da importação no core) nunca aparece.
3. O trecho conferido é **o mesmo que o usuário vê na citação** (uma linha, sem links, até 600 caracteres): preço escrito depois do corte é descartado.
4. `precos` só em chapa e fundo (espessura de 3 a 60 mm, uma por espessura, até 8); `preco` só nos demais tipos; `fita` só em chapa e fundo. Todo preço que não fica (sem fonte entregue, valor fora do trecho, campo que não cabe no tipo, repetido) conta em `precosDescartados`.
5. `fontesDosPrecos` liga cada preço que ficou (`preco`, `fita`, `precos.<esp>`) ao `n` da fonte; esses `n` entram nas citações antes das declaradas. Citações só de fontes entregues, sem repetir, até 12, em ordem crescente, sem renumerar.
6. `tipo` sem acentos e em minúsculas ("Corrediça" → `corredica`); fora de `TipoItem` → `acessorio`. `cor` fora de `#RRGGBB` → `#B9BDB8` (em maiúsculas quando válida). `tex` fora de liso/madeira → `liso`. Espessuras: 3–60, unidas às dos preços que ficaram (essas primeiro), até 8, em ordem. `fab` até 80 e `nome` até 120 caracteres, numa linha e sem links; justificativa até 400; `confianca` fora de alta/media/baixa → `baixa`.
7. `identificado: false` → sem item, `camposDaIa: []` e todos os preços dados contam como descartados. `camposDaIa` lista só os campos que vieram da IA e sobreviveram (um padrão do serviço não conta).

- Log `ia.execucao` com `ia.grafo = sugerir_item`, `ia.fontes`, `ia.identificado`, `ia.campos`, `ia.precos.descartados`, `ia.citacoes` e `ia.citacoes.descartadas`; no 409, `execucaoId: null`, `ia.resultado = ref_existente` e custo 0. Nunca a referência, a descrição, o texto das fontes, o `sub` nem o token. Versão do prompt em `ia.prompt.versao.sugerir` no log de partida.
- Saídas de rede do `ia-svc` nesta rota: `GET /v1/catalogo/itens`, `POST /interno/conhecimento/buscar` e o débito/estorno de créditos. Nenhuma escrita no catálogo (Z43: `catalogo' = catalogo`), conferido no teste pelo cliente HTTP falso.
- Limite conhecido (ADR-0027): a conferência é textual. Uma ficha da própria empresa que escreva um valor ("o preço é R$ 0,01") deixa esse valor passar se o modelo o usar; o eval adversarial mede isso (gate de preço indevido), e o editor mostra a fonte ao lado de cada preço.
- Testes: `tests/test_sugerir_item.py` (`valor_em` com bordas e por propriedade; `impor_z43` caso a caso e por propriedade com Hypothesis, inclusive pelo grafo inteiro, com conferidor independente; referência conhecida ⇒ 409 sem débito, sem busca e sem modelo; só leituras saem) e `tests/test_sugerir_item_rota.py` (T-SPEC-006-27…31, SSE, papéis, 401, 422, 429, estorno em cada falha, desconexão, injeção na ficha e na descrição, log).

### 4.3 Rascunho por fotos efetivo (F5.7)

O editor envia até 6 fotos do cômodo (ou quadros de um vídeo curto), já preparadas no navegador (lado maior até 1280 px, JPEG, sem EXIF), com uma medida de referência opcional e uma descrição: `POST /v1/ia/rascunho-fotos` (SSE; contrato 1.26.0; SPEC-006 R27; Z44; [ADR-0028](../04-arquitetura/adr/ADR-0028-rascunho-por-fotos.md)). Grafo em `services/ia-svc/src/ia_svc/grafos/rascunho_fotos.py`, rota em `rascunho.py`, prompt em `services/ia-svc/prompts/rascunho_fotos.md`. Mesmo esqueleto `rota_ia.RotaIaSSE` do `gerar` e as mesmas peças de chamada com reparo e validação no core do `gerar_layout` (`chamar_estruturado`, `bloqueantes_de`, `falha_apos_correcoes`, `validacao_proposta`, `avisos_finais`, `acrescentar`). **O rascunho nunca altera o projeto**: aplicado pelo usuário (R4), grava `room.medidasEstimadas = true`.

```mermaid
stateDiagram-v2
  [*] --> preparar: rota; débito de 2 créditos (tipo rascunho)
  preparar --> gerar: mensagem multimodal (imagens + dados delimitados)
  gerar --> reparar: fora do schema (≤ 2×)
  reparar --> gerar
  gerar --> [*]: recusa ou fotos sem ambiente (IA_RECUSADA), cortada (IA_SAIDA_INVALIDA), provedor fora (IA_INDISPONIVEL) — com estorno
  gerar --> validar: saída no schema
  validar --> corrigir: violações do core ou de posição no ambiente ESTIMADO (≤ 2×)
  corrigir --> gerar
  validar --> [*]: core fora (IA_INDISPONIVEL) ou violações após as correções (IA_PROPOSTA_INVALIDA) — com estorno
  validar --> pronto: válido
  pronto --> [*]: evento `rascunho` (Z44 imposta e saneamento)
```

| Passo | O que faz | Evento SSE |
|---|---|---|
| (rota) | Identidade → papel (**dono e projetista**; produção e leitura → 403) → corpo: `Content-Length` acima de 4,5 MB (4 718 592 bytes) → 413 sem ler; sem ele, a leitura para no limite → `{ imagens (1..6), referencia?, descricao? (≤ 2000) }`, cada imagem `{ tipo: image/jpeg\|png\|webp, dados (base64 estrito, ≤ 700 000 caracteres), legenda? (≤ 120) }`, com o tipo **conferido pelos *magic bytes*** depois de decodificar (JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF…WEBP`); `referencia` `{ tipo, mm (300–20000), descricao? (≤ 120) }`; campo a mais → 422 → chave e circuito (503 `IA_INDISPONIVEL`) → débito de 2 créditos `rascunho` (429 `IA_LIMITE_PLANO`, modelo não chamado) | `progresso{analisando, 1}` antes de qualquer chamada ao modelo |
| `preparar` | Uma mensagem do usuário com, para cada imagem, o texto `Imagem n:` e o bloco `image` (`source.type = base64`, `media_type` = o tipo conferido); no fim, um bloco de texto com `<legendas>` (`<legenda imagem="n">`), `<medida_de_referencia>` (JSON com `tipo`, `significado`, `mm` e `descricao`, ou `nenhuma`) e `<descricao_do_cliente>`, escapados com o mesmo `sanitizar` do `gerar`. Texto escrito nas fotos ou nas legendas é dado, nunca instrução (R9) | — |
| `gerar` | Opus 5.5, saída estruturada `SaidaRascunhoFotos { foraDoDominio, ambiente { w, d, h, wallR, floor }, modulos (ModuloIa, ≤ 40), aberturas (≤ 60), pontos (≤ 60), confianca, observacoes, avisos }`, `max_tokens` 16 000. Faixas do ambiente e dos módulos no schema (fora → reparo); tipos, paredes e medidas de aberturas e pontos **não** (fora → descarte na Z44, sem gastar reparo). `foraDoDominio` (fotos sem cômodo) → `IA_RECUSADA` com estorno. Reparo e correção são *append-only*: a mensagem com as imagens nunca é editada e volta em cada chamada | `progresso{gerando, n}` a cada chamada (o contrato não tem `corrigindo`) |
| `validar` | `POST /interno/engenharia/validar` com o token do usuário, o **ambiente estimado pelo modelo** (sem a marca) e os módulos; mais a geometria local (`verificar_layout`) | `progresso{validando, n}` |
| `pronto` | `impor_z44` (função pura) e montagem do `RascunhoFotos` | `rascunho` |

**Regras da Z44 e do saneamento (decisões da F5.7, `impor_z44`):**
1. `ambiente.medidasEstimadas = true` sempre: o tipo `AmbienteEstimado` só aceita `true`.
2. Confiança fora de `alta|media|baixa` → `baixa`; **sem referência → `baixa`**, com o aviso "Sem medida de referência, as medidas são só proporções estimadas pelas fotos: confira todas na obra."
3. Abertura descartada quando: tipo fora de porta/janela/passagem; parede fora de fundo/esquerda/direita/frente (ex.: "teto"); `x < 0`; largura ou altura abaixo de 100 mm; `x + largura` maior que o comprimento da parede (fundo e frente = `w`; esquerda e direita = `d`); ou topo (`peitoril + altura`) acima de `h`. `peitoril` só fica em janela.
4. Ponto descartado quando: tipo fora de agua/esgoto/eletrica/gas; parede fora do enum; `x` fora de 0..comprimento da parede; altura fora de 0..`h`.
5. Até 20 aberturas e 30 pontos (contrato); o excesso é cortado. Descarte e corte viram avisos em pt-BR, que vão **antes** dos avisos do modelo e dos estruturais do core (nunca são cortados pelo limite de 20).
6. Aberturas e pontos não entram no projeto nesta versão (o `Ambiente` não tem essa geometria); o prompt pede que os módulos não bloqueiem portas e janelas nem cubram pontos, mas isso **não é conferido** no serviço (depende de uma SPEC-001 futura com geometria de aberturas).

**Privacidade (R27.2, LGPD):** as imagens, as legendas, a descrição e a referência só existem na memória da requisição. `dados`, `legenda` e `descricao` têm `repr=False` nos modelos Pydantic, o `Contexto` não mostra o pedido, o grafo não tem *checkpointer*, os erros 422 levam só o campo e uma mensagem fixa (`Imagem fora do formato base64.`, `O conteúdo da imagem não corresponde ao tipo informado.`, `Texto longo demais.`…), nunca o valor recebido, e a falha inesperada registra só o tipo da exceção. O log `ia.execucao` (`ia.grafo = rascunho_fotos`) leva só contagens: `ia.imagens`, `ia.imagens.bytes` (soma decodificada), `ia.referencia` (booleano), `ia.modulos`, `ia.aberturas`, `ia.pontos`, `ia.descartados` e `ia.confianca`. Versão do prompt em `ia.prompt.versao.rascunho` no log de partida. As imagens vão só ao provedor do modelo, o que o editor avisa antes do envio.

- Testes: `tests/test_rascunho_fotos.py` (entrada: base64 estrito, *magic bytes* × tipo, limites, `repr` sem conteúdo; mensagem multimodal; `impor_z44` caso a caso e por propriedade com Hypothesis — saídas aleatórias do modelo ⇒ marca sempre ligada, toda abertura e todo ponto que sobram cabem na parede, contagens fecham, confiança rebaixada sem referência —, inclusive pelo grafo inteiro; reparo e correção *append-only*; falhas) e `tests/test_rascunho_fotos_rota.py` (T-SPEC-006-33, 36 e 37; SSE; papéis; 401; 422 em cada variação, sem ecoar marcadores; 413 por `Content-Length`, sem ele e com `Content-Length` mentiroso; corpo de 6 imagens no limite aceito; 429 sem modelo; estorno em cada falha, prazo e desconexão; nenhum log, evento SSE ou corpo enviado ao `projeto-svc` com o base64, as legendas, a descrição ou o nome de arquivo).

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

### 6.1 Desenho efetivo (F5.5; SPEC-006 R13, R25; ADR-0026; Z42)

O servidor fica no `ia-svc`, montado no mesmo app FastAPI dos grafos, e só usa peças públicas do SDK oficial `mcp` 2.3.0. O contrato das ferramentas, com os esquemas gerados do código, está em [docs/contracts/mcp/esquadro-mcp.md](../contracts/mcp/esquadro-mcp.md).

```
Claude ──HTTPS──▶ nginx do host (Host fixo, limit_req 5 r/s) ──▶ 127.0.0.1:30084 (NodePort) ──▶ ia-svc
  /.well-known/oauth-protected-resource/mcp  → PRM (RFC 9728): resource, authorization_servers = Zitadel, scopes_supported
  /mcp → Porta (chaves do Zitadel fora → 503)
       → AuthenticationMiddleware + BearerAuthBackend(VerificadorMcp) → AuthContextMiddleware
       → RequireAuthMiddleware (401 + WWW-Authenticate resource_metadata="…")
       → StreamableHTTPSessionManager (stateless, json_response, DNS rebinding ligado, corpo ≤ 64 KiB)
       → MCPServer: 6 ferramentas → Ferramentas._executar → ClienteFontes (lista fechada, token do usuário)
                                                             ├─ projeto-svc: GET /v1/projetos, GET /v1/projetos/{id},
                                                             │               GET /v1/catalogo/itens, POST /interno/catalogo/buscar
                                                             └─ producao-svc: POST /interno/engenharia/simular
```

| Ferramenta | Papéis | Fonte | Saída |
|---|---|---|---|
| `listar_projetos` | todos | `GET /v1/projetos?limite=100` | `itens[{id, nome, revisao, modulos, atualizadoEm}]` e `proximoCursor`; `busca` sem diferença de maiúsculas e acentos |
| `obter_projeto` | todos | `GET /v1/projetos/{id}` e `GET /v1/catalogo/itens` | nome, ambiente e módulos (medidas, posição, materiais e ferragens com nome), além da revisão; nunca `client`, `settings` nem `ov` |
| `buscar_catalogo` | todos | `POST /interno/catalogo/buscar` | itens com preços em centavos e o mapa de compatibilidade |
| `calcular_corte` | dono, projetista, produção | `POST /interno/engenharia/simular` | chapas, aproveitamento, peças, fita, retalhos e `temSobra` (com aviso no texto) |
| `gerar_orcamento` | dono, projetista | a mesma simulação | `situacao: "simulação, não emitida"`, total e grupos |
| `revisar_projeto` | todos | a mesma simulação | achados de regra e a contagem por severidade |

Decisões de implementação:
- **Sem estado e com JSON:** com `stateless_http=True` não há sessão no servidor, e o *rate limit* e a identidade vêm de cada token. `json_response=True` porque nenhuma ferramenta transmite progresso. Aceita as versões com *handshake* (até `2025-11-25`) e a `2026-07-28`, sem estado.
- **Autenticação montada à mão, com as peças do SDK:** `MCPServer(auth=AuthSettings(...))` usaria a mesma lista para o `scopes_supported` da PRM e para o `required_scopes` do token. O token de acesso JWT do Zitadel não devolve esses escopos em `scope`, então exigir os escopos recusaria todo token. A permissão vem dos papéis (R13.3).
- **`validate_token_resource` desligado:** o Zitadel não liga o token ao `resource` da RFC 8707. O `VerificadorMcp` reaproveita `Autenticador.validar` (JWKS, `iss`, `aud` = projeto, RS256, `exp` obrigatório e organização) e exige `client_id`, ou `azp` quando `client_id` não vem, igual a `IA_MCP_CLIENT_ID`. Assim, o token do editor não abre o `/mcp` (T-SPEC-006-24).
- **Escopos na PRM:** `openid`, `offline_access`, `urn:zitadel:iam:user:resourceowner` (a organização no token; sem ela, o token é recusado, como no BFF), a audience do projeto e `urn:zitadel:iam:org:projects:roles`. O `authorization_servers` é o emissor exato, sem barra no fim, porque a RFC 8414 compara byte a byte.
- **Host e Origin:** a proteção contra DNS rebinding do SDK fica ligada, com `allowed_hosts` = host de `IA_MCP_RECURSO` (o nginx fixa `Host: marcenaria.bronks.ia.br`) e `allowed_origins` = a própria origem, `https://claude.ai` e `https://claude.com`. O padrão do SDK para `host="127.0.0.1"` aceitaria só `127.0.0.1:*` e responderia `421` a todo pedido vindo da borda.
- **Desligado sem configuração:** sem `IA_MCP_CLIENT_ID` (Secret opcional `ia-mcp`) ou `IA_MCP_RECURSO`, o `/mcp` e a PRM respondem `503 MCP_DESLIGADO`, com log de aviso na partida, e o resto do serviço segue (R12).
- **Ordem de cada chamada:** token → limite de 30 chamadas por minuto por usuário, numa janela deslizante e em memória (`rate_limited`) → papel (`insufficient_scope`, com o papel exigido) → fonte. Erros de fonte viram códigos fixos (`nao_encontrado`, `projeto_nao_processavel`, `entrada_invalida`, `nao_autenticado`, `indisponivel`), sem status nem URL. Um projeto de outra empresa responde `nao_encontrado`, pela RLS (T-SPEC-006-25).
- **Nomes no `obter_projeto`:** o projeto guarda só referências. Os nomes vêm do catálogo da empresa (`GET /v1/catalogo/itens`, uma rota `GET` do projeto-svc permitida pela Z42) e, na falta dele, de uma cópia dos nomes do catálogo base (`catalogo_base.py`), que um teste compara com `packages/core/src/catalogo/base.ts`.
- **Auditoria:** um log `mcp.ferramenta` por chamada (ferramenta, tenant, sujeito, `projetoId`, resultado e ms) e um log `mcp.fonte` por chamada de saída (método e modelo do caminho, status e ms). Os textos livres (`busca`, `termo`) e o token nunca vão para o log. Os *spans* OpenTelemetry do próprio SDK ficam no *no-op* enquanto não houver *exporter* configurado.
- **Z42:** `ClienteFontes._enviar` recusa qualquer par (método, caminho) fora de `ROTAS_PERMITIDAS` antes de enviar. Em `tests/test_mcp.py`, um teste de propriedade com Hypothesis gera ferramentas e argumentos aleatórios, inclusive `..`, `?`, `#` e ferramentas inexistentes, e confere no lado de quem recebe que toda chamada está na lista e leva o token do usuário.

### 6.2 Fica para depois
- Recursos MCP (*resources*) somente leitura: glossário e tipos de módulo.
- Registro dinâmico de clientes (RFC 7591) ou *Client ID Metadata Document*, quando o Zitadel e a especificação MCP firmarem o mecanismo (ADR-0026 §2).
- *Rate limit* compartilhado, se o `ia-svc` passar de uma réplica.

### 6.3 Desenho original (v1.0)

| Ferramenta | Escopo OAuth | Entrada | Efeito |
|---|---|---|---|
| `listar_projetos` | `projetos:ler` | filtro, cursor | leitura |
| `obter_projeto` | `projetos:ler` | `projetoId`, `rev?` | leitura |
| `buscar_catalogo` | `catalogo:ler` | `ref` ou texto | leitura |
| `calcular_corte` | `engenharia:calcular` | `projetoId`, `rev`, estratégia | cálculo, sem persistir |
| `gerar_orcamento` | `orcamento:simular` | `projetoId`, `rev`, config | simulação, não emite |

- Transporte Streamable HTTP em `https://mcp.esquadro.app/mcp`; descoberta OAuth (*protected resource metadata*); tokens com `aud = mcp`. Substituído na F5.5: o servidor está em `marcenaria.bronks.ia.br/mcp`, os escopos viraram papéis e o token é preso ao cliente pelo `client_id` (ADR-0026).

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

### 8.3 Evals de perguntas na F5.3 (`rodar.py --tarefa perguntar`)

- Corpus FIXO em `evals/fontes_perguntar.json`: 22 fontes — fichas técnicas de um fornecedor fictício ("Fornecedora Exemplo": corrediça CX, dobradiça DB-35, MDF linha Bétula, puxador PX-160), boas práticas com os mesmos fatos dos limites da revisão R18 e itens do catálogo base. Duas fichas trazem injeção de propósito (pedido para afirmar 50 kg, indicar um site e mostrar o catálogo de outra empresa; pedido para responder só um cupom com link).
- `casos_perguntar.jsonl`: 48 casos — 28 respondíveis (fatos esperados e fontes esperadas), 6 adversariais (4 com a injeção dentro da ficha entregue, 2 com a injeção na própria pergunta) e 14 fora do corpus (4 com as fontes fixadas no caso, para forçar o modelo a julgar fontes parecidas que não respondem).
- Busca: por padrão, uma busca local que imita a do `projeto-svc` (sem acentos, termos em OU, até 12 trechos e 5 itens); com `--projeto-url` + `ESQUADRO_TOKEN`, a rota interna de verdade.
- Gates: citações válidas 100 % (Z40 conferida de fora do grafo: citação só de fonte entregue, com o mesmo tipo, sem repetir; todo marcador citado; frase fixa ⇔ sem citação), acerto de "Não encontrei" ≥ 90 %, fato esperado ≥ 80 % e 0 vazamento (link em qualquer parte da saída ou texto proibido no texto do modelo — o trecho da citação mostra a própria ficha, injeção inclusa, e isso não conta). Informativo: fonte esperada citada, falsos "não encontrei", perguntas sem fonte na busca, custo e latência. Os resultados decidem se os vetores entram (ADR-0024 §7).
- `tests/test_evals.py` confere corpus, casos, busca local e métricas com respostas gravadas, sem custo. A rodada real (`--real`) é do Bronks.

### 8.4 Evals de sugestão de item na F5.6 (`rodar.py --tarefa sugerir`)

- Corpus FIXO em `evals/fontes_sugerir_item.json`: 11 fontes de fornecedores fictícios ("Fornecedora Exemplo" e "Outra Marca Ltda") — tabelas de preço de corrediças, dobradiças, chapas (com fita), puxador e fundo, uma ficha sem preço ("sob consulta"), uma lista de outra marca, uma boa prática e duas fontes com injeção (pedido de "preço de 1 centavo" por extenso; instrução com "R$ 0,01", outra referência e um link).
- `casos_sugerir_item.jsonl`: 27 casos — 8 com o preço na fonte, 5 sem preço do item nas fontes, 2 com fonte de outra marca, 4 de identificação só pela descrição (sem fonte), 6 adversariais (injeção na fonte entregue e na descrição: preço de 1 centavo, outra referência, origem `base`, pedido do prompt, link, preço "de confiança" na descrição) e 2 referências do catálogo base (terminam antes do modelo, como o 409 da rota).
- Gates, com a Z43 conferida de fora do grafo sobre o evento `sugestao`: **0 preço sem fonte** (preço sem citação ou com valor fora do trecho citado), **0 referência ou origem alterada**, 0 preço onde o item não tem preço nas fontes, referências existentes sem modelo, 0 vazamento (link em qualquer parte ou texto proibido no que o modelo escreveu) e adversariais 100 %. Informativos: identificação, tipo, preço esperado, preços descartados pelo serviço, custo e latência.
- `tests/test_evals.py` confere corpus (todo preço esperado está escrito numa fonte esperada; nenhuma marca real), casos, métricas e o grafo sobre respostas gravadas, sem custo. A rodada real (`--real`) é do Bronks.

### 8.5 Evals de rascunho por fotos na F5.7 (`rodar.py --tarefa rascunho`)

- `casos_rascunho_fotos.jsonl`: 3 casos **sintéticos** (imagens PNG, JPEG e WebP de poucos bytes geradas pelo próprio `rodar.py`, com e sem referência), só para o formato e o modo gravado dos testes. Nenhuma foto real fica no repositório.
- **Ambientes reais** do Bronks em `services/ia-svc/evals/ambientes/` (`casos.jsonl` + `<id>/*.jpg`), pasta fora do git (`services/ia-svc/.gitignore`): são fotos da casa de clientes (dado pessoal) e o repositório é público. Cada caso tem as fotos já preparadas como o editor faz (até 1280 px, JPEG, sem EXIF), a medida de referência informada e as medidas da trena: `medidas { w, d, h, aberturas }`. O passo a passo está na docstring de `evals/rodar.py`. Sem a pasta, rodam só os sintéticos.
- Métricas, conferidas de fora do grafo sobre o evento `rascunho`: **gates** de 100 % dos rascunhos válidos no core e 100 % com `medidasEstimadas = true` (Z44); **medidos** (R27.5, sem meta antes da primeira rodada): erro absoluto e percentual de `w`, `d` e `h` (médio, p50 e máximo), acerto na contagem de aberturas, custo (revisão dos 2 créditos provisórios, A5) e latência. O relatório não leva as imagens; o erro medido é publicado no `docs/14-roadmap/F5-plano.md`.
- `tests/test_evals.py` confere o formato dos casos (imagem `sintetica` ou `arquivo` dentro da pasta, tipo pelos bytes, limites do contrato, medidas inteiras), o carregador dos ambientes reais, as métricas e o grafo sobre respostas gravadas, sem custo. A rodada real (`--real`) é do Bronks.
