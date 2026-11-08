# Catálogo de padrões de projeto

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 06 — Design Patterns |
| Entradas | [C4 nível 3](../05-c4/c3-componentes.md), [SPECs](../02-spec-driven/sdd-metodo.md#6-índice-das-specs) |
| Saídas | [Contratos](../07-contratos/openapi-guia.md), [microserviços](../08-microservicos/servicos.md) |
| Critério de saída | Cada padrão ligado a um problema concreto de uma SPEC; nenhum padrão "porque sim" |

Regra: **padrão sem problema é custo.** Cada linha abaixo diz qual problema resolve; se o problema sumir, o padrão sai.

## 1. Padrões de domínio e código (GoF e afins)

| Padrão | Onde | Problema que resolve | SPEC |
|---|---|---|---|
| **Strategy** | `EstrategiaCorte` (`MaxRectsBSSF`, `MultiHeuristica`, futura `Guilhotina`) | Trocar algoritmo de corte sem tocar em quem chama; comparar estratégias em benchmark | SPEC-002 R6, R10 |
| **Strategy** | `ExportadorProducao` (CSV, DXF, DXF por peça, CorteCloud, LeoPlan) | Novo formato de máquina = nova classe | SPEC-005 §4 |
| **Composite + Template Method** | `GeradorDePecas` compõe `GeradorParcial` (caixa, gavetas, portas, prateleiras, painel, tampo) | `buildParts` tem ~90 linhas de ramos; separar por parte reduz complexidade cognitiva (RNF-042) e permite novos tipos | SPEC-001 R3–R11 |
| **Factory** | `criarModulo(tipo)` sobre a tabela `TYPES` | Valores padrão centralizados; novo tipo = nova linha de tabela + gerador | SPEC-001 R1 |
| **Specification** | `ValidadorPlano`, `validarModulo`, regras de emissão de orçamento | Regras Z como objetos combináveis e reutilizados em teste e produção | Z7–Z14, SPEC-003 |
| **Value Object** | `Mm`, `Centavos`, `Edges`, `Ref`, `ConfigChapa` | Evitar "obsessão por primitivos" (mm × m, reais × centavos) | Convenções §1 |
| **Memento / Append-only** | Revisões de projeto | Restaurar versões; auditoria | SPEC-001 R17 |
| **Command** | Op-log do editor (`AdicionarModulo`, `AlterarParametro`, `OverridePeca`) | Desfazer/refazer, sincronização offline, replay | SPEC-001 R18 |
| **Observer** | Store do editor → viewer/painéis | Re-render seletivo da cena 3D e painéis | RNF-003 |
| **State** | Máquina de status do orçamento | Transições válidas explícitas (Z20–Z21) | SPEC-003 R13 |
| **Chain of Responsibility** | Busca em cascata: local → conectores → IA | Ordem de fontes configurável, cada elo decide se responde | SPEC-004 R4 |
| **Builder** | `PropostaBuilder` (PDF), `DxfBuilder` | Montar documentos complexos passo a passo, testáveis | SPEC-005 |
| **Flyweight** | Geometrias/materiais compartilhados no Three.js | Reduz memória de GPU com 40+ módulos | RNF-003 |

## 2. Padrões arquiteturais

| Padrão | Onde | Problema | Referência |
|---|---|---|---|
| **Ports & Adapters (Hexagonal)** | Todo serviço | Domínio testável sem banco/rede; trocar fornecedor, LLM, cobrança | Visão arquitetural §2 |
| **Anti-Corruption Layer** | Adaptadores de fornecedor, LLM, cobrança, assinatura | Modelos externos não vazam para o domínio | Bounded contexts §2 |
| **Shared Kernel** | `@esquadro/core` | Mesmo cálculo no navegador e no servidor | ADR-0005 |
| **Repository** | Persistência de agregados (Drizzle / SQLAlchemy) | Isolar SQL; aplicar RLS de forma uniforme | ADR-0003 |
| **Unit of Work** | Transação + outbox | Estado e evento gravados juntos | ADR-0012 |
| **BFF (Backend for Frontend)** | `bff` | Sessão segura sem tokens no navegador; agregação para a UI | ADR-0009 |
| **API Gateway** (funções no BFF + Traefik) | Borda | Rate limit, CORS, cabeçalhos de segurança, roteamento | — |
| **CQRS leve** | Leituras de dashboard e busca de catálogo | Consultas pesadas sem afetar o modelo de escrita | Visão arquitetural §2 |
| **Local-first / Offline-first** | Editor | Trabalhar sem rede na casa do cliente | RF-080 |

## 3. Padrões de integração e resiliência

| Padrão | Onde | Configuração |
|---|---|---|
| **Transactional Outbox** | Todos os serviços que publicam | ADR-0012 |
| **Idempotent Consumer / Inbox** | Todos os consumidores | chave = `event.id` |
| **Saga coreografada** | Aprovação → ordem de produção → contrato | [bounded-contexts §4](../04-arquitetura/bounded-contexts.md#4-saga-principal--da-aprovação-à-produção-coreografada) |
| **Circuit Breaker** | Conectores, LLM, chamadas entre serviços | abre: 5 falhas/60 s; meia-abertura: 30 s |
| **Retry com backoff exponencial + jitter** | Somente operações idempotentes | 2 tentativas, base 200 ms |
| **Timeout** | Toda chamada de rede | padrão 2 s interno, 6 s fornecedor, 60 s LLM (com streaming) |
| **Bulkhead** | Pool de conexões por fornecedor; `worker_threads` do corte | um fornecedor lento não esgota o serviço |
| **Competing Consumers / Work Queue** | Corte otimizado, geração de PDF | NATS work queue |
| **Dead Letter Queue** | Todos os consumidores | após 5 entregas |
| **Idempotency-Key** | `POST` de emissão, aprovação, webhooks | cabeçalho `Idempotency-Key`, retenção 24 h |
| **Cache-Aside** | Catálogo de fornecedor, planos de corte por hash | Valkey; TTL 24 h |
| **Strangler Fig** | Migração do protótipo | Fase 0–2 do roadmap: protótipo continua usável enquanto partes migram |

## 4. Padrões de IA (agentes)

| Padrão | Onde | Problema |
|---|---|---|
| **Gerador–Validador (generator/critic)** | Grafo `gerar_layout` com nó `validar_core` | LLM erra medidas; o core é o crítico determinístico |
| **Roteamento de modelo** | `RoteadorModelo` | Custo × qualidade por tarefa |
| **RAG híbrido + reranking** | `perguntar`, `revisar` | Respostas com fontes |
| **GraphRAG** | Revisão técnica, substitutos | Relações (compatibilidade) que vetores não capturam |
| **Human-in-the-loop** | `interrupt()` antes de aplicar | Nada muda sem o usuário |
| **Tool use / MCP** | Ferramentas internas e servidor MCP | Ações tipadas e auditáveis |
| **Guardrails em camadas** | Entrada, recuperação, saída | Prompt injection, vazamento, saída fora do schema |

## 5. Antipadrões proibidos

- **Banco compartilhado entre serviços** (ler o schema de outro serviço).
- **Chamada síncrona em cadeia** com mais de 2 saltos no caminho do usuário.
- **Lógica de cálculo fora do core** (inclusive no Python e no front fora do core).
- **Segredos no front** (o protótipo faz isso em `fetchConnector` — eliminado).
- **Distributed monolith**: deploy coordenado obrigatório entre serviços. Mudança de contrato segue [versionamento](../07-contratos/versionamento-e-compatibilidade.md).
- **Anemic domain** nos agregados de Comercial (regras de status fora do agregado).
