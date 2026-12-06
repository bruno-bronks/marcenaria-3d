# SPEC-003 — Orçamento e custos

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.3) |
| Requisitos | RF-030…RF-034, RNF-013 |
| Contexto | Comercial (usa resultados de Engenharia e preços de Catálogo) |
| Serviço | `@esquadro/core` (cálculo), `comercial-svc` (emissão, snapshot, versões) |
| Fonte no protótipo | `computeAll`, `chapaPreco`, `DEF_SETTINGS`, `renderOrc`, `whatsText` |

## 1. Objetivo
Produzir um preço de venda correto, explicável linha a linha e reproduzível, a partir das peças, do plano de corte, das ferragens e das configurações comerciais.

## 2. Modelo de dados

```ts
type Centavos = bigint | number;  // inteiro; nos contratos: integer (int64)
interface ConfigComercial {
  chargeMode: "inteira" | "area"; perdaFita: Pct;          // padrão "inteira", 10
  moM2: Centavos; instalacao: Centavos; frete: Centavos;     // 13500, 45000, 18000
  margem: Pct; impostos: Pct; descontoVista: Pct; parcelas: number;  // 35, 6, 5, 10
  prazo: Dias; validade: Dias; garantia: Meses;              // 30, 15, 12
}
interface Orcamento {
  id; projetoId; versao: number; status: "rascunho"|"emitido"|"enviado"|"aprovado"|"recusado"|"expirado";
  snapshot: { projetoRev; precos: Record<Ref, PrecoItem>; config: ConfigComercial };
  linhas: LinhaChapa[]; ferragens: LinhaFerragem[];
  matCost; fitaCost; hwCost; mo; custo; comMargem; total; vista; perMod: { modId; valor }[];
}
```

## 3. Regras

- **R1 — Preço da chapa** `precoChapa(item, t)`: preço em `item.precos[t]`; se a espessura não existir, toma a espessura cadastrada `k` mais próxima (empate: a primeira) e **escala proporcionalmente**: `precos[k] × t ÷ k` (ex.: Freijó Puro só tem 15 e 18 mm → 25 mm custa 372 × 25 ÷ 18 = R$ 516,67), emitindo o aviso `ORC_ESPESSURA_APROXIMADA`. *Comportamento confirmado pela caracterização da Fase F0; a v1.0 desta SPEC dizia "usa a mais próxima" sem escalar, o que estava errado.*
- **R2 — Quantidade de chapas.** `chargeMode = "inteira"` → `qtd = nº de chapas do plano de corte`; senão `qtd = round2(área_peças × 1,15 ÷ área_chapa)`.
- **R3 — Custo de chapa** `= qtd × preço` por grupo; `matCost = Σ`.
- **R4 — Fita.** Metros por grupo `= Σ (L·(C1+C2) + W·(L1+L2)) ÷ 1000 × (1 + perdaFita)`; custo `= metros × item.fita` (R$/m do material da peça).
- **R5 — Ferragens.** `hwCost = Σ qtd(ref) × item(ref).preco`. Item inexistente → custo 0 e aviso `ORC_ITEM_SEM_PRECO` (bloqueia emissão).
- **R6 — Mão de obra.** `mo = (Σ L·W das peças com role ≠ "fundo") ÷ 10⁶ × moM2`.
- **R7 — Custo** `= matCost + fitaCost + hwCost + mo + instalacao + frete`.
- **R8 — Margem** `comMargem = custo × (1 + margem/100)`.
- **R9 — Impostos por dentro** `total = comMargem ÷ (1 − min(impostos, 60)/100)`.
- **R10 — À vista** `vista = total × (1 − descontoVista/100)`. Parcela `= total ÷ max(1, parcelas)`.
- **R11 — Rateio** `perMod[m] = total × área(m) ÷ Σ área`; a diferença de arredondamento (centavos) vai para o módulo de maior área (empate: o primeiro na ordem do projeto), para que `Σ perMod = total` exatamente.
- **R12 — Arredondamento.** Cálculo interno em `decimal` (decimal.js / `Decimal` do Python) com 6 casas; arredondamento *half-even* para centavos **apenas** nos valores exibidos e persistidos.
- **R13 — Snapshot e imutabilidade** (RF-034). Emitir orçamento congela `projetoRev`, preços e configuração. Orçamento emitido não muda; alteração = nova versão. **v1.3 (F5.7):** projeto com `room.medidasEstimadas = true` na revisão informada não é emitido: `422 PROJETO_MEDIDAS_ESTIMADAS` (SPEC-006 R27, Z44).
- **R14 — Expiração.** Status vira `expirado` após `validade` dias corridos da emissão (job diário).
- **R15 — Preços mudaram.** Evento `catalogo.preco.alterado` para item presente no snapshot de um orçamento `enviado` marca o projeto com aviso, sem alterar o orçamento.

## 4. Exemplos

| ID | Entrada | Esperado |
|---|---|---|
| T-SPEC-003-01 | custo 10.000,00; margem 35; impostos 6 | comMargem 13.500,00; total 14.361,70; vista (5 %) 13.643,62 |
| T-SPEC-003-02 | impostos 80 | Usa 60: total = comMargem ÷ 0,4 |
| T-SPEC-003-03 | Fita: peça 720 × 554 com edges [1,0,0,0], perda 10 %, R$ 1,90/m | 0,792 m; R$ 1,50 |
| T-SPEC-003-04 | 3 módulos com áreas 1:1:1 e total 100,00 | 33,34 + 33,33 + 33,33 = 100,00 |
| T-SPEC-003-05 | Projeto demo, preços de `CATALOG_BASE` | Total igual ao protótipo com tolerância de R$ 0,01 (caracterização) |
| T-SPEC-003-06 | Propriedade | `total ≥ custo` sempre que margem ≥ 0 e impostos ∈ [0, 60]; `Σ perMod = total` |

## 5. Erros
`ORC_ITEM_SEM_PRECO` (bloqueia emissão), `ORC_ESPESSURA_APROXIMADA` (aviso), `ORC_CORTE_COM_SOBRA` (bloqueia emissão quando há peça que não cabe), `ORC_JA_EMITIDO` (409 ao tentar alterar versão emitida), `PROJETO_MEDIDAS_ESTIMADAS` (422, v1.3: medidas do ambiente estimadas por fotos e ainda não conferidas).

## 6. Observabilidade
Span `orcamento.calcular`; métricas de negócio `orcamento_emitido_total`, `orcamento_aprovado_total`, `orcamento_valor_centavos` (histograma, por plano), taxa de conversão derivada no Grafana.

## 7. Emissão (v1.2, F3.1 — 2026-11-09)
- **Sem rascunho persistido:** o rascunho é o projeto. `POST /v1/orcamentos { projetoId, rev }` emite a próxima versão já congelada (contrato 1.5.0).
- **Foto (R13):** projeto na revisão, **só os itens usados** (centavos), configuração, instantes da emissão e da validade, e resultado em centavos. `hash = sha256(jsonCanonico(foto))` é conferido a cada leitura. `verificarOrcamento` também recalcula os centavos e é usado nos testes e pelo producao-svc.
- **Imutável no banco:** a aplicação só tem SELECT/INSERT nas tabelas de orçamento e eventos.
- **Status:** é o último evento (emitido, enviado, aprovado, ajuste_pedido, cancelado). Sem decisão do cliente, é calculado na leitura: `substituido` (há versão mais nova) ou `expirado` (R14). Não há job.
- **R5 refinada:** item inexistente ou chapa sem preço bloqueiam (`422 ORC_ITEM_SEM_PRECO`, com `refs`); ferragem com preço 0 cadastrado (cava usinada) é válida.

## Histórico
- v1.3 (2026-12-03) — F5.7: emissão recusada enquanto o projeto tiver medidas estimadas por fotos (R13, `PROJETO_MEDIDAS_ESTIMADAS`).
- v1.1 (2026-11-08) — Fase F0: R1 corrigida (preço escalado pela espessura). Cálculo em reais idêntico ao protótipo; centavos (half-even) e rateio exato em BigInt na borda (`ResultadoProjeto.centavos`). A migração para `decimal.js` fica para quando o orçamento sair do `computeAll` herdado, com novo golden aprovado.
- v1.0 (2026-11-08) — Especificação inicial; dinheiro migra de `number` (reais) para centavos inteiros.
- v1.2 (2026-11-09) — Emissão sem rascunho, foto com hash, status por eventos (§7).
