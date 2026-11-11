# 3D Model Anything (wesbos) — análise de referência

| Campo | Valor |
|---|---|
| Status | Análise concluída (2026-11-11). Propostas **candidatas**: só viram requisito depois de aprovadas, pelo fluxo (REQUISITOS → SPEC → ADR → contrato → testes) |
| Fonte | [github.com/wesbos/3d-model-anything](https://github.com/wesbos/3d-model-anything), commit `31b2dc9da3fb` (2026-10-22) |
| Licença | Código, geometria e a *skill*: **MIT**. Imagens, texturas e medidas da demo (`data/`) e a miniatura: **não** são livres ([ASSETS-LICENSE.md](https://github.com/wesbos/3d-model-anything/blob/main/ASSETS-LICENSE.md)) |
| Relaciona-se com | RF-001 (ambiente), RF-004 (cena 3D), RF-007 (colisão e "fora do ambiente"), RF-060 (IA propõe ambiente), RNF-023 (LGPD) |

## 1. O que o projeto é
Um fluxo para transformar um cômodo real numa cena Three.js editável, em três peças:

1. **App de iPhone/iPad com LiDAR** (Swift, iOS 17+, código no repositório; ainda sem publicação na App Store). Numa mesma sessão de AR, ele grava:
   - o **RoomPlan** da Apple: paredes, portas, janelas, aberturas e caixas dos móveis, com nível de confiança;
   - a **malha LiDAR** (`.ply`);
   - **fotos com pose e intrínsecos** da câmera;
   - **quadros de profundidade** (256 × 192, Float16).

   A exportação é um `.zip` com formato versionado (`house-capture/5` por sessão, `house-project/1` para a casa).
2. **Skill para agente de IA** (`scan-to-threejs`): orienta o agente a usar a geometria como **evidência de medida** e as fotos como **evidência visual**. O agente modela paredes, aberturas e móveis e compara o render com a foto original **pela mesma câmera** (*matched camera*), corrigindo a maior diferença a cada rodada.
3. **Visualizador Three.js**, com vistas casa de bonecas, caminhada, planta, aramado e *knolling*, e com sobreposição foto × modelo.

O próprio autor avisa: *é um fluxo iterativo de reconstrução, não um conversor de um clique para um modelo perfeito*.

## 2. Por que interessa ao Esquadro
O passo mais caro e mais sujeito a erro da marcenaria planejada vem **antes** do projeto: a **medição do ambiente**. Hoje o Esquadro representa o ambiente como uma caixa (`Ambiente { w, d, h, wallR, floor }`), digitada à mão. O ambiente real tem:
- paredes **fora de esquadro** (ironia do nome);
- pé-direito variável e rebaixos de gesso;
- janelas, portas, tomadas e pontos de água que limitam onde o móvel pode ir.

| Contribuição | O que o projeto mostra | Como entra no Esquadro |
|---|---|---|
| **Pré-medição por LiDAR** | O RoomPlan devolve paredes com `transform` 4 × 4 e `dimensions`, aberturas ligadas à parede (`parentIdentifier`), objetos rotulados e `confidence` por elemento. | Importar a medição para o **Ambiente do projeto**: o projetista começa do cômodo real, não de uma caixa genérica. |
| **Paredes como dados** (`WallDef`) | Cada parede é `origin`, `u` (ao longo), `n` (normal para dentro), `length`, `openings`; a convenção `u × up = n` resolve a orientação. | Modelo de dados para evoluir o `Ambiente`: de caixa para **polígono de paredes com aberturas**. Habilita colisão com janela/porta (RF-007) e encaixe de módulo na parede real. |
| **Esquadro da parede** | Paredes com ângulo e comprimento medidos. | Mostrar o **desvio de esquadro** de cada canto e a diferença de largura entre topo e base (impacta o tamponamento e o arremate). |
| **Incerteza registrada, não inventada** | "Registre a incerteza em vez de inventar medidas"; RoomPlan dá caixas, não móveis acabados. | Toda medida importada carrega a **origem** (LiDAR, trena, estimada) e a confiança. Isso conversa com os invariantes da notação Z: nada vai para a produção com medida só estimada. |
| **Foto real × projeto** | Fotos com pose e intrínsecos permitem renderizar o projeto **do mesmo ponto de vista** da foto. | Para a proposta, o cliente vê os móveis **na foto da própria cozinha**: o maior argumento de venda que existe. |
| **Método de revisão visual** | Render pela mesma câmera, lado a lado com a foto; corrigir a maior diferença; repetir. "Build passando não prova fidelidade visual." | Rotina de revisão visual da `Cena` (testes visuais do 3D já previstos na estratégia de TDD). |
| **Desempenho** | Agrupamento, *instancing* e renderização só quando algo muda (*idle rendering*). | A `Cena` já desenha sob demanda (`pedirQuadro`); *instancing* para ferragens e puxadores repetidos é ganho direto em projetos grandes. |

## 3. Limites que precisam ficar claros
1. **A precisão do LiDAR é de centímetros, não de milímetros.** A marcenaria corta em milímetro. A medição por LiDAR é **pré-medição** para orçar e projetar; a **conferência com trena (ou trena laser) continua obrigatória antes da ordem de produção**. Proposta de regra: a ordem de produção só é liberada com as medidas críticas conferidas (vão entre paredes, pé-direito, posição de janelas e pontos).
2. **Só iPhone/iPad Pro com LiDAR** e iOS 17+. O app do projeto não está na App Store: para usar, seria preciso compilar no Xcode. Caminho realista:
   - aceitar no Esquadro a **exportação do RoomPlan** (JSON) e malhas **GLB/glTF**, que vários apps de mercado também geram;
   - o app do projeto é uma das fontes, não a única.
3. **RoomPlan "embeleza" as paredes** (alinha e retifica) e dá **uma altura por parede**: rebaixos e sancas vêm da malha e das fotos, não do RoomPlan.
4. **Cada sessão de captura tem o próprio referencial.** Juntar cômodos exige alinhamento explícito; o projeto avisa para nunca alinhar pelo nome do cômodo.
5. **Convenções diferentes:** o RoomPlan trabalha em metros, +Y para cima, com matrizes **em ordem de coluna** (a translação é a última coluna). O Esquadro usa milímetros no domínio e metros só na cena (ver `00-governanca/convencoes.md`). A conversão tem de ser feita num único lugar, testado.

## 4. Riscos de segurança e LGPD
- **Fotos do interior da casa do cliente são dado pessoal** e podem revelar endereço, rotina e bens. É preciso:
  - base legal e consentimento registrados;
  - remover EXIF (GPS) no envio;
  - acesso só da empresa (RLS, como o resto);
  - prazo de retenção e exclusão pelo titular (RNF-023).
- **Arquivo enviado pelo usuário é entrada hostil.** O `.zip`, o JSON e o GLB precisam de:
  - limite de tamanho e de número de arquivos (*zip bomb*);
  - leitura só dos caminhos esperados (sem *path traversal*);
  - interpretação num *worker*, sem executar nada;
  - validação de esquema e de valores finitos nas matrizes.
- **Não copiar `data/` do projeto:** as medidas e texturas da demo não têm licença livre.

## 5. Propostas candidatas
| ID provisório | Proposta | Prioridade sugerida | Dependências |
|---|---|---|---|
| CAND-3D-01 | **Importar RoomPlan (JSON) para o ambiente**, primeiro como caixa ajustada às paredes, com o desvio de esquadro e as aberturas listadas para conferência | Alta | SPEC-001 (Ambiente), ADR de importação de arquivo, contrato |
| CAND-3D-02 | **Ambiente como polígono de paredes com aberturas** (`WallDef`); colisão de módulo com janela, porta e pontos | Média | SPEC-001 v2 e notação Z (invariantes do polígono) |
| CAND-3D-03 | **Origem e confiança de cada medida** (LiDAR, trena, estimada) e bloqueio da ordem de produção sem conferência das medidas críticas | Alta | SPEC-005, F3.3 (ordem de produção) |
| CAND-3D-04 | **Projeto sobre a foto do cliente** (render pela pose da foto, sobreposto) na proposta e no link público | Média | CAND-3D-01; LGPD das fotos |
| CAND-3D-05 | **Malha GLB como referência visual** na cena (só exibição, em camada própria) | Baixa | CAND-3D-01 |

## 6. Como reaproveitar sem herdar problema
- **Ideias e formato: sim.** Portar para TypeScript, no `packages/core`, a leitura do RoomPlan e a conversão parede → `WallDef`, com testes próprios e o aviso de licença MIT do autor no cabeçalho do arquivo portado.
- **Código Python e Swift: não diretamente.** O Esquadro é TS no domínio e Python só na IA; o app de iPhone é um produto à parte.
- **Validação antes de decidir:** medir três cozinhas reais com LiDAR e com trena e registrar o erro por medida. Esse número decide se a pré-medição serve para orçar e qual tolerância exigir na conferência.
