# @esquadro/core

Núcleo de cálculo **puro e determinístico** do Esquadro 3D ([ADR-0005](../../docs/04-arquitetura/adr/ADR-0005-core-compartilhado.md)): módulos paramétricos, peças, ferragens, plano de corte e orçamento. Roda igual no navegador (offline) e no `engenharia-svc`.

- Sem DOM, sem I/O, sem relógio, sem aleatoriedade e **sem dependências de runtime**. Isso é verificado por `test/pureza.test.ts`.
- Extraído do protótipo `esquadro.html` com **caracterização bit a bit** (Fase F0 do [roadmap](../../docs/14-roadmap/roadmap-fases.md)).
- Invariantes da [Notação Z](../../docs/03-notacao-z/especificacao-formal.md) verificados por testes de propriedade (fast-check).

## Uso

```ts
import { criarModulo, consolidar, validarModulo } from "@esquadro/core";

let n = 0;
const id = () => `m${++n}`;
const balcao = criarModulo("balcao", { w: 900 }, id);
validarModulo(balcao);            // [] → válido (SPEC-001 §3)

const R = consolidar({ id: "p1", name: "Cozinha", modules: [balcao] });
R.parts;          // peças com códigos P1…Pn
R.cut;            // plano de corte por material + espessura
R.total;          // preço de venda em reais (idêntico ao protótipo)
R.centavos.total; // centavos inteiros, half-even; R.centavos.perMod fecha o total exatamente
R.temSobra;       // true → bloqueia exportação de produção (SPEC-002 R8)
```

## Mapa protótipo → core

| Protótipo (`esquadro.html`) | Core |
|---|---|
| `TYPES`, `DEF_SETTINGS`, `CATALOG_BASE` | `TIPOS_MODULO`, `CONFIG_PADRAO`, `CATALOGO_BASE` |
| `newModule`, `fixProject`, `nextX` | `criarModulo`, `normalizarProjeto` (sem mutação), `proximoX` |
| `hingeHoles` | `canecos` |
| `buildParts` | `gerarPecas` (Composite: caixa, gavetas, portas, travessa, interior) |
| `hardwareFor` | `calcularFerragens` |
| `packSheets` | `maxRectsBSSF` (com kerf entre peças, SPEC-002 R13) · `maxRectsBSSFLegado` (fiel, só para caracterização) |
| `chapaPreco` | `precoChapa` |
| `computeAll` | `consolidar` |
| — (novo) | `validarModulo`, `validarPlano` (Z7–Z13), `overridesOrfaos`, `paraCentavos`, `ratearCentavos`, `hashCanonico` |

## Comandos

```bash
pnpm --filter @esquadro/core test            # unidade, exemplos das SPECs, caracterização, propriedades
FC_RUNS=10000 pnpm --filter @esquadro/core test   # propriedades em modo noturno
pnpm --filter @esquadro/core test:coverage   # gate: linhas ≥ 95 %, ramos ≥ 90 %
pnpm --filter @esquadro/core test:mutation   # gate: mutation score ≥ 70 % (Stryker)
pnpm --filter @esquadro/core typecheck
pnpm caracterizar                            # regenera os golden files a partir de esquadro.html
```

Golden files (`test/caracterizacao/*.golden.json`) **não se editam à mão**. Mudança intencional de comportamento exige regenerar a partir de um protótipo alterado ou criar um novo teste de comportamento novo, como foi feito com o kerf entre peças.
