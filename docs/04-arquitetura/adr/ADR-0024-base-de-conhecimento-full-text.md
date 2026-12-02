# ADR-0024 — Base de conhecimento no `projeto-svc`, busca *full-text* e texto do PDF extraído no navegador

- Status: Aceito
- Data: 2026-12-01
- Refina: [ADR-0010](ADR-0010-rag-graphrag-pgvector.md) (RAG sobre Postgres) e [ADR-0023](ADR-0023-ia-svc-opus-saida-estruturada-creditos.md) §9 (esquema `ia` na F5.3)
- Requisitos: RF-062, RNF-022, RNF-071; SPEC-006 R7, R9, R20, R21; Z40

## Contexto
1. A Anthropic não oferece modelo de *embeddings*, e um modelo local na VPS de 2 núcleos não é viável (F5-plano, A3).
2. O `ia-svc` não tem banco. Um banco ou papel novo no Postgres do host exige o dono da VPS ([ADR-0014](ADR-0014-postgres-nativo-vps.md)). O `projeto-svc` já é um monolito modular com um esquema por módulo (`catalogo`, `comercial`, `assinatura`), papel dono para migrações e papel `esquadro_app` sem `BYPASSRLS`.
3. Ler PDF no servidor significa rodar um *parser* de arquivo não confiável num serviço que guarda os dados de todas as empresas.
4. As fichas técnicas reais dos fornecedores do Bronks ainda não chegaram. As boas práticas precisam existir desde o primeiro dia, sem inventar normas.

## Opções consideradas
1. Esquema `ia` com banco próprio do `ia-svc`, vetores com um provedor de *embeddings* e extração de PDF em Python (`pypdf`).
2. **Esquema `conhecimento` no `projeto-svc`, *full-text* do Postgres e extração de texto no navegador (pdf.js).**

## Decisão
Opção 2.
1. **Onde:** módulo `conhecimento` do `projeto-svc` (migração 10), com `conhecimento.documento` e `conhecimento.trecho` sob RLS por `tenant_id` (FORCE, política `TO esquadro_app`). A tabela `conhecimento.trecho_global` guarda as boas práticas: sem tenant, só leitura para o `esquadro_app`, e escrita só pelo papel dono na sincronização de início.
2. **Busca:** a coluna `busca tsvector` é gerada de `to_tsvector('portuguese', texto_sem_acentos)`, com índice GIN. A pergunta é normalizada da mesma forma (sem acentos, minúsculas, só `[a-z0-9]`, termos de 2 a 40 caracteres, até 24 termos), e os termos entram em OU num `to_tsquery` com parâmetro, o que não abre espaço para injeção de operadores. A ordenação usa `ts_rank_cd`, com até 12 trechos entre os da empresa e os globais. O catálogo efetivo (base do core + itens da empresa) é pontuado em memória pelos mesmos termos e devolve até 5 itens. Sem a extensão `unaccent`: o texto sem acentos é calculado na aplicação.
3. **Extração:** o editor lê o PDF com `pdfjs-dist`, carregado só quando o usuário escolhe um arquivo e rodando no *worker* do pdf.js. O servidor recebe JSON `{ titulo, nomeArquivo, paginas: [{ numero, texto }] }` e valida os limites da R7. Os trechos (até 1200 caracteres, quebrando em parágrafo ou frase) são cortados no servidor, para que a regra seja uma só.
4. **Boas práticas:** os Markdown em `services/projeto-svc/conhecimento/` são copiados para a imagem. No início, o migrador compara o SHA-256 de cada arquivo com o gravado e troca os trechos do arquivo numa transação. Os arquivos contêm só fatos que o projeto já usa: glossário, limites do core e regras da revisão R18.
5. **Rota interna** `POST /interno/conhecimento/buscar` `{ pergunta }` → `{ fontes: [{ id, tipo, titulo, documentoId?, pagina?, ref?, texto }] }`, com o token do usuário, sob `/interno/*` (R17) e NetworkPolicy só para o `ia-svc`.
6. **Resposta:** o `ia-svc` numera as fontes (1..n), o modelo responde com saída estruturada `{ suficiente, texto, citacoes: [{ n }] }`, e o serviço impõe a Z40 antes de devolver.
7. **Vetores:** ficam para depois. Entram (pgvector, pacote instalado pelo dono da VPS, mais um provedor de *embeddings* por API) só se os evals de perguntas mostrarem *recall* abaixo da meta com o *full-text*.

## Consequências
- (+) Nenhum banco, papel ou extensão nova: nada para o dono da VPS fazer.
- (+) Nenhum PDF é aberto no servidor. O pior caso de um PDF malicioso fica na aba de quem o enviou.
- (+) A RLS vale para a busca, e uma empresa nunca recupera trecho de outra (Z40, teste de isolamento).
- (−) O *full-text* não acha sinônimos ("corrediça" × "trilho"). O modelo compensa em parte ao responder, e os evals medem a perda.
- (−) A base de conhecimento passa a morar no `projeto-svc`. Se crescer, o esquema `conhecimento` sai para um serviço próprio, como foi planejado para o `catalogo`.
- (−) PDFs digitalizados (só imagem) não entram até haver OCR.

## Confirmação
- `services/projeto-svc/test/conhecimento.test.ts`: isolamento entre empresas, trechos globais visíveis, limites (422/409) e remoção que apaga os trechos.
- `services/ia-svc/tests/test_perguntar.py`: propriedade da Z40 com Hypothesis.
- `services/ia-svc/evals/casos_perguntar.jsonl`: perguntas com resposta nas fontes, perguntas fora delas (taxa de "Não encontrei" ≥ 90 %) e injeção dentro de uma ficha técnica (0 vazamento).

## Adendo — implementação no `ia-svc` (2026-12-01)
Decisões tomadas ao implementar o §6, sem mudar a decisão principal (detalhes em [ia-agentes.md §4.1](../../08-microservicos/ia-agentes.md)):
1. **Busca antes do débito.** A rota busca as fontes antes de debitar, como a revisão busca os achados de regra. Sem fonte, a resposta sai num fluxo SSE curto (`progresso{buscando}` + `resposta` com `execucaoId: null`), sem débito e sem modelo. Falha da busca vira resposta HTTP (401, 403 ou 503 `SERVICO_INDISPONIVEL`), também sem débito.
2. **Uma chamada, sem reparo.** A pergunta custa 0,2 crédito; saída fora do schema vira `IA_SAIDA_INVALIDA` com estorno, em vez de um ciclo de reparo que custaria mais que a própria pergunta.
3. **Gramática dos marcadores.** Qualquer colchete só com dígitos e separadores é marcador (`[1, 3]`, `[1;3]`, `[2-4]`), reescrito na forma canônica `[1][3]`. Citações = marcadores válidos do texto ∪ citações válidas declaradas, sem renumerar, até 12 (as do texto primeiro). Assim, nada com cara de citação fica no texto sem a sua fonte.
4. **Links fora em toda a resposta** — texto, título, referência e trecho — e também no que vai ao modelo (fontes e pergunta), para que ele não possa copiá-los.
5. **Papel produção.** `pode_perguntar` aceita dono, projetista e produção. Para produção funcionar de ponta a ponta, o `projeto-svc` precisa aceitar esse papel no débito e no estorno do tipo `pergunta` e na busca interna; hoje o débito exige dono ou projetista e devolve 403, que a rota repassa sem chamar o modelo.
6. **Hypothesis** (dev, 6.170.17, travado no `uv.lock`) entra no `ia-svc` para a propriedade da Z40, como pede a seção 7 da especificação formal.
