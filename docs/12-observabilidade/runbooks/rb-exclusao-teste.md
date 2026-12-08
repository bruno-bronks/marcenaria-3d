# Runbook — exclusão da conta de teste nunca paga (rb-exclusao-teste)

| Campo | Valor |
|---|---|
| Requisitos | SPEC-007 R9a, R11, R11a, R11b (v1.6.1); Z47, Z49; [ADR-0032](../../04-arquitetura/adr/ADR-0032-email-de-aviso-antes-da-exclusao.md); [ADR-0031](../../04-arquitetura/adr/ADR-0031-planos-bronze-prata-ouro-e-exclusao-do-teste.md) |
| Serviços | `projeto-svc` (rotina, migrações 15 e 16), `cadastro-svc` (rotas internas: remoção da organização no Zitadel e e-mail de aviso pelo Brevo) |
| Estado padrão | **Desligada** (`EXCLUSAO_TESTE_HABILITADA: "false"`) |
| Quem executa os comandos na VPS | O dono da VPS (Bronks). Nenhum comando abaixo mostra o segredo na tela. |

A exclusão é irreversível. Os dados só voltam do backup do Postgres, enquanto a retenção dele durar.

## 1. Pré-requisitos (todos, antes de ligar)
1. **Termos de Uso v2026-12 aprovados pelo Bronks e publicados** (F8.3). O `VERSAO_TERMOS` do `cadastro-svc` também precisa estar atualizado.
2. **Cobrança aberta:** `COBRANCA_HABILITADA: "true"` no `projeto-svc`, com o primeiro pagamento real testado. Ninguém pode ser apagado sem ter tido como pagar.
3. Imagens com a F8.2 e a F8.4 implantadas (`projeto-svc` com as migrações 15 e 16, e `cadastro-svc` com as rotas `/interno/organizacoes/{id}` e `/interno/avisos`).
   - Implante o `cadastro-svc` antes do `projeto-svc`, ou junto.
4. Secret `cadastro-interno` criado (seção 2) e os dois pods reiniciados depois disso. Secret `cadastro-brevo` criado e testado (seção 8): sem ele, nenhum aviso sai e nenhuma conta é excluída.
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

## 4. Antes de ligar: quem está sujeito à exclusão agora
Na VPS, como superusuário do Postgres. Só contagem, sem dados pessoais. Quem ainda não recebeu o `exclusao_24h` é avisado primeiro e só pode ser apagado cerca de 24 h depois (Z49):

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
| `aviso.pendente` a cada volta | O e-mail não foi aceito; a conta não é excluída | Ver o código no campo `erro` (seção 8) |
| `conta.exclusao_falhou` com "fora da lista" | Tabela nova com `tenant_id` sem entrar na função de exclusão | Nada foi apagado. Criar uma migração que atualize a função e a semente de `exclusao-teste.test.ts` |
| Pod do projeto-svc não sobe | Chave ligada sem algum pré-requisito | A mensagem de erro diz qual falta |

## 6. Pagamento que chegou depois da exclusão (estorno)
A rotina pula empresas com pagamento em confirmação e adia quem pediu um link nas últimas 24 h. Mesmo assim, se um webhook chegar depois da exclusão, ele é ignorado, porque a cobrança não existe mais. Para localizar o `order_nsu` e estornar no app da InfinitePay:

```bash
sudo -u postgres psql -d esquadro -c "SELECT tenant_id, organizacao, excluida_em, cobrancas FROM assinatura.exclusoes_conta
  WHERE '<order_nsu>' = ANY(cobrancas::text[])"
```

## 7. Desligar
- **Normal (GitOps):** `EXCLUSAO_TESTE_HABILITADA: "false"` nos values do `projeto-svc`, commit e push. O Argo reimplanta e a rotina não sobe mais. A marca das contas continua gravada: se a exclusão for religada depois, as contas vencidas que já tinham recebido o `exclusao_24h` há mais de 24 h serão apagadas na primeira volta; as outras recebem o e-mail antes.
- **Emergência, sem esperar deploy:** tirar da aplicação a permissão de chamar a função. A rotina passa a registrar `conta.exclusao_falhou` e nada é apagado.

  ```bash
  sudo -u postgres psql -d esquadro -c "REVOKE EXECUTE ON FUNCTION assinatura.excluir_conta_de_teste(uuid, text, boolean) FROM esquadro_app"
  # para voltar:
  sudo -u postgres psql -d esquadro -c "GRANT EXECUTE ON FUNCTION assinatura.excluir_conta_de_teste(uuid, text, boolean) TO esquadro_app"
  ```
- A rota interna do `cadastro-svc` deixa de funcionar quando o Secret é apagado e o pod reiniciado.

## 8. E-mails de aviso (F8.4)
A rotina manda dois e-mails aos donos: `teste_acabando` (do 5º dia ao fim do teste) e `exclusao_24h` (a partir do fim do teste). Os avisos só rodam com `EXCLUSAO_TESTE_HABILITADA: "true"`, mas a chave pode ser criada antes.

### 8.1 Criar a chave no Brevo
1. No painel do Brevo: **SMTP e API → Chaves de API → Gerar uma nova chave**. Nome sugerido: `esquadro-avisos`. É a chave de **API** (começa com `xkeysib-`), não a de SMTP que o Zitadel usa (`xsmtpsib-`).
2. Deixe a chave copiada só até a etapa 8.2. Não a cole em chat, arquivo ou linha de comando.
3. Em **Segurança → IPs autorizados**: se o bloqueio por IP estiver ligado, inclua o IP da VPS (`2.25.140.67`). Sem isso, o Brevo responde 401.
4. Confira que o rastreamento de cliques e aberturas está desligado para e-mails transacionais, para o link do e-mail ir direto ao app.

### 8.2 Criar o Secret (dono da VPS)
Entre na VPS por SSH (sessão interativa, como root) e cole o bloco inteiro. Ele pede a chave sem mostrá-la. A chave não aparece na tela, no histórico, em arquivo nem na lista de processos. Rodar de novo troca a chave.

```bash
(
  read -rsp "Cole a chave de API do Brevo e tecle Enter (ela nao aparece): " CHAVE </dev/tty; echo
  case "$CHAVE" in
    xkeysib-*) ;;
    *) echo "ERRO: nao parece uma chave de API do Brevo (xkeysib-...). Nada foi feito."; exit 1 ;;
  esac
  k3s kubectl -n esquadro delete secret cadastro-brevo --ignore-not-found >/dev/null
  printf %s "$CHAVE" | tr -d '[:space:]' \
    | k3s kubectl -n esquadro create secret generic cadastro-brevo --from-file=API_KEY=/dev/stdin >/dev/null \
    && echo "OK: Secret esquadro/cadastro-brevo criado" || { echo "ERRO: Secret nao criado"; exit 1; }
  k3s kubectl -n esquadro rollout restart deploy/cadastro-svc >/dev/null
  k3s kubectl -n esquadro rollout status deploy/cadastro-svc --timeout=300s
)
```

Depois, limpe a área de transferência do computador.

### 8.3 Conferir
```bash
# Deve mostrar "avisosPorEmail":true. Se mostrar false, o Secret não existe ou a chave está malformada:
k3s kubectl -n esquadro logs deploy/cadastro-svc | grep '"cadastro-svc pronto"'
# Com a exclusão ligada, o que saiu e o que está pendente:
k3s kubectl -n esquadro logs deploy/projeto-svc --since=30m | grep '"aviso\.'
k3s kubectl -n esquadro logs deploy/cadastro-svc --since=30m | grep '"aviso\.'
# Registro (sem endereços):
sudo -u postgres psql -d esquadro -c "SELECT tenant_id, tipo, aceito_em, anunciada_para FROM assinatura.aviso_exclusao ORDER BY aceito_em DESC LIMIT 20"
```

| Código em `aviso.pendente` | Causa | O que fazer |
|---|---|---|
| `503 AVISO_NAO_CONFIGURADO` | Secret `cadastro-brevo` ausente ou pod não reiniciado | Seção 8.2 |
| `503 AVISO_PROVEDOR_INDISPONIVEL` | O Brevo recusou ou não respondeu | Ver `aviso.envio_falhou` no `cadastro-svc`. Status 401: chave errada ou IP não autorizado. 400: remetente não verificado ou endereço inválido. 402 ou 429: limite da conta. 0: rede |
| `503 SERVICO_INDISPONIVEL` | Zitadel fora ou segredo interno ausente | Ver o Zitadel e a seção 2 |
| `409 AVISO_SEM_DESTINATARIO` | A empresa não tem dono ativo (bloqueado ou convite não aceito) | Não será excluída sozinha. Resolver no console do Zitadel |
| `401` | Segredo interno diferente nos dois pods | Reiniciar os dois pods |
| `404` | `cadastro-svc` sem a F8.4 | Implantar a imagem nova |

### 8.4 E-mail de teste
Só com uma empresa de teste **sua**, cujo único dono seja um e-mail seu. O comando manda o e-mail de verdade aos donos da organização informada, mas não registra nada: não conta para Z49 e não exclui ninguém. O segredo é lido dentro do pod e não aparece. Troque `<ID_DA_ORGANIZACAO>` pelo id da sua empresa de teste (console do Zitadel) e confira duas vezes.

```bash
k3s kubectl -n esquadro exec deploy/cadastro-svc -- /nodejs/bin/node -e '
const t = Date.now() + 86400000, iso = (x) => new Date(x).toISOString();
fetch("http://127.0.0.1:8080/interno/avisos", { method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer " + process.env.CADASTRO_INTERNO_SEGREDO },
  body: JSON.stringify({ organizacao: process.argv[1], tipo: "teste_acabando", fimTeste: iso(t), exclusaoEm: iso(t + 86400000) }),
}).then(async (r) => console.log(r.status, await r.text()))' '<ID_DA_ORGANIZACAO>'
```

`204` quer dizer aceito pelo Brevo; confira a caixa de entrada e o spam. A organização dona do Esquadro responde 403.
