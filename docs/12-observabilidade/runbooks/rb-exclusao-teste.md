# Runbook — exclusão da conta de teste nunca paga (rb-exclusao-teste)

| Campo | Valor |
|---|---|
| Requisitos | SPEC-007 R9a, R11, R11a (v1.5.2); Z47; [ADR-0031](../../04-arquitetura/adr/ADR-0031-planos-bronze-prata-ouro-e-exclusao-do-teste.md) |
| Serviços | `projeto-svc` (rotina, migração 15), `cadastro-svc` (rota interna de remoção da organização no Zitadel) |
| Estado padrão | **Desligada** (`EXCLUSAO_TESTE_HABILITADA: "false"`) |
| Quem executa os comandos na VPS | O dono da VPS (Bronks). Nenhum comando abaixo mostra o segredo na tela. |

A exclusão é irreversível. Os dados só voltam do backup do Postgres, enquanto a retenção dele durar.

## 1. Pré-requisitos (todos, antes de ligar)
1. **Termos de Uso v2026-12 aprovados pelo Bronks e publicados** (F8.3). O `VERSAO_TERMOS` do `cadastro-svc` também precisa estar atualizado.
2. **Cobrança aberta:** `COBRANCA_HABILITADA: "true"` no `projeto-svc`, com o primeiro pagamento real testado. Ninguém pode ser apagado sem ter tido como pagar.
3. Imagens com a F8.2 implantadas (`projeto-svc` com a migração 15 e `cadastro-svc` com a rota `/interno/organizacoes/{id}`).
4. Secret `cadastro-interno` criado (seção 2) e os dois pods reiniciados depois disso.
5. Instante de publicação dos Termos escolhido para `TERMOS_EXCLUSAO_DESDE`, em ISO 8601 com fuso (ex.: `2026-12-20T12:00:00-03:00`).
   - Só as assinaturas criadas **a partir** dele recebem a marca. Contas antigas nunca são apagadas por esta regra.
   - Atenção: uma empresa que se cadastrou antes, mas só acessou o app depois desse instante, também recebe a marca. Por isso, escolha um instante posterior ao último cadastro feito com os Termos antigos.

## 2. Secret do segredo compartilhado (dono da VPS)
Cria um segredo aleatório de 64 hexadecimais direto no cluster. O segredo não aparece na tela nem fica em arquivo. Se o Secret já existir, o comando mantém o atual.

```bash
k3s kubectl -n esquadro get secret cadastro-interno >/dev/null 2>&1 \
  && echo "OK: Secret esquadro/cadastro-interno já existe (mantido)" \
  || { openssl rand -hex 32 | tr -d '\n' | k3s kubectl -n esquadro create secret generic cadastro-interno --from-file=SEGREDO=/dev/stdin >/dev/null \
       && echo "OK: Secret esquadro/cadastro-interno criado"; }
# Confere o tamanho sem mostrar o valor (deve dar 64):
k3s kubectl -n esquadro get secret cadastro-interno -o jsonpath='{.data.SEGREDO}' | base64 -d | wc -c
# Os dois serviços leem o Secret na subida:
k3s kubectl -n esquadro rollout restart deploy/cadastro-svc deploy/projeto-svc
```

Onde é referenciado (já no Git, como opcional): `deploy/apps/projeto-svc/values.yaml` e `deploy/apps/cadastro-svc/values.yaml`, em `envDeSecret` → `CADASTRO_INTERNO_SEGREDO` (Secret `cadastro-interno`, chave `SEGREDO`, `opcional: true`). Sem o Secret, os pods sobem: no `cadastro-svc` a rota interna responde 503, e no `projeto-svc` nada muda enquanto a exclusão estiver desligada.

**Trocar o segredo:** apague o Secret (`k3s kubectl -n esquadro delete secret cadastro-interno`), rode o bloco acima de novo e reinicie os dois pods. As remoções pendentes no Zitadel são retomadas na volta seguinte.

## 3. Variáveis (`deploy/apps/projeto-svc/values.yaml`, bloco `env`)
| Variável | Valor para ligar | Observação |
|---|---|---|
| `EXCLUSAO_TESTE_HABILITADA` | `"true"` | Com `"true"` e algum pré-requisito faltando, o serviço **recusa subir** e o Argo mostra o pod em erro |
| `TERMOS_EXCLUSAO_DESDE` | instante com fuso | Hoje fica comentado nos values |
| `EXCLUSAO_TESTE_INTERVALO_MIN` | `"15"` | De 1 a 1440 |
| `CADASTRO_SVC_URL` | `http://cadastro-svc` | Já está nos values |
| `COBRANCA_HABILITADA` | `"true"` | Pré-requisito |

Ligue `TERMOS_EXCLUSAO_DESDE` e `EXCLUSAO_TESTE_HABILITADA` no **mesmo commit**. Antes do push, valide o YAML: procure caracteres de controle e confira que o arquivo continua abrindo.

## 4. Antes de ligar: quem seria apagado agora
Na VPS, como superusuário do Postgres. Só contagem, sem dados pessoais:

```bash
sudo -u postgres psql -d esquadro -Atc "SELECT count(*) FROM assinatura.assinatura
  WHERE excluir_ao_fim_do_teste AND plano_pago IS NULL AND fim_pago IS NULL AND fim_teste + interval '24 hours' <= now()"
```

Na primeira ativação o resultado deve ser 0, porque a marca só existe depois de `TERMOS_EXCLUSAO_DESDE`.

## 5. Conferir a primeira volta
A primeira volta acontece 1 minuto depois da subida do pod. As seguintes, a cada 15 minutos.

```bash
# Configuração lida na subida (habilitada: true, termosNovos: true):
k3s kubectl -n esquadro logs deploy/projeto-svc --since=30m | grep '"exclusao_teste.configuracao"'
# Cada volta: candidatas, excluídas, adiadas, removidas no Zitadel e pendentes:
k3s kubectl -n esquadro logs deploy/projeto-svc --since=30m | grep -E '"exclusao_teste.volta"|"conta\.'
# Remoções feitas pelo cadastro-svc (e recusas de segredo, que não deveriam aparecer):
k3s kubectl -n esquadro logs deploy/cadastro-svc --since=30m | grep -E '"conta\.|"interno.recusado"'
# Registro de auditoria (sem dados pessoais):
sudo -u postgres psql -d esquadro -c "SELECT tenant_id, organizacao, excluida_em, zitadel_pendente, zitadel_removida_em
  FROM assinatura.exclusoes_conta ORDER BY excluida_em DESC LIMIT 20"
```

LogQL no Loki:
- `{namespace="esquadro"} |= "exclusao_teste.volta" | json | line_format "{{.excluidas}} {{.adiadas}} {{.zitadelPendentes}}"`
- `sum(count_over_time({namespace="esquadro"} |= "\"conta.excluida\"" [1d]))`

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| `zitadelPendentes` > 0 por mais de 1 h | Segredo diferente nos dois pods, NetworkPolicy ou Zitadel fora | Ver `conta.organizacao_pendente` (traz o status HTTP). 401: reiniciar os dois pods depois do Secret. 503: ver o Zitadel |
| `conta.exclusao_falhou` com "fora da lista" | Tabela nova com `tenant_id` sem entrar na função de exclusão | Nada foi apagado. Criar uma migração que atualize a função e a semente de `exclusao-teste.test.ts` |
| Pod do projeto-svc não sobe | Chave ligada sem algum pré-requisito | A mensagem de erro diz qual falta |

## 6. Pagamento que chegou depois da exclusão (estorno)
A rotina pula empresas com pagamento em confirmação e adia quem pediu um link nas últimas 24 h. Mesmo assim, se um webhook chegar depois da exclusão, ele é ignorado, porque a cobrança não existe mais. Para localizar o `order_nsu` e estornar no app da InfinitePay:

```bash
sudo -u postgres psql -d esquadro -c "SELECT tenant_id, organizacao, excluida_em, cobrancas FROM assinatura.exclusoes_conta
  WHERE '<order_nsu>' = ANY(cobrancas::text[])"
```

## 7. Desligar
- **Normal (GitOps):** `EXCLUSAO_TESTE_HABILITADA: "false"` nos values do `projeto-svc`, commit e push. O Argo reimplanta e a rotina não sobe mais. A marca das contas continua gravada: se a exclusão for religada depois, as contas vencidas há mais de 24 h serão apagadas na primeira volta.
- **Emergência, sem esperar deploy:** tirar da aplicação a permissão de chamar a função. A rotina passa a registrar `conta.exclusao_falhou` e nada é apagado.

  ```bash
  sudo -u postgres psql -d esquadro -c "REVOKE EXECUTE ON FUNCTION assinatura.excluir_conta_de_teste(uuid, text, boolean) FROM esquadro_app"
  # para voltar:
  sudo -u postgres psql -d esquadro -c "GRANT EXECUTE ON FUNCTION assinatura.excluir_conta_de_teste(uuid, text, boolean) TO esquadro_app"
  ```
- A rota interna do `cadastro-svc` deixa de funcionar quando o Secret é apagado e o pod reiniciado.
