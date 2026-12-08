# F8 — Planos Bronze, Prata e Ouro (plano)

| Campo | Valor |
|---|---|
| Status | Em andamento: F8.1 implantada; F8.2 implantada (exclusão **desligada**); F8.4 implantada; F8.3 aprovada (Termos 2026-12-08), com a cobrança aberta |
| Requisitos | RF-070…RF-074 (SPEC-007 R9–R11, v1.5), SPEC-006 R6 (v1.8) |
| Especificação | [SPEC-007](../02-spec-driven/specs/SPEC-007-identidade-tenancy.md), [SPEC-006](../02-spec-driven/specs/SPEC-006-assistente-ia.md), [ADR-0031](../04-arquitetura/adr/ADR-0031-planos-bronze-prata-ouro-e-exclusao-do-teste.md), Z47, Z48 |
| Critério de saída | Os três planos valem no servidor e na tela; teste de 7 dias do Bronze; conta de teste nunca paga apagada 24 h depois do fim do teste, com avisos antes; contas antigas e pagantes nunca apagadas por essa regra; Termos atualizados e revisados pelo Bronks antes de ligar a exclusão |

## 1. Decisões do Bronks (2026-12-06)

| Assunto | Decisão |
|---|---|
| Planos | **Bronze** R$ 297,00/mês, 1 usuário, 1 consulta de IA/mês, 3 projetos novos/mês. **Prata** R$ 397,00/mês, 2 usuários, 3 consultas, 5 projetos novos/mês. **Ouro** R$ 549,00/mês, 3 usuários, 5 consultas, 10 projetos novos/mês. |
| Anual | 10 mensalidades: Bronze R$ 2.970,00, Prata R$ 3.970,00, Ouro R$ 5.490,00 (parcelável em 12x pela InfinitePay). |
| Consulta de IA | Toda ação de IA vale 1 consulta: gerar layout, revisar, perguntar, sugerir item e rascunho por fotos. |
| Projetos | Limite de projetos **criados no mês** (fuso de Brasília, zera no dia 1), não de projetos ativos. |
| Convites | Só o dono (administrador) convida, como já é hoje (SPEC-007 R23b). O limite de usuários é o do plano. |
| Teste | 7 dias do Bronze, sem cartão. |
| Fim do teste sem pagamento | A conta que **nunca pagou** é apagada por inteiro 24 h depois do fim do teste. |
| Quem já pagou e atrasou | 7 dias de carência; depois, só leitura (nada novo, sem IA). Apagar só com aviso de 30 dias, como hoje. |
| Plano grátis | Deixa de existir. |

## 2. Achados

| # | Achado | Tratamento |
|---|---|---|
| A1 | Os Termos de Uso (versão 2026-11-11) prometem "dados só apagados com aviso de 30 dias" e "14 dias do plano Oficina". | A exclusão em 24 h só vale para contas criadas **depois** da nova versão dos Termos. A assinatura ganha a marca `excluirAoFimDoTeste`, gravada no cadastro. Contas antigas nunca são apagadas por essa regra: ao fim do teste ficam só leitura. |
| A2 | A cobrança ainda não está aberta (`COBRANCA_HABILITADA`), e os planos vêm da configuração do servidor. | Os planos novos entram no core (padrão) e na configuração. A exclusão automática tem chave própria (`EXCLUSAO_TESTE_HABILITADA`, desligada por padrão) e só é ligada depois de o Bronks revisar os Termos **e** a cobrança estar aberta: ninguém pode ser apagado sem ter tido como pagar. |
| A3 | Os serviços não enviam e-mail (ADR-0020 §4); o Zitadel envia pelo Brevo. | Avisos no app a partir do 5º dia do teste e uma faixa fixa nas últimas 24 h, com contagem regressiva e o botão "Assinar". E-mail de aviso: F8.4 (ADR-0032), pelo Brevo. |
| A4 | A conta existe em dois lugares: dados no Postgres (projeto-svc, com RLS por empresa) e organização no Zitadel. | Exclusão em duas etapas, idempotentes: o projeto-svc apaga os dados da empresa numa transação e registra a exclusão (sem dados pessoais); depois o cadastro-svc remove a organização no Zitadel. Uma execução repetida não faz mal (Z47). |
| A5 | Ferramenta de IA no plano: 1 consulta no Bronze. | Sem consulta no mês: `429 IA_LIMITE_PLANO`, como hoje. Só leitura e teste vencido: sem IA. |

## 3. Incrementos

| Incremento | Entrega | Depende do Bronks? |
|---|---|---|
| F8.1 — Planos novos | Core: planos, custo único de IA, situação `expirada`, limite de projetos novos no mês; projeto-svc: limites, migração das assinaturas antigas; web: painel Plano, mensagens e textos "consultas de IA" | Não |
| F8.2 — Exclusão do teste | Marca no cadastro, avisos no app, rotina de exclusão (projeto-svc + cadastro-svc), registro de exclusões, chave desligada por padrão | Ligar a chave depois dos Termos e da cobrança |
| F8.3 — Termos de Uso | Nova versão dos itens 6 e 8 (planos, teste, exclusão em 24 h) | **Revisar e aprovar o texto** (é contrato com o cliente) |
| F8.4 — E-mail antes da exclusão | Dois e-mails aos donos pelo Brevo (R11b, ADR-0032, Z49); sem o aviso aceito, ninguém é excluído | Criar a chave de API do Brevo e o Secret |

## 4. Status da F8.2 (2026-12-07)

| Item | Situação |
|---|---|
| Marca `excluirAoFimDoTeste` + organização na criação (`TERMOS_EXCLUSAO_DESDE`) | Feito (migração 15, gatilho de imutabilidade) |
| Rotina de exclusão (função `SECURITY DEFINER`, trava consultiva, pagamento vence) | Feito; `EXCLUSAO_TESTE_HABILITADA: "false"` nos values |
| Remoção no Zitadel (`cadastro-svc`, rota interna com segredo, NetworkPolicy) | Feito; Secret `cadastro-interno` **ainda não criado** (dono da VPS) |
| Avisos no app (5º dia e últimas 24 h, por papel) e contrato 1.28.0 | Feito |
| Runbook | [rb-exclusao-teste](../12-observabilidade/runbooks/rb-exclusao-teste.md) |
| Ligar | Depende da F8.3 (Termos revisados e publicados) e de `COBRANCA_HABILITADA=true` |
| E-mail de aviso antes da exclusão | F8.4 (seção 5) |

## 5. Status da F8.4 (2026-12-07)

| Item | Situação |
|---|---|
| Registro dos avisos e trava da exclusão (migração 16, Z49) | Feito |
| Envio na rotina do `projeto-svc`; `exclusaoEm` igual à hora do e-mail (contrato 1.28.1) | Feito; só roda com `EXCLUSAO_TESTE_HABILITADA=true` |
| `POST /interno/avisos` no `cadastro-svc` e adaptador do Brevo | Feito |
| Chave de API do Brevo e Secret `cadastro-brevo` | **Pendente (dono da VPS):** [runbook, seção 8](../12-observabilidade/runbooks/rb-exclusao-teste.md) |
