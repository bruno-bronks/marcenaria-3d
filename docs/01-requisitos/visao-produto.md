# Visão do produto — Esquadro 3D

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 01 — Requisitos |
| Entradas | [esquadro.html](../../esquadro.html), [ROTEIRO.md](../../ROTEIRO.md) |
| Saídas | [requisitos-funcionais.md](requisitos-funcionais.md), [requisitos-nao-funcionais.md](requisitos-nao-funcionais.md) |
| Critério de saída | Personas, objetivos e métricas de sucesso validados com pelo menos 3 marceneiros reais |

## 1. Problema

Marcenarias de pequeno e médio porte no Brasil projetam, orçam e produzem móveis planejados com ferramentas desconectadas: um software de desenho, uma planilha de custos, outra de corte e o WhatsApp para fechar com o cliente. O resultado é:

- **Orçamento lento** (dias) e frequentemente errado — esquecem ferragem, fita ou perda de chapa.
- **Desperdício de chapa** por plano de corte manual (aproveitamento típico de 65–75 %).
- **Retrabalho na produção** por medida errada entre o projeto e a lista de corte.
- **Preços de fornecedor desatualizados**, porque a tabela é copiada à mão.

## 2. Proposta de valor

> Do desenho ao corte em um só lugar: o marceneiro monta o ambiente em 3D, e o sistema gera **peças, ferragens, plano de corte otimizado, orçamento, proposta, DXF para CNC e etiquetas** — sempre consistentes entre si, porque saem do mesmo modelo paramétrico.

O protótipo `esquadro.html` já prova a cadeia inteira num único arquivo. Este conjunto de specs leva o protótipo a um **SaaS multiempresa**, seguro, observável e evolutivo.

## 3. Personas

| Persona | Contexto | Objetivo principal | Dor atual |
|---|---|---|---|
| **Marceneiro-dono** (Seu Carlos, 48) | Oficina com 3–8 funcionários, CNC ou seccionadora | Fechar mais orçamentos com margem certa | Passa a noite orçando; erra custo |
| **Projetista** (Ana, 29) | Escritório da marcenaria ou freelancer | Projetar rápido e entregar para a produção sem ambiguidade | Retrabalha medidas entre software 3D e planilha |
| **Operador de produção** (Jorge, 35) | Chão de fábrica | Cortar e identificar peças sem erro | Lista de corte ilegível, peça trocada |
| **Cliente final** (Marina, 38) | Reformando a cozinha | Ver o móvel e entender o preço | Proposta em PDF genérico, sem visualização |
| **Fornecedor / distribuidor** | Revenda de chapas e ferragens | Ter seus itens e preços dentro do software | Sem canal digital com as marcenarias |
| **Agente de IA externo** | Assistente do usuário (Claude, etc.) via MCP | Consultar catálogo, calcular corte e orçamento | Não existe interface programática |

## 4. Objetivos e métricas de sucesso (12 meses)

| Objetivo | Métrica | Linha de base | Meta |
|---|---|---|---|
| Orçar mais rápido | Tempo mediano entre criar projeto e enviar proposta | ~2 dias (entrevistas) | < 2 horas |
| Reduzir desperdício | Aproveitamento médio de chapa | 70 % | ≥ 82 % |
| Precisão de custo | Desvio entre custo orçado e custo real de compra | ±15 % | ±5 % |
| Conversão | Propostas aprovadas ÷ enviadas | não medido | ≥ 35 % |
| Adoção | Empresas pagantes ativas | 0 | 150 |
| Confiabilidade | Disponibilidade mensal | — | ≥ 99,5 % |

## 5. Escopo

**Dentro (v1):** projeto 3D paramétrico, peças, ferragens, corte, orçamento, proposta PDF, CSV, DXF, etiquetas, catálogo por empresa com importação e conectores de fornecedor no servidor, IA de geração e revisão, multiusuário, planos de assinatura, operação offline com sincronização.

**Fora (v1):** ERP completo (estoque, financeiro, fiscal/NF-e), renderização fotorrealista, app nativo, integração direta com máquinas CNC (só arquivos), marketplace de fornecedores.

## 6. Restrições

- Infraestrutura: **VPS Hostinger** (KVM), Kubernetes leve (k3s). Orçamento de infraestrutura inicial ≤ R$ 300/mês.
- Equipe pequena (1–3 pessoas) → automação máxima; nada que exija operação manual diária.
- Stack: **TypeScript** (front, BFF, serviços de domínio) + **Python** (serviço de IA).
- LGPD: dados de clientes finais (nome, telefone, endereço) são dados pessoais.
- Compatibilidade: projetos salvos no protótipo (`localStorage`, chaves `esquadro:v1:*`) devem ser importáveis.

## 7. Riscos identificados no protótipo

| ID | Risco | Evidência no código | Tratamento |
|---|---|---|---|
| RSK-01 | Chaves de API de fornecedor expostas | `fetchConnector` envia `c.key` do navegador | RF-043, RNF-006 |
| RSK-02 | IA dependente do ambiente claude.ai | `claude.use("sample")` | RF-060, ADR-0011 |
| RSK-03 | Perda de dados | Persistência só em `localStorage` | RF-006, RNF-005 |
| RSK-04 | Lógica de domínio acoplada ao DOM | Arquivo único de 126 KB | ADR-0005, Fase 0 do roadmap |
| RSK-05 | Dependências por CDN sem versão travada/integridade | Three.js r128, qrcodejs via CDN | RNF-016 |
| RSK-06 | Ponto único de falha (uma VPS) | Restrição de custo | RNF-004/005, plano de DR |
