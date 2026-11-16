# SPEC-001 — Módulo paramétrico, peças e ferragens

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.3) |
| Requisitos | RF-001…RF-013, RF-080, RF-081, RNF-002, RNF-013 |
| Contexto | Projeto (estado) + Engenharia (geração) |
| Serviço | `projeto-svc` (persistência), `@esquadro/core` (geração, usado por `apps/web` e `engenharia-svc`) |
| Fonte no protótipo | `TYPES`, `newModule`, `nextX`, `buildParts`, `hingeHoles`, `hardwareFor`, `fixProject`, `store` |

## 1. Objetivo
A partir de um módulo descrito por poucos parâmetros, gerar de forma determinística a lista completa de peças, operações e ferragens, idêntica no navegador e no servidor.

## 2. Escopo
**Dentro:** tipos de módulo, parâmetros, geração de peças, overrides, ferragens, furação automática, persistência e versões do projeto, importação do protótipo, operação offline.
**Fora:** renderização 3D (camada `viewer`, só consome `Part.x0…sz`), plano de corte (SPEC-002), preço (SPEC-003).

## 3. Modelo de dados

```ts
type Mm = number;                       // inteiro, milímetros
type TipoModulo = "balcao"|"aereo"|"gaveteiro"|"torre"|"estante"|"nicho"|"painel"|"tampo";
type Edges = [0|1, 0|1, 0|1, 0|1];      // [C1, C2, L1, L2]; C1 = borda frontal

interface Modulo {
  id: UUID; type: TipoModulo; nome: string;
  x: Mm; y: Mm; z: Mm; rot: 0|90|180|270;
  w: Mm; h: Mm; d: Mm; t: Mm;           // t = espessura da caixa (15 | 18 | 25)
  doors: number; drawers: number; shelves: number; div: number;
  drawerPos: "topo"|"base"; feet: boolean; panel: boolean; top: boolean;
  mat: Ref; matF: Ref; matB: Ref;       // caixa, frente, fundo
  hinge: Ref; slide: Ref; handle: Ref;
  ov: Record<PartKey, { mat?: Ref; edges?: Edges; ops?: Operacao[] }>;
}

interface Peca {
  key: PartKey; code?: string; nome: string; role: "corpo"|"frente"|"fundo"|"gaveta";
  mod: UUID; x0: Mm; y0: Mm; z0: Mm; sx: Mm; sy: Mm; sz: Mm;   // caixa no espaço do módulo
  L: Mm; W: Mm; t: Mm; edges: Edges; mat: Ref; grain: boolean; ops: Operacao[];
  door?: { left: boolean }; handle?: boolean; shelf?: boolean; drawer?: number; slide?: Mm;
}

type Face = "A" | "B" | "C1" | "C2" | "L1" | "L2";      // v1.3 (R27); ausente = "A"
type Operacao =
  | { k: "furo";  x: Mm; y: Mm; d: Mm; prof?: Mm; face?: Face; auto?: boolean }
  | { k: "rasgo"; x: Mm; y: Mm; len: Mm; wid: Mm; prof?: Mm; dir: "L"|"W"; face?: Face; auto?: boolean };
// Modulo (v1.3): s32?: boolean; minifix?: boolean — ausentes = desligados (R28)
```

**Limites de entrada** (validados por Zod no core; violação = erro `MODULO_PARAMETRO_INVALIDO`):

| Campo | Mínimo | Máximo | Observação |
|---|---|---|---|
| `w` | 150 | 3000 | garante também a contrafrente da gaveta (`w > 4·t + 26`) |
| `h` | caixa e painel 150; tampo `t` | caixa e painel 2750; tampo 200 | |
| `d` | caixa e tampo 150 (painel livre) | 1200 | **com gaveta: ≥ 276** (corrediça mínima 250 + fundo 6 + folga 20) |
| `t` | 15 | 25 | valores aceitos 15, 18, 25 |
| `rot`, `x`, `y`, `z` | — | — | `rot ∈ {0, 90, 180, 270}`; posição ≥ 0 |
| `doors` | 0 | 6 | altura da porta (`doorExt − 3`) ≥ 200 mm; largura de cada porta (`w/doors − 3`) ≥ 40 mm (v1.3: o caneco Ø 35 a 22,5 mm da borda precisa caber — achado do Z35) |
| `drawers` | 0 | 8 | altura de cada frente ≥ 100 mm |
| `shelves` | 0 | 12 | zona interna `yt − yb > t` quando houver prateleira ou divisória |
| `div` | 0 | 6 | vão `bayW ≥ 150` |

> **Fase F0 (2026-11-08):** as restrições de profundidade com gaveta, altura de porta e zona interna foram **descobertas pelos testes de propriedade**. Sem elas o protótipo gera, por exemplo, corrediças de 250 mm em caixas de 150 mm (gaveta saindo pelo fundo) e canecos fora da porta. Implementado em `validarModulo` ([packages/core/src/modulo/validar.ts](../../../packages/core/src/modulo/validar.ts)).

## 4. Regras

Constantes: fundo `bt = 6`, folga de frente `gap = 3`.

- **R1 — Valores padrão.** `newModule(type)` aplica a tabela `TYPES` (ex.: `balcao` = 800 × 720 × 560, y = 100, 2 portas, 1 gaveta, 1 prateleira, pés) e materiais padrão `mat = DTX-BRD`, `matF = DTX-HAN`, `matB = GEN-MDF6-BR`, ferragens `BLM-71B3550`, `FGV-TEL-45`, `HAF-PERF-160`.
- **R2 — Posição automática.** Novo módulo recebe `x = nextX(...)`: encostado à direita do último módulo da mesma faixa de altura.
- **R3 — Painel.** `panel = true` → uma única peça `painel`, `L = max(w,h)`, `W = min(w,h)`, fita nas 4 bordas, papel `frente`.
- **R4 — Tampo.** `top = true` → `tampo` (w × d, fita `[1,0,1,1]`) + `engr` engrosso frontal (w × 100).
- **R5 — Caixa.** Demais tipos geram: `fundo` (h × w, 6 mm, sem fita, sem veio), `lat-e` e `lat-d` (h × (d − 6)), `base` e `topo` ((w − 2t) × (d − 6)); laterais/base/topo com fita só em C1.
- **R6 — Extensão de gavetas.** Com `drawers > 0`: se há portas, `drawerExt = min(0,6·h, drawers·170)`; senão `drawerExt = h`. `drawerPos = "base"` inverte a ordem vertical portas/gavetas.
- **R7 — Gaveta.** Para cada gaveta: frente (`fg-i`, fita 4 bordas, puxador), duas laterais, contrafrente, traseira e fundo. Comprimento da corrediça `slideL = clamp(floor((d − 6 − 20)/50)·50, 250, 550)`.
- **R8 — Portas.** `doors` portas dividindo `w` igualmente, altura `doorExt − gap`, largura `w/doors − gap`; abertura à esquerda na metade esquerda (porta única: esquerda).
- **R9 — Canecos.** `hingeHoles(L, W, left)`: `n = 2` se L ≤ 900, `3` se ≤ 1600, `4` se ≤ 2000, senão `5`; posições ao longo do comprimento `x_i = round(100 + (L − 200)·i/(n − 1))`; `y = 22,5` (abertura à esquerda) ou `W − 22,5` (direita); Ø 35 mm; `auto = true`.
- **R10 — Travessa.** Portas e gavetas juntas geram `trav` (travessa divisória) entre as zonas.
- **R11 — Divisórias e prateleiras.** Só quando a caixa não é 100 % gaveta. `bayW = (iw − div·t)/(div + 1)`; prateleiras distribuídas igualmente na zona livre, uma por vão, profundidade `d − 6 − 20`.
- **R12 — Overrides.** Override em `ov[key]` substitui `mat` e `edges` e **acrescenta** `ops` às automáticas. Chave inexistente após regeneração é preservada e sinalizada como "override órfão" (não descartada).
- **R13 — Arredondamento.** `L` e `W` são arredondados para inteiro com `Math.round` — mesma função em TS e Python (half-up para positivos).
- **R14 — Ferragens** (`hardwareFor`): dobradiças = soma de canecos automáticos das portas; 1 puxador por peça com `handle`; corrediças = `drawers` (pares); pés `GEN-PE-100` = 6 se `w > 900` senão 4; `GEN-SUP-PRAT` = 4 por prateleira; `HAF-MINIFIX` = `8 + 4·div + (4 se portas e gavetas)`. Painel e tampo não recebem caixa nem minifix.
- **R15 — Sistema 32** (RF-012; detalhada na v1.3). Com `s32` ligado e prateleiras na zona interna (`shelves > 0` e `temInterior`), as laterais e as divisórias recebem duas fileiras de furos Ø 5 mm, profundidade 12 mm, nas faces voltadas para a zona interna (lateral esquerda: A; lateral direita: B; divisória: A e B):
  - fileiras a 37 mm da borda frontal e a 37 mm da traseira da própria peça (`y = 37` e `y = W − 37`);
  - na altura do módulo, de `Y₀ = max(64, yb + 32)` até `Y₁ = min(h − 64, yt − 32)`, um furo a cada 32 mm a partir de `Y₀` (o último ≤ `Y₁`); assim nada cai na zona das gavetas nem perto da travessa;
  - na peça, `x = Y − y0` da peça (a lateral começa no chão do módulo; a divisória, em `yb`).
- **R16 — Códigos de peça.** Ao consolidar o projeto, peças recebem `P1…Pn` na ordem: módulos na ordem do projeto, peças na ordem de geração. Códigos são estáveis enquanto a ordem não mudar.
- **R17 — Persistência.** Autosave com *debounce* de 1,5 s; cada salvamento cria uma revisão (`rev` monotônico). Escrita com `If-Match: <rev>`; conflito → `409 PROJETO_CONFLITO`.
- **R18 — Offline.** O editor guarda alterações em IndexedDB como operações (*op-log*) e reenvia ao reconectar; conflito de campo é resolvido por "último a escrever vence" por campo de módulo, com aviso ao usuário.
- **R19 — Importação do protótipo.** Lê `localStorage` `esquadro:v1:*`, aplica `fixProject` (normalização) e cria o projeto no servidor, preservando `id` dos módulos.

### Validação estrutural (RF-014)
- **R20 — Uso do módulo.** Campo opcional `uso ∈ {livros, louca, roupas, decoracao}`. Sem `uso`, vale o padrão do tipo:
  - `estante` e `nicho`: livros;
  - `aereo`, `balcao` e `gaveteiro`: louça;
  - `torre`: roupas;
  - `painel` e `tampo`: sem prateleira.

  Carga linear por uso: livros 50 kg/m, louça 40 kg/m, roupas 20 kg/m, decoração 10 kg/m (faixa de projeto de 30 a 60 kg/m para prateleira carregada; bibliotecas usam cerca de 52 kg/m — [Sagulator](https://woodbin.com/calcs/sagulator/)).
- **R21 — Rigidez da chapa.** Módulo de elasticidade `E` (MPa) da chapa da prateleira. Ordem de prioridade:
  1. o campo do item de catálogo, quando houver;
  2. senão, o substrato inferido do nome:
     - MDF: 2.200 MPa, o menor mínimo normativo (EN 310) das fichas de MDF de 12 a 19 mm consultadas;
     - MDP: 1.600 MPa, mínimo da EN 312 tipo P2 de 13 a 20 mm, a conferir na ficha do fabricante;
     - substrato desconhecido: MDP (conservador).
- **R22 — Flecha.** Prateleira solta sobre quatro suportes nas laterais é tratada como **viga biapoiada com carga distribuída**:
  - `δ = 5 · q · L⁴ / (384 · E · I)`, com `I = W · t³ / 12`;
  - `L` = vão da prateleira (`L` da peça), `W` = profundidade, `t` = espessura;
  - `q` = carga linear em N/mm (kg/m × 9,81 / 1000).

  A **flecha de longo prazo** é `δ · (1 + k_def)`, com `k_def = 2,25` (fluência de MDF e aglomerado em ambiente interno seco, ordem de grandeza do Eurocódigo 5). Ela só é mostrada; não decide o aviso.
- **R23 — Limites.** Sobre a flecha imediata `δ`:
  - **atenção** quando `δ > L/300`;
  - **crítico** quando `δ > L/150`;
  - até `L/300`, nenhum aviso.

  Os limites são parâmetros de produto, documentados aqui.
- **R24 — Aviso.** Código `ESTR_FLECHA_PRATELEIRA`. Cada aviso traz:
  - módulo, peça, nível, vão, profundidade, espessura, material, `E` e a origem de `E` (catálogo ou padrão do substrato);
  - carga, flecha imediata, flecha de longo prazo e limite;
  - **sugestão**: a menor espessura de chapa que atende (entre as espessuras com preço no catálogo) **ou** o maior vão que atende na espessura atual (para dividir o vão), sempre arredondados a favor da segurança.
- **R25 — Determinismo.** A validação é pura (mesma entrada, mesmo resultado), não altera peças nem preço e roda no `consolidar` junto com o plano de corte.

### Furação de montagem (v1.3, RF-012)
- **R26 — Minifix** (padrão Häfele Minifix 15). Com `minifix` ligado, cada **junta** entre uma peça que encosta pela ponta (E) e uma peça que a recebe pela face (F) gera, em **duas posições de profundidade** (a 37 mm da frente e a 37 mm do fundo da peça E, medidas no móvel):
  - em E, na face voltada para a zona interna: tambor Ø 15 mm a 24 mm da ponta, profundidade 13,5 mm (`t ≥ 18`) ou 12,5 mm (`t = 15`);
  - em E, no topo da ponta (`L1` em `x = 0`, `L2` em `x = L`): furo Ø 8 mm, profundidade 34 mm, no meio da espessura;
  - em F, na face que recebe E: furo Ø 5 mm, profundidade 11 mm, no meio da espessura de E.

  Juntas: base e topo com as duas laterais (E = base/topo); travessa com as duas laterais (E = travessa); cada divisória com a peça de baixo e a de cima da zona interna (E = divisória; F = base, topo ou travessa). Divisória com menos de 100 mm de altura não recebe minifix (os dois tambores não caberiam). O total de tambores é `8 + 4·div + 4` (se há travessa), o mesmo `HAF-MINIFIX` da R14 sempre que as divisórias existem como peça (`temInterior`) e têm pelo menos 100 mm.
- **R27 — Faces e topos.** A posição `(x, y)` de toda operação está no plano da peça: `x` ao longo de `L` (de `L1` a `L2`), `y` ao longo de `W` (de `C1`, a borda frontal, a `C2`), como nas etiquetas. `face` diz de onde a ferramenta entra:
  - `A` e `B` são as faces grandes: horizontais (base, topo, travessa, prateleira), A = de cima; verticais (laterais, divisórias), A = voltada para a direita (+X); frentes (portas, gavetas), A = de trás. Os canecos de dobradiça (R9) ficam na face A;
  - `C1`, `C2`, `L1`, `L2` são os topos (bordas); o furo entra pela borda, no meio da espessura, até `prof`.

  O DXF do plano de corte desenha a face A como antes e a face B na camada `FURO_B`; furos de topo não aparecem no plano da chapa ([SPEC-005](SPEC-005-exportacoes-producao.md) §4).
- **R28 — Ligar e desligar.** `s32` e `minifix` são campos do módulo, editáveis no inspetor. **Ausentes = desligados**: projetos e orçamentos existentes continuam com as mesmas peças. Módulos novos criados no editor nascem com os dois ligados. Painel e tampo nunca recebem furação de montagem.


## 5. Operações

| Operação | Entrada | Saída | Onde |
|---|---|---|---|
| `gerarPecas(m)` | `Modulo` | `Peca[]` | core (puro) |
| `calcularFerragens(m, pecas)` | `Modulo`, `Peca[]` | `Record<Ref, number>` | core (puro) |
| `consolidar(projeto)` | `Projeto` | `{ pecas, ferragens }` com códigos | core (puro) |
| `salvarProjeto` | `Projeto`, `rev` | `{ rev }` | `PUT /v1/projetos/{id}` |
| `listarRevisoes` / `restaurar` | `id`, `rev` | revisões | `GET /v1/projetos/{id}/revisoes` |

## 6. Erros

| Código | Condição | Mensagem |
|---|---|---|
| `MODULO_PARAMETRO_INVALIDO` | Limite da §3 violado | "A largura do módulo precisa estar entre 150 e 3000 mm." (campo específico) |
| `MODULO_TIPO_DESCONHECIDO` | `type` fora da enumeração | "Tipo de módulo desconhecido." |
| `PROJETO_CONFLITO` | `rev` desatualizado | "Este projeto foi alterado em outro lugar. Recarregue para continuar." |
| `PROJETO_OVERRIDE_ORFAO` (aviso) | Override sem peça correspondente | "Há uma alteração manual numa peça que não existe mais." |

## 7. Exemplos (viram testes)

| ID | Entrada | Esperado |
|---|---|---|
| T-SPEC-001-01 | `balcao` padrão | 1 fundo 720×800×6; laterais 720×554; base/topo 764×554; 1 gaveta; 2 portas; 1 travessa |
| T-SPEC-001-02 | `hingeHoles(700, 397, true)` | 2 furos em x = 100 e 600, y = 22,5 |
| T-SPEC-001-03 | `hingeHoles(2297, 447, false)` | 5 furos; x de 100 a 2197; y = 424,5 |
| T-SPEC-001-04 | `painel` 1800×1000 | 1 peça, L 1800, W 1000, fita [1,1,1,1] |
| T-SPEC-001-05 | `gaveteiro` padrão | 29 peças (5 da caixa + 4 gavetas × 6); sem portas, travessa ou prateleiras; 4 corrediças; 4 pés |
| T-SPEC-001-06 | Projeto demo (`demoProject`) | Snapshot dourado da lista consolidada (gerado do protótipo na Fase 0) |
| T-SPEC-001-07 | Qualquer módulo válido (fast-check) | Toda peça com `L > 0`, `W > 0`, `t ∈ {6, m.t}`; toda caixa `[x0, y0, z0, sx, sy, sz]` contida em `[0, w] × [0, h] × [0, d]` (frentes podem avançar até `d + t`) |
| T-SPEC-001-24 | `estante` padrão (1000 × 1800 × 320, 4 prateleiras, 1 divisória), `s32` | Laterais: 2 fileiras (y = 37 e 277) × 53 furos (x = 64…1728); lateral esquerda na face A, direita na B. Divisória (L 1764, W 294): 2 fileiras (y = 37 e 257) × 53 furos (x = 46…1710) em cada face |
| T-SPEC-001-25 | A mesma estante, `minifix` | 12 tambores (base 4, topo 4, divisória 4) = `HAF-MINIFIX`; base: Ø 15 em x = 24 e 940, y = 37 e 277, face A; Ø 8 em L1 e L2; lateral esquerda: Ø 5 em x = 9 e 1791, face A; base recebe a divisória em x = 482, y = 57 e 277 |
| T-SPEC-001-26 | Qualquer módulo válido (fast-check) com `s32` e `minifix` | Z35: toda operação de face fica inteira dentro da peça; de topo, dentro da borda e com `prof` menor que a outra medida. Z36: tambores = furos Ø 8 = furos Ø 5 de minifix, e = `HAF-MINIFIX` quando há divisórias como peça ou `div = 0` |
| T-SPEC-001-27 | Módulo sem `s32` e `minifix` | Peças idênticas às da v1.2 (caracterização inalterada) |
| T-SPEC-001-20 | `estante` 800 × 2000 × 560, `t = 15`, `div = 0`, MDF (E 2.200), livros | Prateleira com vão 770, profundidade 534: δ ≈ 6,79 mm > L/150 = 5,13 → **crítico**; longo prazo ≈ 22,1 mm |
| T-SPEC-001-21 | `torre` 900 × 2300 × 600, MDF 18 mm, roupas | Vão 864, profundidade 574: δ ≈ 2,32 mm ≤ L/300 = 2,88 → sem aviso |
| T-SPEC-001-22 | O mesmo da T-20, com `uso = decoracao` | δ ≈ 1,36 mm → sem aviso |
| T-SPEC-001-23 | Chapa sem substrato reconhecível no nome | Usa E do MDP (1.600) e informa a origem "padrão (substrato desconhecido)" |

## 8. Qualidade
RNF-002 (≤ 300 ms para 150 peças no navegador), RNF-013 (determinismo: teste dourado executado em Node e no navegador via Playwright, comparando hash SHA-256 do JSON canônico).

## 9. Observabilidade
Spans `core.gerar_pecas` (atributos `modulo.tipo`, `pecas.qtd`), `projeto.salvar`. Métrica `projeto_revisoes_total`. Evento de domínio `esquadro.projeto.projeto.atualizado.v1`.

## 10. Questões abertas (registradas, não bloqueiam v1)
1. Peças de caixa usam `L = altura` e `W = profundidade`, então `L < W` é possível (ex.: nicho 300 × 300). O plano de corte não depende de `L ≥ W`, mas o veio sim: **definir que `L` é sempre o sentido do veio**. Decisão: manter comportamento atual e documentar `L` = sentido do veio (ADR futura se mudar).
2. `fundo` usa `L = h`, `W = w` sem descontar encaixe em canal; confirmar com marceneiros se o fundo é sobreposto (atual) ou encaixado (−10 mm + rasgo).

## Histórico
- v1.3 (2026-11-16) — F4.3: R15 Sistema 32 detalhada, R26 minifix (Häfele Minifix 15), R27 faces e topos, R28 campos `s32`/`minifix` (ausentes = desligados); largura mínima de porta (40 mm), encontrada pelo Z35; T-SPEC-001-24…27; Z35–Z36.
- v1.2 (2026-11-11) — R20–R25: validação estrutural da flecha de prateleira (RF-014), com critério e cargas decididos pelo produto.
- v1.1 (2026-11-08) — Fase F0: limites de entrada completados a partir dos contraexemplos do fast-check; caracterização bit a bit de `buildParts`, `hingeHoles` e `hardwareFor` em 21 projetos.
- v1.0 (2026-11-08) — Especificação inicial a partir do protótipo.
