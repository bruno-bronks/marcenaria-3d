# Bounded contexts (DDD estratégico)

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 04 — Arquitetura |
| Entradas | [SPECs](../02-spec-driven/sdd-metodo.md#6-índice-das-specs), [glossário](../00-governanca/glossario.md) |
| Saídas | [servicos.md](../08-microservicos/servicos.md), [C4 nível 2](../05-c4/c2-containers.md) |
| Critério de saída | Cada contexto com tipo de subdomínio, agregados, eventos e relação com os vizinhos |

## 1. Subdomínios

| Contexto | Tipo | Justificativa | Serviço |
|---|---|---|---|
| **Engenharia** (peças, ferragens, corte) | **Núcleo** (*core*) | Diferencial do produto; algoritmo próprio | `engenharia-svc` + `@esquadro/core` |
| **Projeto** (ambiente, módulos, revisões) | Núcleo | Modelo central do usuário; *local-first* | `projeto-svc` |
| **Comercial** (orçamento, proposta, aprovação, planos) | Suporte | Regras próprias, mas comuns ao mercado | `comercial-svc` |
| **Catálogo** (itens, preços, fornecedores) | Suporte | Integrações específicas do setor | `catalogo-svc` |
| **Produção** (CSV, DXF, etiquetas, book, CNC) | Suporte | Formatos do setor | `producao-svc` |
| **IA** (assistente, RAG, MCP) | Suporte (diferenciador) | Acelera, mas não é fonte da verdade | `ia-svc` |
| **Identidade** | Genérico | Comprar/adotar, não construir | Keycloak |
| **Cobrança** | Genérico | Provedor externo via adaptador | dentro do `comercial-svc` |

## 2. Mapa de contextos

```mermaid
flowchart TB
  PJ[Projeto]
  EN[Engenharia]
  CA[Catálogo]
  CO[Comercial]
  PR[Produção]
  IA[IA]
  ID[Identidade]
  FORN[(Fornecedores externos)]
  LLM[(Provedor de LLM)]
  PAG[(Provedor de cobrança / assinatura)]

  PJ -- "Kernel compartilhado: @esquadro/core (tipos Modulo/Peca)" --- EN
  EN -- "Cliente/Fornecedor (U→D): resultado de corte" --> CO
  EN -- "Cliente/Fornecedor (U→D): peças e planos" --> PR
  CA -- "Linguagem publicada (OHS/PL): ItemCatalogo" --> EN
  CA -- "Linguagem publicada: preços" --> CO
  FORN -- "ACL: adaptadores por fornecedor" --> CA
  IA -- "Conformista: usa contratos de Projeto/Engenharia/Catálogo" --> PJ
  LLM -- "ACL: schemas Pydantic" --> IA
  PAG -- "ACL: CobrancaPort / AssinaturaPort" --> CO
  ID -. "Conformista: claims OIDC" .-> PJ
  ID -.-> CO
  ID -.-> CA
  ID -.-> PR
  ID -.-> IA
```

Legenda: **U→D** upstream → downstream; **OHS/PL** Open Host Service com Published Language; **ACL** Anti-Corruption Layer; **Kernel compartilhado** código de domínio comum e versionado.

## 3. Agregados, invariantes e eventos

### Projeto
- **Agregado `Projeto`** (raiz): `Ambiente`, `Modulo[]` (entidades internas), `ConfigComercial` do projeto, `rev`.
- Invariantes: módulos ⊂ invariante `Modulo` (Z); `rev` monotônico; um só escritor por `rev` (concorrência otimista).
- Eventos: `projeto.criado`, `projeto.atualizado` (com `rev` e lista de módulos alterados), `projeto.arquivado`.

### Engenharia
- **Sem estado persistente próprio relevante**: funções puras sobre o projeto. Persiste apenas cache de resultados por `(projetoId, rev, hashConfig)` e retalhos.
- **Agregado `PlanoDeCorte`** (cache imutável) com invariantes Z7–Z14.
- Eventos: `corte.calculado`, `engenharia.validacao.falhou`.

### Catálogo
- **Agregado `ItemCatalogo`** (por tenant + ref) com `PrecoFornecedor[]` histórico.
- **Agregado `Conector`** com estado do circuit breaker e ponteiro para segredo.
- Eventos: `catalogo.item.criado`, `catalogo.preco.alterado`, `catalogo.importacao.concluida`, `conector.falhou`.

### Comercial
- **Agregado `Orcamento`** (versões imutáveis, máquina de status Z20–Z21).
- **Agregado `Assinatura`** (plano do tenant).
- **Agregado `Contrato`**.
- Eventos: `orcamento.emitido`, `orcamento.enviado`, `orcamento.aprovado`, `orcamento.recusado`, `orcamento.expirado`, `contrato.assinado`, `assinatura.alterada`.

### Produção
- **Agregado `OrdemDeProducao`** (criada a partir de `orcamento.aprovado`): arquivos gerados, status de corte/montagem.
- Eventos: `producao.ordem.criada`, `producao.arquivo.gerado`, `producao.peca.cortada` (via leitura de QR).

### IA
- **Agregado `ExecucaoAssistente`** (registro de cada execução: entrada sanitizada, modelo, custo, saída, resultado da validação).
- **Base de conhecimento** (documentos, *chunks*, vetores, grafo).
- Eventos: `ia.proposta.gerada`, `ia.revisao.concluida`.

## 4. Saga principal — da aprovação à produção (coreografada)

```mermaid
sequenceDiagram
  autonumber
  participant CLI as Cliente final
  participant CO as comercial-svc
  participant N as NATS
  participant PR as producao-svc
  participant EN as engenharia-svc
  CLI->>CO: Aprovar (link público)
  CO->>CO: Orcamento v2 → aprovado (tx + outbox)
  CO-->>N: orcamento.aprovado.v1
  N-->>PR: orcamento.aprovado.v1
  PR->>EN: GET plano (projetoId, rev do snapshot)
  EN-->>PR: plano sem sobra
  PR->>PR: Cria OrdemDeProducao (tx + outbox)
  PR-->>N: producao.ordem.criada.v1
  N-->>CO: producao.ordem.criada.v1 (atualiza timeline)
  Note over PR,EN: Se o plano tiver sobra → producao.ordem.bloqueada.v1<br/>e o comercial notifica o projetista (compensação: nenhuma, ação humana)
```
