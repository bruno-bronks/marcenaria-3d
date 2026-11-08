# Front-end — editor web e página pública

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 08 — Microserviços (cliente) |
| Entradas | [ADR-0006](../04-arquitetura/adr/ADR-0006-frontend-vite-three.md), [C4 nível 3 — editor](../05-c4/c3-componentes.md#4-editor-web-appsweb), [SPEC-001](../02-spec-driven/specs/SPEC-001-modulo-parametrico.md) |
| Saídas | `apps/web`, `apps/public` |
| Critério de saída | Paridade funcional com o protótipo antes de desligá-lo |

## 1. Estrutura (do ROTEIRO, refinada)

```
apps/web/src/
  core/        reexporta @esquadro/core + worker (Comlink)
  viewer/      Three.js: cena, ambiente, módulos, materiais, seleção, cotas, vista explodida
  ui/          painéis: módulos, inspetor, peças, catálogo, conectores, orçamento, corte, etiquetas, IA
  state/       store do projeto, op-log (Command), undo/redo
  sync/        IndexedDB, fila de envio, resolução de conflito
  exports/     pré-visualizações (SVG do corte, prévia de etiqueta); arquivos finais vêm do servidor
  api/         cliente gerado do OpenAPI (openapi-fetch)
  telemetry/   OTel web + Web Vitals
  i18n/        strings pt-BR externalizadas
```

## 2. Migração do protótipo (`esquadro.html`) — mapa de funções

| Protótipo | Destino |
|---|---|
| `buildParts`, `hingeHoles`, `hardwareFor`, `packSheets`, `computeAll`, `chapaPreco`, `newModule`, `TYPES`, `DEF_SETTINGS`, `fixProject`, `normalizeItem` | `@esquadro/core` |
| `rebuildScene`, `buildRoom`, `woodTexture`, `partMaterial`, `applyHighlight`, `applyExplode`, `buildDims`, `refreshDims`, `setView`, `pick`, `loop`, `resize` | `viewer/` |
| `render*` (ModGrid, ModList, Inspector, Catalog, Connectors, Docs, Orc, Mat, Corte, Etq, Ia), `stepper`, `numField`, `toast`, `openDialog` | `ui/` |
| `store`, `saveSoon`, `changed`, `loadProject` | `state/` + `sync/` (IndexedDB em vez de `localStorage`) |
| `fetchConnector`, `connectorDialog` | **removidos do front** → `catalogo-svc` (credenciais no servidor) |
| `aiGenerate`, `aiReview` | `ui/ia` chamando `/v1/ia/*` (SSE) |
| `exportCsv`, `exportDxf`, `labelsHtml`, `proposalHtml`, `drawQrs`, `saveFile` | `producao-svc` / `comercial-svc`; front só baixa |
| `whatsText` | `@esquadro/core` (texto puro, testável) |
| `applyTheme`, variáveis CSS (`--pencil`, `--blue`…) | `ui/tema` — mantém a identidade visual e o modo escuro |

## 3. Desempenho do 3D (RNF-003)

- Geometria por peça com `BoxGeometry` **compartilhada** e escala por instância; `InstancedMesh` por material quando > 200 peças.
- Materiais e texturas de madeira gerados uma vez por item de catálogo (Flyweight); `dispose()` rigoroso ao remover módulo.
- Recalcular só o módulo alterado (`gerarPecas(m)` é por módulo); o corte roda no Web Worker com *debounce* de 300 ms.
- Renderização sob demanda (sem loop contínuo quando a câmera está parada).

## 4. Offline e sincronização

- Service Worker (Workbox): *precache* do app; *stale-while-revalidate* do catálogo.
- Op-log em IndexedDB: cada `Command` tem `dispositivoId`, `seq`, `rev` base. Ao reconectar, envia em lote para `projeto-svc`, que aplica sobre a revisão atual; conflito de campo resolvido por último-escritor-vence com aviso listando o que foi sobrescrito.
- Funciona offline: editar, peças, corte rápido, orçamento simulado, pré-visualização. Exige rede: emitir orçamento, exportações finais, IA, conectores.

## 5. Acessibilidade e UX

- Toda ação do canvas tem equivalente em lista (módulos e peças navegáveis por teclado, foco visível — o protótipo já usa `:focus-visible`).
- Contraste AA nos dois temas; textos de erro vindos dos códigos das SPECs.
- Página pública da proposta: *mobile-first*, carregamento < 3 s em 4G, 3D opcional (imagem estática como *fallback*).

## 6. Segurança no navegador

- Sem tokens no navegador (BFF + cookie `__Host-`), CSRF por `SameSite=Lax` + cabeçalho `X-CSRF` em mutações.
- CSP estrita: `default-src 'self'; script-src 'self'; connect-src 'self' https://api.esquadro.app; img-src 'self' blob: data:; style-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'`. As fontes Barlow (hoje via Google Fonts no protótipo) passam a ser servidas pelo próprio app, eliminando a dependência externa.
- Trusted Types onde houver inserção de HTML; sanitização (DOMPurify) de qualquer texto vindo do catálogo importado.
