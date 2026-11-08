# Esquadro 3D — roteiro para continuar o projeto

## O que já existe
`esquadro.html` é um protótipo completo num único arquivo (HTML + CSS + JS, Three.js r128 via CDN):
- Configurador 3D de móveis planejados (balcão, aéreo, gaveteiro, torre, estante, nicho, painel, tampo).
- Geração paramétrica de peças: função `buildParts(m)`; ferragens: `hardwareFor(m, parts)`.
- Plano de corte MaxRects: `packSheets(...)`; cálculo de custos: `computeAll(P)`.
- Orçamento, proposta HTML, lista de corte CSV, DXF para CNC, etiquetas com QR code.
- Catálogo de exemplo `CATALOG_BASE` (códigos e preços ilustrativos), importação CSV/JSON.
- Recursos que dependem do claude.ai: `claude.use("sample")` (IA) e `claude.use("downloads")`.
  Fora do claude.ai eles retornam indisponível e o app usa download normal por Blob.
- Dados salvos em `localStorage` (chaves `esquadro:v1:*`).

## Etapas sugeridas
1. **Estrutura:** migrar para Vite + TypeScript, separando `core/` (peças, corte, custos — sem DOM),
   `viewer/` (Three.js atualizado, OrbitControls por import), `ui/` e `exports/`.
   Escrever testes (Vitest) para `buildParts`, `packSheets` e `computeAll` antes de refatorar.
2. **Backend:** Supabase ou Firebase com login, projetos na nuvem, catálogo por empresa e preços por fornecedor.
3. **APIs de fabricantes/distribuidores:** criar um proxy no servidor (as chaves nunca ficam no navegador),
   com um adaptador por fornecedor que converte a resposta para o formato de item do catálogo:
   `{ ref, fab, nome, tipo, cor, tex, precos: {espessura: preço} | preco, fita }`.
   Busca por referência: `GET /api/catalogo/buscar?ref=...` consulta catálogo local → adaptadores → IA.
4. **IA:** trocar `sample` por uma rota no servidor que chama o modelo de IA com a chave guardada no backend.
5. **Produção:** croqui 2D por módulo com cotas, book técnico em PDF, exportação para CorteCloud/LeoPlan,
   DXF por peça com camadas por ferramenta, furação de minifix e sistema 32.
6. **Comercial:** contrato com assinatura, PDF real da proposta, multiusuário, planos de assinatura.

## Regras
- Medidas internas sempre em milímetros; a cena 3D usa metros (÷1000).
- Eixos: X = largura, Y = altura, Z = profundidade (0 = parede, d = frente).
- Fita de borda: `edges = [C1, C2, L1, L2]` (C1 = borda frontal).
- Interface em português do Brasil.
