# SPEC-005 — Exportações e produção

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.7) |
| Requisitos | RF-050…RF-056, RNF-081 |
| Contexto | Produção (e Comercial para proposta/WhatsApp) |
| Serviço | `producao-svc` (CSV, DXF, etiquetas, book, CorteCloud), `comercial-svc` (proposta PDF, WhatsApp) |
| Fonte no protótipo | `exportCsv`, `exportDxf`, `labelsHtml`, `qrText`, `drawQrs`, `proposalHtml`, `whatsText`, `saveFile` |

## 1. Objetivo
Entregar à produção e ao cliente arquivos que saem **exatamente** do mesmo resultado de engenharia, sem nenhuma transcrição manual.

## 2. Regras gerais

- **R1 — Fonte única.** Toda exportação recebe `(projetoId, projetoRev)` e recalcula via core (ou usa o resultado já calculado para a mesma `rev`, identificado por hash). Nunca aceita lista de peças vinda do cliente. **v1.7 (F5.7):** todos os arquivos gerados a partir do projeto salvo, de produção (CSV, DXF, etiquetas, book, CorteCloud) e comerciais (proposta, WhatsApp, que levam preço), são recusados com `422 PROJETO_MEDIDAS_ESTIMADAS` enquanto `room.medidasEstimadas = true` (SPEC-006 R27, Z44). Os que partem de uma ordem de produção já nasceram de orçamento emitido, que exige a conferência.
- **R2 — Pré-condição de produção.** CSV, DXF, etiquetas e arquivos de CNC exigem plano de corte sem `over` (SPEC-002 R8) → senão `422 PRODUCAO_PLANO_COM_SOBRA`.
- **R3a — Geração síncrona (v1.1, [ADR-0017](../../04-arquitetura/adr/ADR-0017-producao-svc-exportacoes-sincronas.md)).** CSV, DXF, etiquetas, proposta e WhatsApp: `GET /v1/exportacoes/{tipo}?projetoId=&rev=` devolve o arquivo. `rev` diferente da atual → `409 PROJETO_REVISAO_DIFERENTE`.
- **R3 — Geração assíncrona.** Arquivos > 2 s de geração (PDF, lotes; o book é síncrono desde a v1.5, §7) são *jobs*: `POST` retorna `202` + `Location: /v1/jobs/{id}`; ao concluir, publica `esquadro.producao.arquivo.gerado.v1` e o arquivo vai para o storage de objetos (MinIO na VPS) com URL pré-assinada válida por 15 min.
- **R4 — Nome de arquivo.** `slug(projeto.nome)-<tipo>-r<rev>.<ext>` (ex.: `cozinha-silva-dxf-r42.dxf`).
- **R4a — Permissão por papel (v1.1).** Produção (CSV, DXF, etiquetas): `dono`, `projetista`, `producao`. Comercial (proposta, WhatsApp), que contém dados do cliente: `dono`, `projetista`. Demais → `403`.
- **R5 — Reprodutibilidade.** Mesmo `(projetoId, rev, tipo, versão do gerador)` → arquivo idêntico (sem data/hora no conteúdo, exceto PDF, que usa a data de emissão do orçamento).

## 3. Lista de corte CSV (RF-050)
- Separador `;`, codificação UTF-8 **com BOM** (Excel pt-BR), decimal com vírgula, quebra `\r\n`.
- Colunas: `codigo;modulo;peca;comprimento_mm;largura_mm;espessura_mm;material_ref;material_nome;fita_C1;fita_C2;fita_L1;fita_L2;veio;qtd`.
- Peças idênticas (mesmas medidas, material, fita e operações) podem ser agrupadas com `qtd > 1` por opção do usuário (`agrupar=true`).

## 4. DXF (RF-051, RF-056)
- AutoCAD R12 ASCII (máxima compatibilidade com CNC), `$INSUNITS = 4` (mm).
- Camadas: `CHAPA` (contorno da chapa), `CORTE` (contorno de cada peça, incluindo kerf), `FURO` (`CIRCLE` com raio `d/2`), `RASGO` (retângulo), `TEXTO` (código e medidas, ASCII — acentos transliterados), `RETALHO` (v1.2: contorno de cada retalho da SPEC-002 R12, com o texto `RETALHO LxW` na camada `TEXTO`).
- Chapas lado a lado com espaçamento de 300 mm; origem da peça = `trim + colocação`; operações transformadas pela rotação da peça.
- **Faces (v1.3, [SPEC-001](SPEC-001-modulo-parametrico.md) R27):** operações da face A nas camadas `FURO`/`RASGO`, como antes; da face B, na camada `FURO_B` (posição vista pela face A); furos de topo (`C1`, `C2`, `L1`, `L2`) não entram no plano da chapa — vão para o DXF por peça (F4.4).
- **DXF por peça** (RF-056; detalhado na v1.4). Tipo `dxf-pecas`, síncrono (R3a), mesmas origens e papéis do `dxf` (projeto na revisão ou ordem de produção) e a mesma pré-condição R2. Sai um **ZIP** (`slug-dxf-pecas-r<rev>.zip`, ou `<OP>-slug-dxf-pecas.zip` na ordem) com um DXF por peça, `<codigo>-<slug do nome>.dxf`, na ordem dos códigos:
  - DXF R12 ASCII, `$INSUNITS = 4`, origem no canto `L1`/`C1` da peça (`x` ao longo de `L`, `y` ao longo de `W`, como na [SPEC-001](SPEC-001-modulo-parametrico.md) R27), **visto pela face A**;
  - `CONTORNO`: retângulo `L × W`;
  - furos da face A: `CIRCLE` na camada `FURO_<d>` ou, com profundidade, `FURO_<d>_P<prof>` (ex.: `FURO_35`, `FURO_15_P13_5`, `FURO_5_P12`; decimal com `_`, porque o R12 não aceita ponto no nome da camada); da face B, o mesmo nome com `_B` (ex.: `FURO_5_P12_B`), na posição vista pela face A;
  - furos de topo: `LINE` da borda para dentro da peça, com o comprimento da profundidade, na camada `TOPO_<borda>_FURO_<d>_P<prof>` (ex.: `TOPO_L1_FURO_8_P34`);
  - rasgos: retângulo na camada `RASGO_<largura>` ou `RASGO_<largura>_P<prof>` (com `_B` na face B);
  - `TEXTO`: código, nome, `L × W × t`, material e "vista pela face A" (ASCII);
  - ZIP sem compressão, com data fixa (1980-01-01) e ordem fixa: o mesmo projeto e revisão geram o mesmo ZIP byte a byte (R5).
- **CorteCloud** (v1.6). O CorteCloud não importa arquivo de peças: o usuário cola linhas de planilha em "Importar peças" → "Colar dados da planilha ou Excel", **sem cabeçalho** ([ajuda do CorteCloud](https://ajuda.cortecloud.com.br/help/como-importar-lista-de-pecas-do-excel-para-o-cortecloud)). Tipo `cortecloud`, síncrono, mesmas origens, papéis e pré-condição R2 dos arquivos de produção:
  - texto UTF-8 sem BOM, células separadas por tabulação, linhas por `\r\n`, **sem cabeçalho**, uma linha por peça na ordem dos códigos; arquivo `slug-cortecloud-r<rev>.txt`;
  - 11 colunas, na ordem do modelo oficial (`importar_do_excel.xls`, conferido em 2026-11-29): `Quantidade` (1), `Comprimento` (`L`, mm), `Largura` (`W`, mm), `Função` (nome da peça), `Fita C1`, `Fita C2`, `Fita L1`, `Fita L2` (`Fita <nome do material>` quando a borda tem fita, vazio quando não tem), `Material` (`<nome do material> <t>mm`, sem repetir a espessura quando o nome já traz uma medida em mm), `Complemento` (`<código> <módulo>`, para casar com as etiquetas) e `Girar` (`S` quando o veio é livre; vazio para manter o veio);
  - tabulação, quebra de linha e aspas dentro do texto viram espaço; texto que começaria com `=`, `+`, `-` ou `@` ganha `'` na frente (injeção de fórmula, como no CSV);
  - no CorteCloud, o usuário vincula uma vez cada nome de material e de fita a um material do CorteCloud;
  - no editor, o botão copia o texto para a área de transferência e mostra o passo a passo.
- **LeoPlan.** A única importação documentada é "Importação direta de dados de engenharia através do CNT Planning", atrás do login da Leo Madeiras, sem formato público. **Retirado do escopo em 2026-11-29** (decisão do Bronks: não usa o LeoPlan). Volta como melhoria se um cliente pedir e houver um arquivo aceito pelo LeoPlan; até lá, o caminho é a lista de corte CSV ou o book.

## 5. Etiquetas (RF-052)
- Formato padrão 100 × 50 mm (impressora térmica) e A4 (3 × 8). v1.1: HTML com CSS de impressão; o PDF sai do "Salvar como PDF" do navegador (ADR-0017).
- Conteúdo: código da peça, módulo, nome, `L × W × t`, material, marcações de fita (desenho), sentido do veio (seta) e **QR code**.
- QR: URL `{APP_URL}/p/{projetoId}/{code}?r={rev}` (v1.1: domínio do editor; o tenant vem do login, não da URL), que abre a ficha da peça e exige login de usuário da empresa. Sem dado pessoal do cliente no QR.

## 6. Proposta PDF (RF-053) e WhatsApp (RF-054)
- Proposta renderizada a partir de template HTML (logo, cores e textos da empresa) e convertida em PDF/A-2b no servidor (Gotenberg/Chromium em contêiner).
- Conteúdo mínimo: empresa, cliente, imagem do 3D (renderizada no navegador e enviada como PNG, ou *headless* no servidor), módulos com valor rateado, total, parcelas, à vista, prazo, validade, garantia e condições.
- WhatsApp: texto do protótipo (`whatsText`) — título em negrito, lista de módulos com medidas e valor, total, parcelas, prazo e garantia. Link `wa.me` com o texto codificado.

## 7. Croqui e book técnico (RF-055; detalhado na v1.5)
- **R6 — Croqui no core.** `croquiDoModulo(m, pecas?)` devolve as vistas como dados (retângulos, furos e cotas) e `croquiSvg(croqui)` o SVG. As duas são puras e determinísticas, então o editor e o servidor desenham o mesmo croqui. As vistas são montadas a partir das caixas das peças geradas (`gerarPecas`), nunca de medidas digitadas à parte.
- Invariante [Z37](../../03-notacao-z/especificacao-formal.md): o croqui é só projeção das peças; cotas externas = medidas do módulo e as cadeias fecham.
- **R7 — Vistas (1º diedro, ABNT NBR 10067).**
  - **Frontal:** peças do corpo em traço cheio; frentes (portas e gavetas) tracejadas, com o código da peça; fundo e caixas de gaveta não aparecem.
  - **Lateral esquerda**, à direita da frontal, vista de fora: lateral esquerda, fundo e frentes em traço cheio; peças internas tracejadas; os furos da lateral esquerda (Sistema 32 e pinos de minifix, faces A e B) aparecem como círculos na posição real.
  - **Superior**, abaixo da frontal: topo, laterais, fundo e frentes.
  - Painel e tampo: as três vistas das peças, só com as cotas externas.
- **R8 — Cotas.** Valores em mm, arredondados a 0,1, com vírgula.
  - **Frontal:**
    - largura e altura externas;
    - cadeia horizontal: laterais, vãos e divisórias, somando a largura;
    - cadeia vertical: base, vãos, prateleiras, travessa e topo, somando a altura (com divisórias, as prateleiras de todos os vãos ficam na mesma altura);
    - cadeia das frentes à direita: folgas e alturas de portas e gavetas, somando a altura.
  - **Lateral:**
    - profundidade do corpo;
    - profundidade total com a frente, quando há frentes.
  - **Superior:** largura e profundidade total.
- **R9 — Book técnico.**
  - Tipo `book`, síncrono (R3a): HTML A4 para imprimir, que sai em PDF pelo "Salvar como PDF" do navegador, como as etiquetas ([ADR-0017](../../04-arquitetura/adr/ADR-0017-producao-svc-exportacoes-sincronas.md)). Isso substitui o PDF assíncrono da v1.0.
  - Mesmas origens, papéis e pré-condição R2 dos arquivos de produção.
  - Nome do arquivo: `slug-book-tecnico-r<rev>.html`, ou `<OP>-slug-book-tecnico.html` quando sai de uma ordem de produção.
- **R10 — Conteúdo do book**, nesta ordem:
  - **capa:** projeto, revisão, ordem de produção e totais de módulos, peças, chapas e ferragens;
  - **índice** com links para as seções;
  - **por módulo:** medidas, espessura e materiais, o croqui, a lista de peças (código, nome, `L × W × t`, material, fita, veio, nº de usinagens) e as ferragens do módulo;
  - **ferragens do projeto:** referência, nome e quantidade;
  - **planos de corte:** uma figura por chapa, com as peças pelo código, os retalhos hachurados (SPEC-002 R12) e o aproveitamento.

  O book vai para a fábrica, então **não tem preço nem dado do cliente**. Também não tem data, para que o mesmo projeto e revisão gerem o mesmo arquivo (R5).

## 8. Exemplos

| ID | Entrada | Esperado |
|---|---|---|
| T-SPEC-005-01 | Projeto demo, CSV | Começa com BOM `EF BB BF`; 14 colunas; nº de linhas = nº de peças + 1 |
| T-SPEC-005-02 | DXF | Contém `$INSUNITS` 70 `4`; camadas CHAPA, CORTE, FURO, RASGO, TEXTO; abre no `ezdxf` sem erro (`ezdxf.audit`) |
| T-SPEC-005-03 | Peça rotacionada com furo em (100, 22,5) | Furo no DXF em (x + 22,5, y + 100) |
| T-SPEC-005-04 | Plano com sobra | `422 PRODUCAO_PLANO_COM_SOBRA` |
| T-SPEC-005-05 | Etiqueta | QR decodificado = URL esperada; nenhum nome/telefone de cliente |
| T-SPEC-005-06 | Mesma rev, 2 execuções | SHA-256 iguais (CSV e DXF) |
| T-SPEC-005-07 | `dxf-pecas` do projeto demo | ZIP válido (CRC de cada entrada confere); uma entrada por peça, nomes `P1-…dxf` na ordem; cada DXF abre no `ezdxf` sem erro |
| T-SPEC-005-08 | Base da estante com minifix | No DXF da base: `FURO_15_P13_5` (4), `TOPO_L1_FURO_8_P34` (2), `TOPO_L2_FURO_8_P34` (2), `FURO_5_P11` (2); contorno 964 × 314 |
| T-SPEC-005-09 | `dxf-pecas` duas vezes | SHA-256 iguais |
| T-SPEC-005-10 | Croqui de um balcão 800 × 720 × 560, 18 mm, 1 divisória e 2 prateleiras | Cadeia horizontal 18 · 373 · 18 · 373 · 18 (soma 800); cadeia vertical soma 720; lateral cota 560 e, com portas, 578 |
| T-SPEC-005-11 | Croqui de lateral com Sistema 32 | Nº de círculos na vista lateral = nº de furos de face A/B da lateral esquerda |
| T-SPEC-005-12 | `book` do projeto demo | HTML com capa, índice, uma seção por módulo com SVG, uma figura por chapa; nenhum `R$` nem nome/telefone do cliente |
| T-SPEC-005-13 | `book` duas vezes | SHA-256 iguais |
| T-SPEC-005-14 | `cortecloud` do projeto demo | Uma linha por peça, sem cabeçalho, 11 células por linha separadas por TAB; porta 1 do balcão: `1 → 547 → 397 → Porta 1 → Fita MDF Carvalho Hanover → … → MDF Carvalho Hanover 18mm → P12 Balcão → ` (veio de madeira → Girar vazio) |
| T-SPEC-005-15 | Peça de material liso sem fita | Fitas vazias; `Girar` = `S` |

## 9. Observabilidade
Span `exportacao.gerar` (`exportacao.tipo`, `exportacao.bytes`), métrica `exportacao_total{tipo}` — indica uso real de produção (sinal de valor de produto).

## Histórico
- v1.7 (2026-12-03) — F5.7: exportação a partir do projeto (produção e comercial) recusada enquanto houver medidas estimadas por fotos (R1).
- v1.6.1 (2026-11-29) — LeoPlan retirado do escopo (decisão do Bronks).
- v1.6 (2026-11-29) — CorteCloud (`cortecloud`): texto para colar, 11 colunas do modelo oficial; LeoPlan bloqueado por falta de formato público (F4.5).
- v1.5 (2026-11-29) — Croqui no core (R6–R8) e book técnico (R9–R10) em HTML para imprimir, síncrono, sem preço nem cliente (F4.6).
- v1.4 (2026-11-16) — DXF por peça (`dxf-pecas`): ZIP determinístico, camadas por ferramenta, profundidade e face, furos de topo (F4.4).
- v1.3 (2026-11-16) — camada `FURO_B`; furos de topo fora do plano da chapa (F4.3).
- v1.2 (2026-11-14) — camada `RETALHO` no DXF (F4.2).
- v1.0 (2026-11-08) — Especificação inicial.
- v1.1 (2026-11-09) — R3a (síncrono para arquivos rápidos), R4a (papéis), etiquetas/proposta em HTML para impressão, URL do QR no domínio do editor (ADR-0017).
