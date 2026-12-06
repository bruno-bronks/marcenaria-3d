# F6 — Endurecimento e lançamento (plano)

| Campo | Valor |
|---|---|
| Status | F6.1, F6.2 e F6.3 entregues (2026-12-06); pentest, LGPD e assinatura eletrônica dependem do Bronks |
| Requisitos | RNF-001, RNF-004, RNF-010; documentação de usuário e página de status (roadmap F6) |
| Referências | [observabilidade.md](../12-observabilidade/observabilidade.md) (SLOs), [requisitos-nao-funcionais.md](../01-requisitos/requisitos-nao-funcionais.md), [roadmap-fases.md](roadmap-fases.md) |
| Critério de saída (parte técnica) | Carga-alvo (40 usuários simultâneos, 150 empresas) dentro dos SLOs de latência num ambiente com a CPU limitada à da VPS; ajuda publicada em `/ajuda`; página de status pública com sonda de fora da Hostinger |

## 1. Achados ao preparar o plano

| # | Achado | Tratamento |
|---|---|---|
| A1 | Não existe ambiente de *staging*. A VPS tem 2 núcleos compartilhados com outros projetos, e um processo em laço já derrubou o k3s (incidente de CPU). | **Nenhum teste de carga contra a produção.** A carga roda no CI, com os serviços e o Postgres numa máquina do GitHub, com a CPU dos serviços limitada a 2 núcleos (`systemd-run -p CPUQuota=200%`). Na produção, só uma sonda leve (F6.3). |
| A2 | O login real passa pelo Zitadel, que não cabe no ensaio de carga. | Os serviços aceitam o emissor configurado. No ensaio, um emissor de teste (chave gerada na hora, só no CI) assina os tokens das 150 empresas simuladas. O caminho de autorização (papéis, RLS) é o mesmo da produção. |
| A3 | O roteiro previa k6. | k6 (Grafana, AGPL-3.0, usado só como ferramenta no CI, sem distribuição) pela *action* oficial, com limites (`thresholds`) iguais aos SLOs: o job falha se o p95 passar. |
| A4 | As páginas legais já são geradas de Markdown em `docs/legal` para páginas estáticas (`/termos`, `/privacidade`). | A ajuda segue o mesmo caminho: `docs/ajuda/*.md` → `/ajuda` e `/ajuda/<tema>`, com a mesma CSP sem origem externa e link "Ajuda" no editor. |
| A5 | A sonda externa do SLO precisa rodar fora da Hostinger. O repositório é público. | Um *workflow* agendado do GitHub Actions (a cada 5 min) testa o site, a API e a página pública, grava o histórico num ramo próprio (`status`) e publica uma página estática no GitHub Pages. Publicar no Pages exige ligar o Pages no repositório: isso é pedido ao Bronks antes. |

## 2. Incrementos

| Incremento | Entrega | Depende do Bronks? |
|---|---|---|
| F6.1 — Testes de carga | Cenários k6: editor (abrir, salvar e sincronizar projeto), catálogo, orçamento (calcular e emitir), exportação, proposta pública; 40 usuários virtuais por 10 min sobre 150 empresas semeadas; *thresholds* dos SLOs de latência (leitura < 300 ms, escrita < 800 ms, corte < 2 s no p95) e erro < 0,5%; *workflow* manual e semanal; relatório no resumo do job | Não |
| F6.2 — Documentação de usuário | `docs/ajuda/`: primeiros passos, projeto e módulos, catálogo, plano de corte, orçamento e proposta, produção e arquivos para a CNC, equipe e plano, IA, "Ver no meu espaço", "Móvel na foto", perguntas frequentes. Páginas `/ajuda` geradas no build; link no editor | Revisar o texto |
| F6.3 — Página de status | Sonda externa a cada 5 min (site, API pela rota pública da proposta com token que nunca existe, login e conector do Claude; detalhes em [status/README.md](../../status/README.md)); histórico de 90 dias em JSON no ramo `status`; página estática com disponibilidade por dia; aviso por *issue* quando cai | Ligar o GitHub Pages; domínio próprio (`status.`) é opcional |

## 3. Fora desta parte (dependem do Bronks)
- Teste de invasão externo e correções.
- Revisão LGPD com DPA e registro de tratamento; contrato com assinatura eletrônica (RF-073).
- 30 dias de SLO medidos (precisa da observabilidade e da sonda no ar).
