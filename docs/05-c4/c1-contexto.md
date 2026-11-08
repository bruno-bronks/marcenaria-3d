# C4 — Nível 1: Contexto do sistema

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 05 — C4 Model |
| Entradas | [visão do produto](../01-requisitos/visao-produto.md), [visão arquitetural](../04-arquitetura/visao-arquitetural.md) |
| Saídas | [c2-containers.md](c2-containers.md) |
| Critério de saída | Todas as pessoas e sistemas externos com relação e protocolo |

```mermaid
C4Context
  title Esquadro 3D — Contexto do sistema

  Person(marc, "Marceneiro / Projetista", "Projeta, orça e envia propostas")
  Person(prod, "Operador de produção", "Corta, etiqueta e monta")
  Person(cli, "Cliente final", "Visualiza e aprova a proposta")
  Person_Ext(agente, "Agente de IA externo", "Assistente do usuário via MCP")

  System(esq, "Esquadro 3D", "SaaS de projeto 3D paramétrico, plano de corte, orçamento e arquivos de produção para marcenarias")

  System_Ext(forn, "APIs de fornecedores", "Fabricantes e distribuidores de chapas e ferragens")
  System_Ext(llm, "Provedor de LLM", "API Anthropic (Claude)")
  System_Ext(pag, "Cobrança", "Pix e cartão recorrente")
  System_Ext(ass, "Assinatura eletrônica", "Contratos")
  System_Ext(mail, "E-mail / WhatsApp", "Envio de links e notificações")
  System_Ext(cnc, "Software de corte / CNC", "CorteCloud, LeoPlan, CAM da máquina")
  System_Ext(bkp, "Storage S3 externo", "Backups cifrados fora da Hostinger")

  Rel(marc, esq, "Projeta e orça", "HTTPS / navegador")
  Rel(prod, esq, "Baixa CSV, DXF, etiquetas; lê QR", "HTTPS")
  Rel(cli, esq, "Abre link público, aprova", "HTTPS / celular")
  Rel(agente, esq, "Consulta catálogo, simula corte e orçamento", "MCP / OAuth 2.1")
  Rel(esq, forn, "Busca itens e preços", "HTTPS / JSON")
  Rel(esq, llm, "Gera e revisa projetos", "HTTPS")
  Rel(esq, pag, "Assinaturas e webhooks", "HTTPS")
  Rel(esq, ass, "Envia contrato para assinatura", "HTTPS")
  Rel(esq, mail, "Notifica", "SMTP / API")
  Rel(prod, cnc, "Importa arquivos gerados", "arquivo")
  Rel(esq, bkp, "Backups e WAL", "S3 API")
```

## Fronteira e responsabilidades

| Elemento | O Esquadro é responsável por | Não é responsável por |
|---|---|---|
| Fornecedores | Normalizar e versionar preços; proteger credenciais | Disponibilidade e exatidão dos dados do fornecedor |
| LLM | Validar toda saída pelo core, custo e limites | Qualidade do modelo em si |
| CNC | Gerar arquivos corretos e padronizados | Controle da máquina |
| Cobrança / assinatura | Estado da assinatura e do contrato | Processamento financeiro e validade jurídica do provedor |
