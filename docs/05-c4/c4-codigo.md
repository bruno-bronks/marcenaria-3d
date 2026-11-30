# C4 — Nível 4: Código do núcleo `@esquadro/core`

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 05 — C4 Model |
| Entradas | [c3-componentes.md](c3-componentes.md), [Notação Z](../03-notacao-z/especificacao-formal.md), protótipo `esquadro.html` |
| Saídas | Estrutura de pastas e interfaces do pacote |
| Critério de saída | Toda função do protótipo com destino definido no core |

Só o núcleo recebe nível 4 — é o código mais crítico e o que nasce da extração do protótipo.

## 1. Estrutura do pacote

```
packages/core/
  src/
    index.ts                      API pública (somente o que está abaixo)
    tipos/                        Modulo, Peca, Operacao, Edges, ItemCatalogo, ConfigChapa, ConfigComercial
    validacao/                    schemas Zod (gerados/alinhados com contracts/)
    modulo/
      tipos-modulo.ts             TYPES (tabela de padrões)            ← TYPES
      fabrica.ts                  criarModulo(tipo, over)              ← newModule
      posicionamento.ts           proximoX(projeto, faixa)             ← nextX
      normalizar.ts               normalizarProjeto(p)                 ← fixProject
    pecas/
      gerador.ts                  gerarPecas(m)                        ← buildParts
      geradores/caixa.ts | gavetas.ts | portas.ts | prateleiras.ts | painel.ts | tampo.ts
      furacao.ts                  canecos(L,W,left), sistema32(...)    ← hingeHoles
      overrides.ts                aplicarOverrides(pecas, ov)
    croqui/
      croqui.ts                   croquiDoModulo(m, pecas), croquiSvg(c)  (Z37; SPEC-005 R6–R8)
    ferragens/
      calcular.ts                 calcularFerragens(m, pecas)          ← hardwareFor
    corte/
      estrategia.ts               interface EstrategiaCorte
      maxrects-bssf.ts            MaxRectsBSSF implements EstrategiaCorte   ← packSheets
      agrupar.ts                  agruparPorMaterial(pecas, catalogo)
      validador.ts                validarPlano(plano)  (Z7–Z14)
    orcamento/
      precos.ts                   precoChapa(item, t)                  ← chapaPreco
      calcular.ts                 calcularOrcamento(...)               ← computeAll (parte de custos)
      rateio.ts                   ratearPorModulo(total, areas)
    projeto/
      consolidar.ts               consolidar(projeto, catalogo, cfg)   ← computeAll (orquestração)
    util/
      decimal.ts | arredondar.ts | json-canonico.ts | hash.ts | rng-semente.ts
  test/   *.test.ts  *.prop.test.ts  caracterizacao/*.golden.json
  bench/  corte.bench.ts  consolidar.bench.ts
```

## 2. Diagrama de classes (essencial)

```mermaid
classDiagram
  direction LR
  class Modulo {
    +id: UUID
    +type: TipoModulo
    +w, h, d, t: Mm
    +doors, drawers, shelves, div: number
    +mat, matF, matB: Ref
    +ov: Overrides
  }
  class Peca {
    +key: PartKey
    +role: Papel
    +L, W, t: Mm
    +edges: Edges
    +grain: boolean
    +ops: Operacao[]
  }
  class GeradorDePecas {
    <<function>>
    +gerarPecas(m: Modulo) Peca[]
  }
  class GeradorParcial {
    <<interface>>
    +aplica(m: Modulo) boolean
    +gerar(ctx: CtxGeracao) Peca[]
  }
  class EstrategiaCorte {
    <<interface>>
    +nome: string
    +empacotar(pecas: PecaCorte[], cfg: ConfigChapa, rng: Rng) ResultadoCorte
  }
  class MaxRectsBSSF
  class MultiHeuristica
  class ValidadorPlano {
    +validar(r: ResultadoCorte, cfg) Violacao[]
  }
  class CalculadoraOrcamento {
    +calcular(entrada: EntradaOrcamento) Orcamento
  }
  class Consolidador {
    +consolidar(p: Projeto, cat: Catalogo, est: EstrategiaCorte) ResultadoProjeto
  }

  GeradorDePecas --> GeradorParcial : compõe (caixa, gavetas, portas…)
  GeradorDePecas ..> Modulo
  GeradorDePecas ..> Peca
  EstrategiaCorte <|.. MaxRectsBSSF
  EstrategiaCorte <|.. MultiHeuristica
  Consolidador --> GeradorDePecas
  Consolidador --> EstrategiaCorte
  Consolidador --> ValidadorPlano
  Consolidador --> CalculadoraOrcamento
```

`MultiHeuristica` é a estratégia `otimizada-v1` e mora no próprio core: pura, limitada por número de tentativas e sem relógio ([ADR-0022](../04-arquitetura/adr/ADR-0022-corte-otimizado-no-core.md)).

## 3. Assinaturas públicas

```ts
export function criarModulo(tipo: TipoModulo, over?: Partial<Modulo>, ids?: GeradorId): Modulo;
export function gerarPecas(m: Modulo): readonly Peca[];
export function calcularFerragens(m: Modulo, pecas: readonly Peca[]): Readonly<Record<Ref, number>>;
export function agruparPorMaterial(pecas: readonly Peca[], cat: Catalogo): GrupoCorte[];
export const maxRectsBSSF: EstrategiaCorte;
export function validarPlano(r: ResultadoCorte, cfg: ConfigChapa, tex: (ref: Ref) => Textura): Violacao[];
export function calcularOrcamento(e: EntradaOrcamento): Orcamento;
export function consolidar(p: Projeto, cat: Catalogo, opts?: { estrategia?: EstrategiaCorte; semente?: number }): ResultadoProjeto;
export function hashCanonico(valor: unknown): string;   // SHA-256 de JSON canônico (RFC 8785)
export const CORE_VERSION: string;
```

## 4. Regras de código do pacote

- Funções puras e `readonly` nas saídas; nenhuma mutação de entrada (o protótipo faz `delete extra.ops` — eliminado).
- O `ctx` de geração carrega `t`, `bt = 6`, `gap = 3`, medidas internas derivadas (`iw`, `cd`, `zb`) — calculadas uma vez.
- Identificadores gerados (UUID) só por `GeradorId` injetado (teste usa sequência determinística).
- Mapeamento 1:1 protótipo → core documentado acima; nenhuma função do protótipo que contenha regra de domínio fica sem destino. Funções de UI (`render*`, `stepper`, `toast`), cena (`rebuildScene`, `buildRoom`, `woodTexture`) e exportação de arquivo (`exportCsv`, `exportDxf`, `labelsHtml`, `proposalHtml`) vão para `apps/web/ui`, `apps/web/viewer` e `producao-svc`/`comercial-svc`.
