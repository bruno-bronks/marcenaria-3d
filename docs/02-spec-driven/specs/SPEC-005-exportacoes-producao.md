# SPEC-005 — Exportações e produção

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Requisitos | RF-050…RF-056, RNF-081 |
| Contexto | Produção (e Comercial para proposta/WhatsApp) |
| Serviço | `producao-svc` (CSV, DXF, etiquetas, book, CorteCloud/LeoPlan), `comercial-svc` (proposta PDF, WhatsApp) |
| Fonte no protótipo | `exportCsv`, `exportDxf`, `labelsHtml`, `qrText`, `drawQrs`, `proposalHtml`, `whatsText`, `saveFile` |

## 1. Objetivo
Entregar à produção e ao cliente arquivos que saem **exatamente** do mesmo resultado de engenharia, sem nenhuma transcrição manual.

## 2. Regras gerais

- **R1 — Fonte única.** Toda exportação recebe `(projetoId, projetoRev)` e recalcula via core (ou usa o resultado já calculado para a mesma `rev`, identificado por hash). Nunca aceita lista de peças vinda do cliente.
- **R2 — Pré-condição de produção.** CSV, DXF, etiquetas e arquivos de CNC exigem plano de corte sem `over` (SPEC-002 R8) → senão `422 PRODUCAO_PLANO_COM_SOBRA`.
- **R3 — Geração assíncrona.** Arquivos > 2 s de geração (PDF, book, lotes) são *jobs*: `POST` retorna `202` + `Location: /v1/jobs/{id}`; ao concluir, publica `esquadro.producao.arquivo.gerado.v1` e o arquivo vai para o storage de objetos (MinIO na VPS) com URL pré-assinada válida por 15 min.
- **R4 — Nome de arquivo.** `slug(projeto.nome)-<tipo>-r<rev>.<ext>` (ex.: `cozinha-silva-dxf-r42.dxf`).
- **R5 — Reprodutibilidade.** Mesmo `(projetoId, rev, tipo, versão do gerador)` → arquivo idêntico (sem data/hora no conteúdo, exceto PDF, que usa a data de emissão do orçamento).

## 3. Lista de corte CSV (RF-050)
- Separador `;`, codificação UTF-8 **com BOM** (Excel pt-BR), decimal com vírgula, quebra `\r\n`.
- Colunas: `codigo;modulo;peca;comprimento_mm;largura_mm;espessura_mm;material_ref;material_nome;fita_C1;fita_C2;fita_L1;fita_L2;veio;qtd`.
- Peças idênticas (mesmas medidas, material, fita e operações) podem ser agrupadas com `qtd > 1` por opção do usuário (`agrupar=true`).

## 4. DXF (RF-051, RF-056)
- AutoCAD R12 ASCII (máxima compatibilidade com CNC), `$INSUNITS = 4` (mm).
- Camadas: `CHAPA` (contorno da chapa), `CORTE` (contorno de cada peça, incluindo kerf), `FURO` (`CIRCLE` com raio `d/2`), `RASGO` (retângulo), `TEXTO` (código e medidas, ASCII — acentos transliterados).
- Chapas lado a lado com espaçamento de 300 mm; origem da peça = `trim + colocação`; operações transformadas pela rotação da peça.
- **DXF por peça** (RF-056): um arquivo por peça com camadas por ferramenta (`FURO_35`, `FURO_5`, `FURO_8`, `RASGO_4`, `CONTORNO`), profundidade no nome da camada (`FURO_35_P13`), padrão compatível com nesting de CNC.
- **CorteCloud / LeoPlan**: exportadores implementam a porta `ExportadorProducao` (Strategy); formato e mapeamento de campos ficam em `producao-svc/adapters/out/exportadores/*`. Cada um tem teste dourado com arquivo aceito pelo software de destino.

## 5. Etiquetas (RF-052)
- Formato padrão 100 × 50 mm (impressora térmica) e A4 (3 × 8). PDF gerado no servidor.
- Conteúdo: código da peça, módulo, nome, `L × W × t`, material, marcações de fita (desenho), sentido do veio (seta) e **QR code**.
- QR: URL curta `https://esq.app/p/{tenantSlug}/{projetoId}/{code}?r={rev}` que abre a ficha da peça (requer login de usuário do tenant). Sem dado pessoal do cliente no QR.

## 6. Proposta PDF (RF-053) e WhatsApp (RF-054)
- Proposta renderizada a partir de template HTML (logo, cores e textos da empresa) e convertida em PDF/A-2b no servidor (Gotenberg/Chromium em contêiner).
- Conteúdo mínimo: empresa, cliente, imagem do 3D (renderizada no navegador e enviada como PNG, ou *headless* no servidor), módulos com valor rateado, total, parcelas, à vista, prazo, validade, garantia e condições.
- WhatsApp: texto do protótipo (`whatsText`) — título em negrito, lista de módulos com medidas e valor, total, parcelas, prazo e garantia. Link `wa.me` com o texto codificado.

## 7. Croqui e book técnico (RF-055)
- Por módulo: vistas frontal, lateral e superior em SVG com cotas externas, internas, alturas de prateleiras e posição de furação.
- Book = capa + índice + croqui por módulo + lista de peças + lista de ferragens + planos de corte, em PDF.

## 8. Exemplos

| ID | Entrada | Esperado |
|---|---|---|
| T-SPEC-005-01 | Projeto demo, CSV | Começa com BOM `EF BB BF`; 14 colunas; nº de linhas = nº de peças + 1 |
| T-SPEC-005-02 | DXF | Contém `$INSUNITS` 70 `4`; camadas CHAPA, CORTE, FURO, RASGO, TEXTO; abre no `ezdxf` sem erro (`ezdxf.audit`) |
| T-SPEC-005-03 | Peça rotacionada com furo em (100, 22,5) | Furo no DXF em (x + 22,5, y + 100) |
| T-SPEC-005-04 | Plano com sobra | `422 PRODUCAO_PLANO_COM_SOBRA` |
| T-SPEC-005-05 | Etiqueta | QR decodificado = URL esperada; nenhum nome/telefone de cliente |
| T-SPEC-005-06 | Mesma rev, 2 execuções | SHA-256 iguais (CSV e DXF) |

## 9. Observabilidade
Span `exportacao.gerar` (`exportacao.tipo`, `exportacao.bytes`), métrica `exportacao_total{tipo}` — indica uso real de produção (sinal de valor de produto).

## Histórico
- v1.0 (2026-11-08) — Especificação inicial.
