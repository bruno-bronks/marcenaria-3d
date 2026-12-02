# ADR-0025 — Mapa de compatibilidade: camada derivada no core e arestas curadas no esquema `catalogo`

- Status: Aceito
- Data: 2026-12-02
- Refina: [ADR-0010](ADR-0010-rag-graphrag-pgvector.md) (GraphRAG sobre Postgres)
- Requisitos: RF-061, RF-042; SPEC-006 R8, R22–R24; Z41

## Contexto
1. A SPEC-006 R8 pedia um grafo `Item —compatível_com→ Item`, `Ferragem —exige→ Furação`, `Material —tem_fita→ Fita` em Postgres, com Apache AGE opcional.
2. Parte desse grafo já existe implícita no core. A fita é um atributo da chapa (`fita`). A furação de cada ferragem é o que o gerador de peças fura (caneco Ø35, minifix, sistema 32). O comprimento da corrediça sai da profundidade (`slideL`).
3. O que o core não sabe é dado de fabricante e da oficina: qual dobradiça aceita qual espessura de porta, em quais comprimentos uma corrediça existe, o que substitui o quê, o que não combina. Esses dados não podem ser inventados para marcas reais.
4. A revisão determinística (R18) roda no editor, no `producao-svc` e, por ele, na IA. O mapa precisa estar nos três lugares com a mesma regra.

## Opções consideradas
1. Apache AGE (Cypher) no Postgres do host, com grafo genérico de nós e arestas.
2. **Tabela de arestas tipadas no esquema `catalogo` do `projeto-svc`, com a camada derivada e todas as regras de uso como funções puras do core.**

## Decisão
Opção 2.
1. **Camada derivada:** não é gravada. O core calcula `tem_fita` e `exige_furacao` do catálogo efetivo e das regras do gerador, então nunca diverge do que vai para a produção.
2. **Camada curada:** `catalogo.compatibilidade` (migração 11), com `id`, `tenant_id`, `tipo`, `de`, `para`, `requisito jsonb`, `nota`, `criado_em` e `criado_por`. Tem RLS FORCE com política `TO esquadro_app`, índice único na chave da Z41a e limite de 2000 arestas por empresa, com trava consultiva por empresa, como nas fichas técnicas. Só há três tipos, `substitui`, `incompativel_com` e `exige`. "Compatível" é expresso por `substitui` e `exige`: não há aresta positiva genérica sem um uso que a leia.
3. **Validação única:** `validarAresta(aresta, catalogo)` fica no core e é usada pelo `projeto-svc` (gravação) e pelo editor (formulário). As referências precisam existir no catálogo efetivo **na gravação**. Se o item sair do catálogo depois, a aresta continua gravada e é ignorada nos usos.
4. **Uso:** `revisarProjeto` recebe `compatibilidade` em `OpcoesRevisao`, e `substitutos(...)` é função pura. O editor busca as arestas junto com o catálogo da empresa. O `producao-svc` busca no `projeto-svc` (`GET /v1/catalogo/compatibilidade`, com o token do usuário) junto com os itens. A IA recebe o mapa das referências usadas pela rota interna de revisão, e a busca de perguntas recebe o mesmo mapa no texto da fonte de catálogo.
5. **Sem Cypher nem caminhos longos:** as consultas são de vizinhança de 1 salto, e ler as arestas da empresa inteira (≤ 2000) cabe em memória. Isso dispensa a AGE, que exigiria o dono da VPS.

## Consequências
- (+) Nenhuma extensão nova na VPS, e o mapa vale igual no editor, na produção e na IA.
- (+) Os dados de fabricante vêm de quem conhece a ferragem, a oficina, e não de uma lista inventada.
- (−) Sem dados cadastrados, só a camada derivada e as regras "mesmo tipo" funcionam. O mapa melhora conforme a empresa cadastra.
- (−) A extração automática de arestas a partir das fichas técnicas (F5.3), com revisão humana, fica para depois.

## Confirmação
- `packages/core/test/compatibilidade.prop.test.ts` (Z41a–c) e os casos T-SPEC-006-18…22 em `packages/core/test/revisao.test.ts`.
- `services/projeto-svc/test/compatibilidade.test.ts`: isolamento, limites, duplicata, validação e papéis.
- Evals de revisão da IA com o mapa no contexto (casos novos em `services/ia-svc/evals/casos_revisar_projeto.jsonl`).
