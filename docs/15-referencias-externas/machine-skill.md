# Machine Skill (AirsupHQ) — análise de referência

| Campo | Valor |
|---|---|
| Status | Análise concluída (2026-11-11). Propostas **candidatas**: só viram requisito depois de aprovadas, pelo fluxo (REQUISITOS → SPEC → ADR → contrato → testes) |
| Fonte | [github.com/AirsupHQ/machine-skill](https://github.com/AirsupHQ/machine-skill), commit `e0bd066ac5be` (2026-10-13) |
| Licença | **MIT** (código, kit e exemplos); a música dos filmes vem do FreePD (CC0) |
| Relaciona-se com | RF-004 (cena, vista explodida), RF-010 (peças), RF-061 (IA revisa o projeto), RF-074 (link público), ADR-0017 (sem Chromium na VPS) |

## 1. O que o projeto é
Uma *skill* do Claude Code. A partir de uma linha ("um motor turbofan"), ela gera uma **simulação 3D interativa e fotorrealista** da máquina, num único arquivo HTML, e um **filme de 20 a 30 s** para redes sociais. Tem quatro partes:

1. **`SKILL.md`**: o padrão de qualidade e o fluxo. Pesquisar a máquina real, modelar sólidos fechados em tamanho real, aplicar materiais físicos, escrever um *solver* pequeno com as equações reais, montar os modos (explodir, corte, raio X, "quebrar") e fazer **pelo menos quatro rodadas de crítica** sobre capturas de tela.
2. **`kit/lab-kit.js`** (~96 KB, Three.js 0.170):
   - iluminação de estúdio (*softbox*, sombra de contato, oclusão ambiente, *bloom*);
   - biblioteca de materiais PBR com refletâncias medidas e acabamentos (torneado, escovado, fundido);
   - corte com **faces de seção sólidas** e hachura;
   - explosão por eixo de montagem;
   - rótulos com valores ao vivo e partículas de fluxo;
   - linha do tempo de filme.
3. **`references/solvers.md`**: receitas de *solver* com constantes reais (turbinas, motores, bombas, relógios, máquinas elétricas).
4. **`scripts/`**:
   - `shot.mjs`: capturas para a crítica, com fps, peças e triângulos;
   - `record.mjs`: grava o filme quadro a quadro com Playwright + ffmpeg, com relógio determinístico (`?film=1`);
   - `pinkscan.mjs`: rejeita quadros magenta de GPU travada.

A regra central: **"todo número na tela é calculado, nenhum é digitado"**.

## 2. Por que interessa ao Esquadro
Não é uma ferramenta de marcenaria: as peças são aproximações visuais, e o Esquadro precisa de peças **exatas**, geradas pelo `core`. A contribuição está em **técnicas e método**.

| Contribuição | O que o projeto mostra | Como entra no Esquadro |
|---|---|---|
| **Vídeo da proposta** | Relógio determinístico: o tempo só anda quando o gravador manda, então cada quadro sai completo e o filme é idêntico a cada gravação. Roteiro em "batidas": pede, monta peça por peça, funciona, abre, desmonta. | Um **vídeo curto do móvel se montando** (as peças reais do `core` voando para o lugar, na ordem de montagem), portas abrindo e gavetas correndo, para o marceneiro mandar no **WhatsApp** junto do link de aprovação. |
| **Faces de seção no corte** | Todo sólido é fechado, então o corte mostra **material maciço** com hachura, não uma casca oca. | Corte da cena mostrando a **espessura real da chapa** e a **fita de borda** (C1/C2/L1/L2) como faixa colorida: ajuda o cliente a entender o acabamento e o montador a conferir. |
| **Explosão por eixo de montagem** | Cada peça se afasta no próprio eixo de montagem, das externas para as internas, sem atravessar nada. | A `Cena` já tem vista explodida (RF-004). Falta a **ordem de montagem** como dado (laterais → base → topo → fundo → portas). Isso alimenta o **book técnico do montador** e o vídeo. |
| **Materiais físicos e estúdio** | Metais com refletância medida, acabamentos, sombra suave num fundo "papel". | Melhorar o realismo da proposta: amadeirados com textura em escala real (o padrão do veio na medida da chapa), lacas foscas e brilhantes, vidro e espelho, puxadores metálicos com o metal certo. |
| **Solver: "quebrar" calculado** | A falha é uma consequência calculada pelo modelo, não uma animação. | **Validação estrutural** (ver §3): flecha de prateleira sob carga, carga em corrediça e dobradiça, risco de tombamento de módulo alto. O editor avisa antes, com o número calculado, e a vista mostra a prateleira envergando. |
| **Rodadas de crítica visual** | Pelo menos quatro rodadas, cada uma com vista geral, corte, explodida, dois *closes* de junta e quadros do filme; corrigir tudo o que estiver errado antes de entregar. | Processo para mudanças na `Cena`: roteiro fixo de capturas (Playwright, que o projeto já usa no E2E) e comparação com a referência. |
| **Orçamento de desempenho** | Até ~700 mil triângulos e 200 *meshes*; peças estáticas repetidas são unidas (`merge`); grupos móveis ficam separados. | Metas explícitas para a `Cena` no celular do cliente (link público), medidas em CI. |

## 3. Validação estrutural: a ideia de maior valor técnico
O princípio do projeto ("o número vem de uma equação com constantes reais") aplicado ao que o marceneiro e o cliente temem: **prateleira barriga**, **corrediça que cede** e **armário que tomba**.

- **Flecha de prateleira** (viga biapoiada com carga distribuída): `δ = 5 · q · L⁴ / (384 · E · I)`, com `I = b · t³ / 12`.
  - O módulo de elasticidade `E` sai da **ficha técnica do fabricante** da chapa (MDF, MDP, compensado), cadastrada no catálogo; nada de constante inventada.
  - MDF e MDP **fluem sob carga contínua** (fluência): a flecha de longo prazo é maior que a instantânea e precisa de um fator de fluência documentado.
  - O critério de aceite (por exemplo, L/300 ou um limite em milímetros) é decisão de produto e vai para a SPEC.
- **Corrediças e dobradiças:** a carga nominal do fabricante (do catálogo do fornecedor) contra a carga estimada (gaveta de panelas, porta alta de vidro), com aviso quando passar.
- **Tombamento:** módulo alto e estreito com gavetas abertas; o centro de massa calculado pela geometria das peças (volume × densidade da chapa) contra a base. Regra de projeto: fixação na parede obrigatória acima de uma razão altura/profundidade.

Isso cabe no `packages/core` (puro e determinístico, como o resto do cálculo), é testável por propriedade (fast-check) e combina com o **RF-061** (a IA revisa o projeto): a IA explica, mas o número vem do `core`.

## 4. Limites e cuidados
1. **Sem Chromium na VPS (ADR-0017).** O `record.mjs` grava com Playwright e ffmpeg, o que não cabe na VPS compartilhada. Caminhos possíveis:
   - gravar **no navegador do marceneiro** (canvas → `VideoEncoder`/`MediaRecorder` com o relógio determinístico);
   - ou num serviço de render fora da VPS.

   A decisão vai para um ADR.
2. **CDN bloqueada pela nossa CSP.** O kit carrega o Three.js do jsDelivr; o editor só carrega scripts do próprio domínio (`script-src 'self'`). Qualquer técnica reaproveitada entra **empacotada** no build, e na versão do Three.js do projeto (0.187), não na 0.170 do kit.
3. **Arquivo único em HTML não é o nosso modelo.** O Esquadro é um app (Svelte + `Cena`). Reaproveitam-se técnicas e trechos de código (com o aviso MIT), não o kit inteiro.
4. **Fidelidade:** as peças do kit são aproximações visuais. No Esquadro, a geometria vem **sempre** das peças do `core` (fonte única), para o vídeo e o 3D mostrarem exatamente o que vai ser cortado.

## 5. Propostas candidatas
| ID provisório | Proposta | Prioridade sugerida | Dependências |
|---|---|---|---|
| CAND-MS-01 | **Validação estrutural no core**: flecha de prateleira, carga de corrediça e dobradiça, tombamento; aviso no editor e na revisão por IA | Alta | SPEC-001 (validação), catálogo com módulo de elasticidade e carga nominal, notação Z |
| CAND-MS-02 | **Ordem de montagem como dado** das peças, para a explosão guiada e o book técnico do montador | Média | SPEC-001, SPEC-005 |
| CAND-MS-03 | **Vídeo da proposta** (montagem peça a peça, portas e gavetas), gerado no navegador com relógio determinístico, para o WhatsApp | Média | ADR sobre a gravação (navegador × serviço externo), CAND-MS-02 |
| CAND-MS-04 | **Corte com faces de seção**, mostrando a espessura da chapa e a fita de borda | Baixa | `Cena` |
| CAND-MS-05 | **Materiais e estúdio** na cena da proposta (texturas em escala real, metais, vidro), com orçamento de desempenho medido no celular | Média | `Cena`, desempenho do link público |
| CAND-MS-06 | **Rotina de crítica visual** da `Cena` (capturas fixas no Playwright e comparação) | Baixa | E2E existente |
