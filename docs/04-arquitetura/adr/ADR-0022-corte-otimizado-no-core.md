# ADR-0022 — Corte otimizado no core, calculado no navegador, sem `engenharia-svc`

- Status: Aceito
- Data: 2026-11-14
- Substitui, para o plano de corte: a linha do `engenharia-svc` em [servicos.md](../../08-microservicos/servicos.md), a nota sobre `MultiHeuristica` no [C4 de código](../../05-c4/c4-codigo.md) e a *work queue* `engenharia.corte.*`
- Refina: [SPEC-002](../../02-spec-driven/specs/SPEC-002-plano-de-corte.md) R10, R11, R14–R16 (v1.2)
- Requisitos: RF-025, RNF-001, RNF-002, RNF-013

## Contexto
A arquitetura original previa um `engenharia-svc` com *worker threads* e fila NATS para o corte otimizado, limitado por tempo de parede (1,5 s). Três fatos mudaram o quadro:
1. A VPS é compartilhada ([ADR-0013](ADR-0013-k3s-minimo-vps-compartilhada.md)). Cada serviço novo disputa memória, e o teto do k3s já precisou subir uma vez.
2. O editor já calcula o projeto inteiro num Web Worker com o `@esquadro/core`. O `producao-svc` e a verificação de orçamentos congelados recalculam com o mesmo código ([ADR-0005](ADR-0005-core-compartilhado.md)).
3. Parar por tempo torna o resultado dependente da máquina. O navegador do marceneiro e o servidor dariam planos de corte diferentes, portanto número de chapas e preços diferentes, para o mesmo projeto. A verificação de um orçamento emitido (SPEC-003 R13) passaria a falhar ao acaso.

## Fatores de decisão
- Mesmo plano de corte no editor, no orçamento congelado e nos arquivos de produção (RNF-013).
- Funcionar offline e sem custo de servidor.
- Orçamentos já emitidos continuam conferindo.

## Opções consideradas
1. **`engenharia-svc` com limite de tempo** (original). Resultado não determinístico; mais um contêiner; não funciona offline.
2. **`engenharia-svc` com limite de tentativas.** Determinístico, mas o editor teria que chamar o servidor a cada alteração ou mostrar um corte diferente do que será produzido.
3. **Estratégia otimizada no core, limitada por tentativas, calculada no Web Worker e recalculada igual nos serviços.** Escolhida.

## Decisão
1. `otimizada-v1` é uma `EstrategiaCorte` pura do `@esquadro/core`, com número fixo de tentativas (ordenações × heurísticas × passos de busca local) e gerador pseudoaleatório com semente no hash canônico do grupo. Não usa relógio, `Math.random` nem *threads*.
2. A estratégia é escolhida por projeto em `settings.corte`, que é guardado no orçamento congelado e na ordem de produção. Se o campo estiver ausente, vale `rapida`.
3. **Estratégia publicada nunca muda** (SPEC-002 R15). Uma melhoria vira `otimizada-v2`, e `estrategiaPorNome` mantém as anteriores para sempre.
4. No editor, o Worker calcula a otimizada no mesmo pedido de cálculo, já com *debounce* e descarte de resultados obsoletos. A meta de tempo (RNF-002) é medida no benchmark. Se for estourada, o número de tentativas da **próxima** versão diminui. A `v1` nunca é alterada.
5. O resultado passa pelo validador derivado de Z7–Z14 antes de ser devolvido. Se o validador falhar, devolve a rápida (R11).

## Consequências
- (+) Nenhum contêiner novo. O plano de corte é idêntico no editor, na proposta, no orçamento e na produção.
- (+) Funciona offline, como o resto do editor.
- (−) O esforço de otimização é limitado pelo aparelho mais lento que usa o editor. Uma busca mais pesada (por exemplo, guilhotinável para seccionadora) pode exigir servidor no futuro, com um ADR novo.
- (−) Mexer no algoritmo publicado é proibido. Correção de defeito numa versão publicada exige versão nova e migração explícita dos projetos (não dos orçamentos).

## Confirmação
- Testes de propriedade Z7–Z14, Z32 e Z33 para cada heurística e para `otimizada-v1`.
- T-SPEC-002-09…12, incluindo o projeto sem `settings.corte`, que reproduz a v1.1.
- Teste dourado do resultado de `otimizada-v1` no corpus. Qualquer mudança de saída quebra o teste, o que garante a R15.
- E2E: mesmo plano no Worker do navegador e no `producao-svc`.
