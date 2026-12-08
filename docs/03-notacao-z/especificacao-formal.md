# Especificação formal em Notação Z

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.0) |
| Fase | 03 — Notação Z |
| Entradas | [SPEC-001](../02-spec-driven/specs/SPEC-001-modulo-parametrico.md), [SPEC-002](../02-spec-driven/specs/SPEC-002-plano-de-corte.md), [SPEC-003](../02-spec-driven/specs/SPEC-003-orcamento-custos.md), [SPEC-007](../02-spec-driven/specs/SPEC-007-identidade-tenancy.md) |
| Saídas | Testes de propriedade (§8), [arquitetura](../04-arquitetura/visao-arquitetural.md) |
| Critério de saída | Esquemas verificados com *type checker* Z (fuzz ou CZT); cada invariante com teste de propriedade correspondente |

## 1. Por que Z aqui

O coração do produto é um cálculo: se uma peça sai sobreposta no plano de corte ou o preço sai errado, a marcenaria perde dinheiro na chapa ou no orçamento. Z formaliza **o que é um resultado correto** independentemente do algoritmo (MaxRects hoje, outro amanhã). Formalizamos só o domínio crítico — Engenharia, Corte, Orçamento e isolamento de tenant —, não a UI.

Notação: ℕ naturais, ℕ₁ naturais positivos, ℤ inteiros, ℝ reais (usados apenas para razões), `⇸` função parcial, `→` função total, `↦` maplet, `#` cardinalidade, `dom`/`ran` domínio/imagem, `⊕` sobrescrita, `Δ` muda estado, `Ξ` não muda, `?` entrada, `!` saída, `'` estado posterior. Schemas em caixa ASCII.

## 2. Tipos básicos e constantes

```
[ID_MODULO, ID_PECA, REF, TENANT, ID_PROJETO]

MM == ℕ                         -- milímetros inteiros
CENTAVOS == ℤ
BIT ::= 0 | 1
TIPO ::= balcao | aereo | gaveteiro | torre | estante | nicho | painel | tampo
PAPEL ::= corpo | frente | fundo | gaveta
TEXTURA ::= liso | madeira
ROT ::= r0 | r90 | r180 | r270

FITA == BIT × BIT × BIT × BIT    -- (C1, C2, L1, L2)

│ bt, gap, kerfMax : ℕ
├──────────────────
│ bt = 6 ∧ gap = 3 ∧ kerfMax = 10
```

## 3. Módulo e peça

```
┌─ Modulo ─────────────────────────────────────────────
│ id : ID_MODULO
│ tipo : TIPO
│ x, y, z : MM
│ rot : ROT
│ w, h, d, t : MM
│ portas, gavetas, prateleiras, divisorias : ℕ
│ mat, matF, matB : REF
├──────────────────────────────────────────────────────
│ t ∈ {15, 18, 25}
│ 150 ≤ w ≤ 3000 ∧ 18 ≤ h ≤ 2750 ∧ 18 ≤ d ≤ 1200
│ portas ≤ 6 ∧ gavetas ≤ 8 ∧ prateleiras ≤ 12 ∧ divisorias ≤ 6
│ tipo ∉ {painel, tampo} ⇒ w > 2 * t ∧ d > bt + 20
│ gavetas > 0 ⇒ w > 2 * t + 26
└──────────────────────────────────────────────────────

┌─ Peca ───────────────────────────────────────────────
│ id : ID_PECA
│ modulo : ID_MODULO
│ papel : PAPEL
│ L, W : ℕ₁
│ t : MM
│ fita : FITA
│ mat : REF
│ veio : 𝔹
├──────────────────────────────────────────────────────
│ papel = fundo ⇒ t = bt ∧ fita = (0,0,0,0) ∧ ¬ veio
└──────────────────────────────────────────────────────
```

### Operação de geração (função total e determinística)

```
gerarPecas : Modulo → 𝔽 Peca

∀ m : Modulo •
  (∀ p : gerarPecas m • p.modulo = m.id)                              -- (Z1) pertencimento
  ∧ (∀ p : gerarPecas m | p.papel ≠ fundo • p.t = m.t)                 -- (Z2) espessura
  ∧ (m.tipo = painel ⇒ #(gerarPecas m) = 1)                            -- (Z3)
  ∧ (m.tipo = tampo  ⇒ #(gerarPecas m) = 2)                            -- (Z4)
  ∧ (m.tipo ∉ {painel, tampo} ⇒
        #{p : gerarPecas m | p.papel = fundo ∧ p.L = m.h ∧ p.W = m.w} = 1)  -- (Z5) um fundo de caixa
```

`gerarPecas` é **função** (não relação): para a mesma entrada existe exatamente uma saída. Isso é a formalização de RF-013 / RNF-013 (determinismo).

### Furação de montagem (SPEC-001 R15, R26, R27)

```
FACE ::= A | B | C1 | C2 | L1 | L2
-- (Z35) toda operação cabe na peça
∀ p : Peca; o : ran p.ops •
    (o.face ∈ {A, B} ⇒ o.d/2 ≤ o.x ≤ p.L − o.d/2 ∧ o.d/2 ≤ o.y ≤ p.W − o.d/2 ∧ o.prof < p.t) ∧
    (o.face ∈ {L1, L2} ⇒ o.x ∈ {0, p.L} ∧ o.d/2 ≤ o.y ≤ p.W − o.d/2 ∧ o.d < p.t ∧ o.prof < p.L) ∧
    (o.face ∈ {C1, C2} ⇒ o.y ∈ {0, p.W} ∧ o.d/2 ≤ o.x ≤ p.L − o.d/2 ∧ o.d < p.t ∧ o.prof < p.W)

-- (Z36) minifix consistente com a ferragem (módulo com minifix ligado)
let pecasM == gerarPecas m; tambores == #{ o : furos pecasM | o.d = 15 } •
    tambores = #{ o : furos pecasM | o.d = 8 ∧ o.face ∈ {L1, L2} } = #{ o : furos pecasM | o.d = 5 ∧ o.prof = 11 } ∧
    (m.div = 0 ∨ (temInterior m ∧ yt m − yb m ≥ 100) ⇒ tambores = hw m HAF-MINIFIX)
```

### Croqui do módulo (SPEC-005 R6–R8)

`cadeia(I, a, b)` são as diferenças entre as fronteiras consecutivas de `{a, b} ∪ {x₀, x₁ : I}`, em ordem crescente, para os intervalos `I` contidos em `[a, b]`. `cadeiaH` usa as peças verticais do corpo (laterais e divisórias), `cadeiaV` as horizontais (base, prateleiras, travessa e topo) e `cadeiaFrentes` as portas e frentes de gaveta.

```
-- (Z37) o croqui é só projeção das peças: cotas externas = envelope das caixas e cadeias fecham
∀ m : Modulo | m.tipo ∉ {painel, tampo} • let c == croqui m; P == gerarPecas m •
    c.frontal.largura = m.w ∧ c.frontal.altura = m.h ∧ c.lateral.corpo = m.d ∧
    c.lateral.total = m.d + (if ∃ p : P • p.papel = frente then m.t else 0) ∧
    Σ c.cadeiaH = m.w ∧ Σ c.cadeiaV = m.h ∧ (c.cadeiaFrentes = ⟨⟩ ∨ Σ c.cadeiaFrentes = m.h) ∧
    (∀ v : c.cadeiaH ⁀ c.cadeiaV ⁀ c.cadeiaFrentes • v > 0) ∧
    #c.lateral.furos = #{ o : (lateralEsquerda P).ops | o.k = furo ∧ o.face ∈ {A, B} }
```

### Canecos de dobradiça

```
canecos : ℕ₁ → ℕ₁
canecos L = if L ≤ 900 then 2 else if L ≤ 1600 then 3 else if L ≤ 2000 then 4 else 5

∀ L : ℕ₁ | L > 200 • 2 ≤ canecos L ≤ 5 ∧ (∀ L₂ : ℕ₁ | L₂ ≥ L • canecos L₂ ≥ canecos L)   -- (Z6) monotônica
```

## 4. Chapa e plano de corte

```
┌─ ConfigChapa ────────────────────────────────────────
│ sheetL, sheetW, trim, kerf : MM
├──────────────────────────────────────────────────────
│ 2 * trim < sheetW ≤ sheetL
│ kerf ≤ kerfMax
└──────────────────────────────────────────────────────

SW, SH : ConfigChapa → ℕ₁
SW c = c.sheetL − 2 * c.trim
SH c = c.sheetW − 2 * c.trim

┌─ Colocacao ──────────────────────────────────────────
│ peca : ID_PECA
│ chapa : ℕ₁
│ px, py : MM                  -- canto na área útil
│ rot : 𝔹
│ cw, ch : ℕ₁                  -- extensão ocupada SEM kerf
└──────────────────────────────────────────────────────
```

Ocupação com kerf de uma colocação `k` em `c`: o retângulo semiaberto
`occ(k) = [k.px, k.px + k.cw + c.kerf) × [k.py, k.py + k.ch + c.kerf)`.

```
┌─ PlanoDeCorte ───────────────────────────────────────
│ cfg : ConfigChapa
│ pecas : 𝔽 Peca
│ tex : REF → TEXTURA
│ col : ID_PECA ⇸ Colocacao
│ sobra : 𝔽 ID_PECA
│ nChapas : ℕ
├──────────────────────────────────────────────────────
│ -- (Z7) partição: toda peça está colocada XOR na sobra
│ dom col ∪ sobra = { p : pecas • p.id } ∧ dom col ∩ sobra = ∅
│
│ -- (Z8) dentro da área útil
│ ∀ k : ran col • k.px + k.cw ≤ SW cfg ∧ k.py + k.ch ≤ SH cfg ∧ k.chapa ≤ nChapas
│
│ -- (Z9) dimensões preservadas (com ou sem rotação)
│ ∀ p : pecas | p.id ∈ dom col •
│     let k == col p.id • (¬ k.rot ∧ k.cw = p.L ∧ k.ch = p.W) ∨ (k.rot ∧ k.cw = p.W ∧ k.ch = p.L)
│
│ -- (Z10) veio: madeira com veio nunca gira
│ ∀ p : pecas | p.id ∈ dom col ∧ p.veio ∧ tex p.mat = madeira • ¬ (col p.id).rot
│
│ -- (Z11) sem sobreposição na mesma chapa (considerando kerf)
│ ∀ a, b : ran col | a ≠ b ∧ a.chapa = b.chapa • occ(a) ∩ occ(b) = ∅
│
│ -- (Z12) sobra só quando realmente não cabe numa chapa vazia
│ ∀ p : pecas | p.id ∈ sobra •
│     ¬ (p.L ≤ SW cfg ∧ p.W ≤ SH cfg) ∧
│     (p.veio ∧ tex p.mat = madeira ∨ ¬ (p.W ≤ SW cfg ∧ p.L ≤ SH cfg))
│
│ -- (Z13) sem chapa vazia
│ ∀ i : 1 .. nChapas • ∃ k : ran col • k.chapa = i
│
│ -- (Z14) grupo homogêneo
│ ∀ p, q : pecas • p.mat = q.mat ∧ p.t = q.t
└──────────────────────────────────────────────────────
```

> **Fase F0:** o teste de propriedade derivado de Z11 encontrou um contraexemplo no `packSheets` do protótipo (peças encostadas sem kerf), presente inclusive no projeto demo. A correção virou a regra R13 da [SPEC-002](../02-spec-driven/specs/SPEC-002-plano-de-corte.md); a formalização se pagou já na primeira fase.
>
> Z11 usa `occ` semiaberto: a peça ocupa sua medida + kerf, mas a última coluna/linha de kerf pode coincidir com a borda da área útil (Z8 não soma kerf). Isso formaliza a observação de T-SPEC-002-01.

### Operação

```
┌─ Empacotar ──────────────────────────────────────────
│ cfg? : ConfigChapa
│ pecas? : 𝔽 Peca
│ tex? : REF → TEXTURA
│ plano! : PlanoDeCorte
├──────────────────────────────────────────────────────
│ plano!.cfg = cfg? ∧ plano!.pecas = pecas? ∧ plano!.tex = tex?
└──────────────────────────────────────────────────────
```

`Empacotar` não fixa o algoritmo: **qualquer** implementação cujo resultado satisfaz o invariante de `PlanoDeCorte` é correta. Otimalidade (menor `nChapas`) é objetivo, não invariante — medida por benchmark (RNF-001) e por `corte_aproveitamento_ratio`.

```
ESTRATEGIA ::= rapida | otimizadaV1
empacotar : ESTRATEGIA → (ConfigChapa × 𝔽 Peca × (REF → TEXTURA) → PlanoDeCorte)   -- função TOTAL

-- (Z32) nunca piorar (SPEC-002 R11)
∀ c, ps, tx • let o == empacotar otimizadaV1 (c, ps, tx); r == empacotar rapida (c, ps, tx) •
    o.nChapas < r.nChapas ∨ (o.nChapas = r.nChapas ∧ areaUltima o ≤ areaUltima r)

-- (Z33) determinismo (SPEC-002 R10, R15): empacotar é função; o resultado depende só da entrada,
-- nunca de relógio, de fonte aleatória externa ou do ambiente (navegador × servidor)
∀ e : ESTRATEGIA; x₁, x₂ : ConfigChapa × 𝔽 Peca × (REF → TEXTURA) • x₁ = x₂ ⇒ empacotar e x₁ = empacotar e x₂
```

```
RETALHO_MINIMO == 300
┌─ Retalhos ───────────────────────────────────────────
│ plano : PlanoDeCorte
│ ret : seq (MM × MM × ℕ₁ × ℕ₁)          -- (x, y, w, h) na área útil da última chapa
├──────────────────────────────────────────────────────
│ -- (Z34) cada retalho dentro da área útil, com os dois lados ≥ mínimo,
│ -- sem tocar (com kerf) peças da última chapa nem outro retalho
│ ∀ r : ran ret • r.x + r.w ≤ SW plano.cfg ∧ r.y + r.h ≤ SH plano.cfg ∧ r.w ≥ RETALHO_MINIMO ∧ r.h ≥ RETALHO_MINIMO
│ ∀ r : ran ret; k : ran plano.col | k.chapa = plano.nChapas • occ(r) ∩ occ(k) = ∅
│ ∀ i, j : dom ret | i ≠ j • occ(ret i) ∩ occ(ret j) = ∅
└──────────────────────────────────────────────────────
```

Z33 é trivialmente verdadeira para uma função matemática; o que ela proíbe na implementação é o que transformaria `empacotar` em relação: parar por tempo, `Math.random`, `Date`, ordem de iteração não especificada. A regra de pureza do core (`pureza.test.ts`) e o teste T-SPEC-002-11 (Node × navegador) são a sua verificação.

## 5. Orçamento

```
┌─ ConfigComercial ────────────────────────────────────
│ margem, impostos, descontoVista : ℕ       -- %
│ moM2, instalacao, frete : CENTAVOS
│ parcelas : ℕ₁
├──────────────────────────────────────────────────────
│ moM2 ≥ 0 ∧ instalacao ≥ 0 ∧ frete ≥ 0
│ descontoVista ≤ 100
└──────────────────────────────────────────────────────

impEf : ℕ → ℕ
impEf i = min {i, 60}

┌─ Orcamento ──────────────────────────────────────────
│ cfg : ConfigComercial
│ matCost, fitaCost, hwCost, mo, custo : ℝ
│ comMargem, total, vista : ℝ
│ perMod : ID_MODULO ⇸ CENTAVOS
├──────────────────────────────────────────────────────
│ matCost ≥ 0 ∧ fitaCost ≥ 0 ∧ hwCost ≥ 0 ∧ mo ≥ 0
│ custo = matCost + fitaCost + hwCost + mo + cfg.instalacao + cfg.frete       -- (Z15)
│ comMargem = custo * (1 + cfg.margem / 100)                                   -- (Z16)
│ total * (1 − impEf cfg.impostos / 100) = comMargem                           -- (Z17)
│ vista = total * (1 − cfg.descontoVista / 100)                                -- (Z18)
│ Σ (ran perMod) = round(total)                                                -- (Z19) rateio fecha
│ ∀ v : ran perMod • v ≥ 0
└──────────────────────────────────────────────────────

-- Teoremas (provados à mão; verificados por teste de propriedade)
⊢ ∀ o : Orcamento • o.total ≥ o.comMargem ≥ o.custo ≥ 0                       -- (T1)
⊢ ∀ o : Orcamento • o.vista ≤ o.total                                         -- (T2)
```

### Imutabilidade do orçamento emitido

```
STATUS ::= rascunho | emitido | enviado | aprovado | recusado | expirado

┌─ OrcamentoVersionado ────────────────────────────────
│ versoes : ℕ₁ ⇸ Orcamento
│ status : ℕ₁ ⇸ STATUS
├──────────────────────────────────────────────────────
│ dom status = dom versoes
└──────────────────────────────────────────────────────

┌─ AlterarVersao ──────────────────────────────────────
│ Δ OrcamentoVersionado
│ v? : ℕ₁
│ novo? : Orcamento
├──────────────────────────────────────────────────────
│ status v? = rascunho                                   -- (Z20) pré-condição
│ versoes' = versoes ⊕ {v? ↦ novo?}
│ status' = status
└──────────────────────────────────────────────────────

┌─ Aprovar ────────────────────────────────────────────
│ Δ OrcamentoVersionado
│ v? : ℕ₁
├──────────────────────────────────────────────────────
│ status v? = enviado                                    -- (Z21)
│ status' = status ⊕ {v? ↦ aprovado}
│ versoes' = versoes                                     -- conteúdo nunca muda ao aprovar
└──────────────────────────────────────────────────────
```

Transições válidas de status (derivadas): `rascunho → emitido → enviado → (aprovado | recusado | expirado)`. Qualquer outra transição é rejeitada (`ORC_TRANSICAO_INVALIDA`).

### Créditos de IA (SPEC-006 R6)

```
┌─ CreditosIa ─────────────────────────────────────────
│ limite : EMPRESA × MES → ℕ               -- décimos de crédito (plano.creditosIa × 10)
│ debitos : EXECUCAO ⇸ (EMPRESA × MES × ℕ₁) -- cada execução debita uma vez
├──────────────────────────────────────────────────────
│ -- (Z38) nunca passa do limite do mês, e cada execução conta uma vez só
│ ∀ e : EMPRESA; m : MES •
│     Σ { x : dom debitos | debitos x = (e, m, _) • terceiro (debitos x) } ≤ limite (e, m)
└──────────────────────────────────────────────────────

Debitar ≙ [ ΔCreditosIa; x? : EXECUCAO; e? : EMPRESA; m? : MES; v? : ℕ₁; ok! : 𝔹 |
    (x? ∈ dom debitos ∧ debitos' = debitos ∧ ok! = true) ∨                         -- idempotente
    (x? ∉ dom debitos ∧ usado(e?, m?) + v? ≤ limite(e?, m?) ∧ debitos' = debitos ∪ {x? ↦ (e?, m?, v?)} ∧ ok! = true) ∨
    (x? ∉ dom debitos ∧ usado(e?, m?) + v? > limite(e?, m?) ∧ debitos' = debitos ∧ ok! = false) ]
```

### Revisão do projeto (SPEC-006 R18–R19)

```
-- (Z39) a revisão da IA só acrescenta: todo achado de regra está na revisão final, com a mesma severidade
∀ p : Projeto • let R == revisarProjeto p; F == revisaoFinal p •
    (∀ a : R • ∃ f : F • f.id = a.id ∧ f.severidade = a.severidade ∧ f.origem = regra) ∧
    (∀ f : F | f.origem = ia • f.id ∉ { a : R • a.id }) ∧
    (∀ f : F • f.modulo = null ∨ f.modulo ∈ dom p.modules)
```

### Perguntar com fontes (SPEC-006 R20)

```
[FONTE]
NAO_ENCONTREI == "Não encontrei isso nas fontes."
visivel : TENANT → ℙ FONTE
visivel t = { f : FONTE | f.tenant = t ∨ f.tenant = global }

-- (Z40) toda citação aponta para uma fonte entregue nesta pergunta e visível para a empresa;
--       sem citação, a resposta é a frase fixa; todo marcador no texto tem a sua citação
∀ q : Pergunta • let E == recuperar (q.tenant, q.texto); r == responder q •
    E ⊆ visivel q.tenant ∧
    ran r.citacoes ⊆ E ∧
    (r.citacoes = ⟨⟩ ⇔ r.texto = NAO_ENCONTREI) ∧
    marcadores r.texto ⊆ dom r.citacoes ∧
    (E = ∅ ⇒ r.texto = NAO_ENCONTREI ∧ ¬ chamouModelo q ∧ ¬ debitou q)
```

### Modelo de realidade aumentada (SPEC-008)

```
caixaDe : CenaAr × ID_MODULO → Caixa     -- caixa envolvente das malhas do módulo, sem puxadores, em metros
prof : Modulo → ℕ                        -- t se painel; d + t se há portas ou gavetas; d nos demais
largX, largZ : Modulo → ℕ                -- (w, prof) se rot ∈ {0, 180}; (prof, w) se rot ∈ {90, 270}

-- (Z45) o modelo tem as medidas do projeto (±1 mm), fica centrado em X e Z sem sair do piso,
--       e a mesma entrada gera os mesmos bytes
∀ e : EntradaAr; m : e.modulos • let c == cenaAr e; b == caixaDe (c, m.id) •
    |1000 · (b.max.x − b.min.x) − largX m| ≤ 1 ∧
    |1000 · (b.max.z − b.min.z) − largZ m| ≤ 1 ∧
    |1000 · b.max.y − (m.y + m.h)| ≤ 1 ∧
    |1000 · b.min.y − (if m.feet then 0 else m.y)| ≤ 1
∀ e : EntradaAr • let c == cenaAr e •
    |c.caixa.min.x + c.caixa.max.x| ≤ 0,001 ∧ |c.caixa.min.z + c.caixa.max.z| ≤ 0,001
∀ e : EntradaAr • escreverGlb (cenaAr e) = escreverGlb (cenaAr e) ∧ escreverUsdz (cenaAr e) = escreverUsdz (cenaAr e)
```

### Móvel na foto (SPEC-008 R17–R25)

```
Camera == [ f : ℝ; R : SO(3); t : ℝ³ | f > 0 ∧ alturaDe (R, t) > 0 ]   -- câmera acima do chão
projetar : Camera × TamanhoImagem × PontoChao → PontoImagem              -- K [R | t], centro óptico no centro da imagem
CamSintetica == [ c : Camera; img : TamanhoImagem |
    1000 ≤ alturaDe (c.R, c.t) ≤ 2500 ∧ 15 ≤ inclinacaoGraus c ≤ 75 ∧ 20 ≤ campoHorizontal (c, img) ≤ 120 ]

-- (Z46) marcação exata de um retângulo visível ⇒ a câmera volta: focal e altura com erro ≤ 1%,
--       todo ponto do chão reprojetado a ≤ 1 px; mesma entrada, mesma saída
∀ s : CamSintetica; a, b : 200 ‥ 20000; P == ⟨(0,0), (a,0), (a,b), (0,b)⟩ |
    (∀ i : 1 ‥ 4 • projetar (s.c, s.img, P i) ∈ dentro s.img) •
    let r == calibrarFoto (s.img, projetar (s.c, s.img) ∘ P, (a, b)) •
        |r.f − s.c.f| ≤ 0,01 · s.c.f ∧
        |alturaDe (r.R, r.t) − alturaDe (s.c.R, s.c.t)| ≤ 0,01 · alturaDe (s.c.R, s.c.t) ∧
        (∀ q : PontoChao | projetar (s.c, s.img, q) ∈ dentro s.img •
            ‖projetar (r, s.img, q) − projetar (s.c, s.img, q)‖ ≤ 1)
∀ e : EntradaFoto • calibrarFoto e = calibrarFoto e
```

### Rascunho por fotos (SPEC-006 R27)

```
-- (Z44) o rascunho sempre sai com medidas estimadas; com medidas estimadas não há orçamento emitido nem arquivo
--       a partir do projeto; só uma gravação de um usuário desliga a marca (a IA não escreve no projeto: R4, Z42)
∀ q : PedidoRascunho • (rascunho q).ambiente.medidasEstimadas = true
∀ p : Projeto; r : Rev | (p, r).room.medidasEstimadas •
    emitir (p, r) = erro PROJETO_MEDIDAS_ESTIMADAS ∧ exportarDoProjeto (p, r) = erro PROJETO_MEDIDAS_ESTIMADAS
∀ p : Projeto; r : Rev | (p, r).room.medidasEstimadas ∧ ¬ (p, r + 1).room.medidasEstimadas •
    autor (p, r + 1) ∈ USUARIOS_HUMANOS
```

### Sugestão de item de catálogo (SPEC-006 R26)

```
valorEm : Centavos × TEXTO → 𝔹     -- o valor aparece no texto (123,45 | 123.45 | 1.234,56 | 123 se inteiro)
precosDe : ItemSugerido → ℙ (Centavos × ℕ₁)   -- cada preço com o número da fonte citada

-- (Z43) a sugestão nunca muda a referência, nunca se diz verificada, só traz preço que está numa fonte entregue,
--       e a IA não grava nada; referência já conhecida não custa nada
∀ q : PedidoSugestao • let E == recuperar (q.tenant, q.ref ⁀ q.descricao); s == sugerir q •
    (q.ref ∈ dom (efetivo q.tenant) ⇒ s = refExistente ∧ ¬ chamouModelo q ∧ ¬ debitou q) ∧
    (s.item ≠ ∅ ⇒ s.item.ref = maiusculas q.ref ∧ s.item.source = ia-nao-verificado) ∧
    (∀ (v, n) : precosDe s.item • n ∈ dom E ∧ valorEm (v, (E n).trecho)) ∧
    ran s.citacoes ⊆ ran E ∧
    catalogo' q.tenant = catalogo q.tenant
```

### Servidor MCP (SPEC-006 R13, R25)

```
-- (Z42) nenhuma ferramenta MCP altera o estado de negócio; tudo que ela lê é da empresa do token
∀ e : Estado; c : ChamadaMcp • let (e', r) == executar (e, c) •
    negocio e' = negocio e ∧
    (∀ x : lidos (e, c) • x.tenant = c.token.tenant ∨ x.tenant = global) ∧
    (c.token.cliente ≠ CLIENTE_MCP ⇒ r = naoAutenticado)
chamadasSaida c ⊆ { (GET, p) | p ∈ ROTAS_LEITURA } ∪ { (POST, /interno/catalogo/buscar), (POST, /interno/engenharia/simular) }
```

### Mapa de compatibilidade (SPEC-006 R8, R22, R23)

```
TipoAresta ::= substitui | incompativel_com | exige
┌─ Compatibilidade ────────────────────────────────────
│ arestas : ℙ Aresta                         -- por empresa (RLS)
├──────────────────────────────────────────────────────
│ -- (Z41a) arestas bem formadas
│ ∀ a : arestas •
│     (a.tipo ≠ exige ⇒ a.de ≠ a.para) ∧
│     (a.tipo = substitui ⇒ tipo a.de = tipo a.para) ∧
│     (a.tipo = incompativel_com ⇒ a.de < a.para) ∧              -- simétrica, uma só forma
│     (a.tipo = exige ⇒ tipo a.de ∈ {dobradica, corredica} ∧ a.para = ∅)
│ ∀ a, b : arestas | a ≠ b • chave a ≠ chave b                   -- sem duplicata
│ chave a = (a.tipo, a.de, a.para, a.requisito.tipo)
└──────────────────────────────────────────────────────

-- (Z41b) substitutos nunca pioram o módulo
∀ r : REF; m : Modulo; c : CAMPO | m.c = r • ∀ s : substitutos(r, m, c) •
    s ≠ r ∧ s ∈ dom catalogo ∧ tipo s = tipo r ∧
    (∀ o : refs m \ {r} • ¬ incompativel(s, o)) ∧ cumpre(s, m) ∧
    #substitutos(r, m, c) ≤ 5

-- (Z41c) trocar pelo substituto não cria achado novo da R22 no mesmo campo
∀ a : revisarProjeto p | a.troca ≠ ∅ • ∀ s : a.troca.substitutos •
    let p' == p ⊕ {a.modulo ↦ p.modules a.modulo ⊕ {a.troca.campo ↦ s.ref}} •
    ¬ (∃ a' : revisarProjeto p' • a'.codigo = a.codigo ∧ a'.modulo = a.modulo ∧ a.troca.campo ∈ camposDe a')
```

## 6. Isolamento de tenant

```
┌─ Repositorio ────────────────────────────────────────
│ dono : ID_PROJETO ⇸ TENANT
└──────────────────────────────────────────────────────

┌─ LerProjeto ─────────────────────────────────────────
│ Ξ Repositorio
│ tenant? : TENANT
│ id? : ID_PROJETO
│ resp! : RESPOSTA
├──────────────────────────────────────────────────────
│ (id? ∈ dom dono ∧ dono id? = tenant?) ⇒ resp! = ok
│ (id? ∉ dom dono ∨ dono id? ≠ tenant?) ⇒ resp! = naoEncontrado     -- (Z22) não revela existência
└──────────────────────────────────────────────────────
```

### Equipe da empresa (SPEC-007 R23, ADR-0020)

```
[USUARIO]
PAPEL ::= dono | projetista | producao | leitura

┌─ Equipe ─────────────────────────────────────────────
│ empresa : USUARIO ⇸ TENANT                  -- (Z24) cada usuário pertence a UMA empresa (função)
│ papeis  : USUARIO ⇸ ℙ₁ PAPEL                -- só membros: quem tem autorização no projeto (R23a)
│ ativos  : ℙ USUARIO                         -- definiram a senha (pendentes e inativos ficam de fora)
├──────────────────────────────────────────────────────
│ dom papeis ⊆ dom empresa ∧ ativos ⊆ dom empresa
│ ∀ t : ran empresa •
│   ∃ u : ativos • empresa u = t ∧ dono ∈ papeis u  -- (Z23) toda empresa tem ao menos um dono ativo
└──────────────────────────────────────────────────────

┌─ AlterarPapeis ──────────────────────────────────────
│ Δ Equipe
│ ator?, alvo? : USUARIO
│ novos? : ℙ₁ PAPEL
├──────────────────────────────────────────────────────
│ ator? ∈ ativos ∧ dono ∈ papeis ator?
│ alvo? ∈ dom empresa ∧ empresa alvo? = empresa ator?  -- (Z25) só na própria empresa; senão naoEncontrado
│ papeis' = papeis ⊕ {alvo? ↦ novos?}
│ empresa' = empresa ∧ ativos' = ativos
└──────────────────────────────────────────────────────

┌─ Remover ────────────────────────────────────────────
│ Δ Equipe
│ ator?, alvo? : USUARIO
├──────────────────────────────────────────────────────
│ ator? ∈ ativos ∧ dono ∈ papeis ator?
│ alvo? ∈ dom papeis ∧ empresa alvo? = empresa ator?   -- (Z25)
│ papeis' = {alvo?} ⩤ papeis ∧ ativos' = ativos \ {alvo?}
│ empresa' = {alvo?} ⩤ empresa                          -- o e-mail fica livre (R23d)
└──────────────────────────────────────────────────────

┌─ Convidar ───────────────────────────────────────────
│ Δ Equipe
│ ator? : USUARIO; novo? : USUARIO; novos? : ℙ₁ PAPEL
├──────────────────────────────────────────────────────
│ ator? ∈ ativos ∧ dono ∈ papeis ator?
│ novo? ∉ dom empresa                                   -- senão EQUIPE_EMAIL_EM_USO (Z24)
│ empresa' = empresa ∪ {novo? ↦ empresa ator?}
│ papeis' = papeis ∪ {novo? ↦ novos?} ∧ ativos' = ativos  -- pendente até definir a senha
└──────────────────────────────────────────────────────
```

A pré-condição de `AlterarPapeis` e de `Remover` inclui, por cálculo, **preservar Z23**. Quando `alvo?` é o único dono ativo da empresa e `dono ∉ novos?`, a operação é recusada com `EQUIPE_ULTIMO_DONO`. `Convidar` cria `u ∉ dom empresa` com `empresa' u = empresa ator?`, o que preserva Z24 e Z25.

### Assinatura e cobrança (SPEC-007 R9–R11, ADR-0021)

```
PLANO ::= bronze | prata | ouro                      -- v1.5 (2026-12-06)
CICLO ::= mensal | anual
SITUACAO ::= cortesia | ativa | carencia | teste | expirada
[COBRANCA, TRANSACAO]
CARENCIA == 7 dias

┌─ Assinatura ─────────────────────────────────────────
│ cortesia : 𝔹
│ fimTeste : INSTANTE
│ planoPago : PLANO;  fimPago : INSTANTE ∪ {⊥}
│ creditadas : COBRANCA ⇸ TRANSACAO               -- cobranças já creditadas e a transação de cada uma
│ excluirAoFimDoTeste : 𝔹                          -- gravado no cadastro (Termos v2026-12); nunca muda depois
├──────────────────────────────────────────────────────
│ creditadas ∈ COBRANCA ⤔ TRANSACAO                -- (Z30) injetiva: cada transação credita uma vez, cada cobrança uma vez
└──────────────────────────────────────────────────────

efetivo : Assinatura × INSTANTE → (PLANO ∪ {⊥}) × SITUACAO     -- (Z29) função total de (estado, agora)
efetivo(a, t) =
  (ouro, cortesia)       se a.cortesia
  (a.planoPago, ativa)   senão, se a.fimPago ≠ ⊥ ∧ t ≤ a.fimPago
  (a.planoPago, carencia) senão, se a.fimPago ≠ ⊥ ∧ t ≤ a.fimPago + CARENCIA
  (bronze, teste)        senão, se t < a.fimTeste
  (⊥, expirada)          senão

┌─ Creditar ───────────────────────────────────────────
│ Δ Assinatura
│ c? : COBRANCA; x? : TRANSACAO; plano? : PLANO; ciclo? : CICLO; agora? : INSTANTE
│ confirmado? : 𝔹                                   -- payment_check: paid ∧ amount = valor(c?)
├──────────────────────────────────────────────────────
│ confirmado? ∧ c? ∉ dom creditadas ∧ x? ∉ ran creditadas   -- senão: nada muda (idempotente)
│ creditadas' = creditadas ∪ {c? ↦ x?}
│ fimPago' ≥ agora? + duracao ciclo?                -- (Z31) quem paga recebe pelo menos o ciclo inteiro
│ (fimPago = ⊥ ∨ plano? = planoPago) ⇒
│     fimPago' = max(agora?, fimPago, fimTeste) + duracao ciclo?
│ planoPago' = plano?
└──────────────────────────────────────────────────────

┌─ PodeCrescer ────────────────────────────────────────
│ Ξ Assinatura
│ recurso? : {projetosNoMes, usuarios, consultasIa}; emUso? : ℕ; agora? : INSTANTE
├──────────────────────────────────────────────────────
│ first(efetivo(θAssinatura, agora?)) ≠ ⊥                            -- senão PLANO_EXPIRADO
│ emUso? < limite(first(efetivo(θAssinatura, agora?)), recurso?)   -- senão PLANO_LIMITE_* (R9c)
│ -- (Z48) projetosNoMes = projetos criados no mês de agora? (fuso de Brasília); arquivar não devolve a vaga
└──────────────────────────────────────────────────────
```

- Z29 torna o plano efetivo uma **função pura** do estado e do relógio: nenhum job muda status. O mesmo cálculo roda no servidor e mostra o aviso no app.
- Z30 é garantido no banco por `UNIQUE (cobranca)` e `UNIQUE (transacao)` na tabela de créditos, na mesma transação que estende `fimPago`.
- Z31 vale também na troca de plano: os dias convertidos são ≥ 0, então o fim nunca fica antes de `agora + ciclo`.

```
EXCLUSAO_ESPERA == 24 h
nuncaPagou a == dom a.creditadas = ∅
excluivel : Assinatura × INSTANTE → 𝔹
excluivel(a, t) = a.excluirAoFimDoTeste ∧ ¬ a.cortesia ∧ nuncaPagou a ∧ t ≥ a.fimTeste + EXCLUSAO_ESPERA

-- (Z47) só é excluída a empresa de teste que nunca pagou, 24 h depois do fim do teste; a exclusão
--       é idempotente, apaga tudo da empresa (e só dela) e um pagamento confirmado antes a impede
∀ e : Empresa; t : INSTANTE • excluir (e, t) ≠ ∅ ⇒ excluivel (assinatura e, t)
∀ e : Empresa; t : INSTANTE | excluivel (assinatura e, t) •
    let s' == excluir (e, t) • dadosDe (s', e) = ∅ ∧ (∀ o : Empresa | o ≠ e • dadosDe (s', o) = dadosDe (s, o))
∀ e : Empresa; t : INSTANTE • excluir (excluir (e, t), t) = excluir (e, t)

-- (Z49) ninguém é excluído sem o e-mail aceito pelo provedor pelo menos 23 h antes, e cada aviso é registrado uma vez
AVISO ::= teste_acabando | exclusao_24h
avisoAceito : Empresa × AVISO ⇸ INSTANTE
∀ e : Empresa; t : INSTANTE • excluir (e, t) ≠ ∅ ⇒
    (e, exclusao_24h) ∈ dom avisoAceito ∧ t ≥ avisoAceito (e, exclusao_24h) + 23 h
```

- Z47 é testado com empresas aleatórias (cortesia, pagas, antigas sem a marca, em teste, com o teste vencido há menos e há mais de 24 h): só as excluíveis somem, as vizinhas ficam intactas e rodar duas vezes dá o mesmo estado.
- Implementação (F8.2): `excluir` é a função `assinatura.excluir_conta_de_teste` (migração 15). Ela avalia `excluivel` de novo com a assinatura travada. `nuncaPagou a` quer dizer sem plano pago e sem crédito registrado. `dadosDe` cobre toda tabela com `tenant_id`: se uma tabela ficar fora da lista, a função recusa. Uma confirmação de pagamento em andamento (trava da empresa) faz `excluir (e, t) = s`, sem efeito nesta volta.
- Implementação (F8.4): `avisoAceito` é a tabela `assinatura.aviso_exclusao` (migração 16), com chave (empresa, tipo) e `aceito_em` sempre do relógio do banco. A função de exclusão confere Z49 com a assinatura travada e, além disso, espera a hora anunciada no e-mail.

### Flecha de prateleira (SPEC-001 R20–R25)

```
USO ::= livros | louca | roupas | decoracao
NIVEL ::= nenhum | atencao | critico

┌─ FlechaPrateleira ───────────────────────────────────
│ L, W, t : ℕ₁                 -- vão, profundidade, espessura (mm)
│ E : ℝ⁺                       -- MPa
│ q : ℝ⁺                       -- N/mm (carga linear do uso)
│ δ : ℝ⁺
│ nivel : NIVEL
├──────────────────────────────────────────────────────
│ δ = 5 q L⁴ / (384 E (W t³ / 12))
│ nivel = critico ⇔ δ > L / 150                         -- (Z26)
│ nivel = atencao ⇔ L / 300 < δ ≤ L / 150
│ nivel = nenhum  ⇔ δ ≤ L / 300
└──────────────────────────────────────────────────────
```

Propriedades derivadas (testadas com fast-check):
- **Z27 (monotonia):** δ cresce estritamente com `L` e `q` e decresce estritamente com `t`, `W` e `E`. O nível nunca melhora quando o vão aumenta ou a carga sobe.
- **Z28 (sugestão correta):**
  - a espessura sugerida, aplicada, leva o nível a `nenhum`;
  - o vão máximo sugerido também;
  - a espessura sugerida é a menor das disponíveis com essa propriedade.

## 7. Pré-condições calculadas (resumo)

| Operação | Pré-condição | Erro quando falha |
|---|---|---|
| `gerarPecas` | `m ∈ Modulo` (invariante de Modulo) | `MODULO_PARAMETRO_INVALIDO` |
| `Empacotar` | `cfg ∈ ConfigChapa` ∧ grupo homogêneo (Z14) | `CORTE_CONFIG_INVALIDA` |
| Exportar produção | `sobra = ∅` | `PRODUCAO_PLANO_COM_SOBRA` |
| Emitir orçamento | todo `REF` usado tem preço ∧ `sobra = ∅` | `ORC_ITEM_SEM_PRECO`, `ORC_CORTE_COM_SOBRA` |
| `AlterarVersao` | `status v? = rascunho` | `ORC_JA_EMITIDO` |
| `Aprovar` | `status v? = enviado` | `ORC_TRANSICAO_INVALIDA` |
| `AlterarPapeis`, `Remover` | Z23 preservado após a operação | `EQUIPE_ULTIMO_DONO` |
| `PodeCrescer` (criar, duplicar e importar projeto; convidar; debitar consulta de IA) | plano efetivo ≠ nenhum ∧ uso < limite do plano efetivo (desarquivar não passa por aqui) | `PLANO_EXPIRADO`, `PLANO_LIMITE_PROJETOS`, `PLANO_LIMITE_USUARIOS`, `IA_LIMITE_PLANO` (429) |
| `Creditar` | confirmado no servidor ∧ cobrança e transação inéditas | sem efeito (idempotente) |

## 8. Mapeamento Z → testes de propriedade

Cada invariante vira uma propriedade executada com **fast-check** (TS) e, no `ia-svc`, **Hypothesis** (Python) quando o Python reimplementa ou valida estruturas.

| Invariante | Propriedade | Arquivo |
|---|---|---|
| Z1–Z5 | `fc.property(arbModulo, m => checaPecas(m, gerarPecas(m)))` | `packages/core/test/pecas.prop.test.ts` |
| Z6 | monotonia de `canecos` em `fc.nat()` | `packages/core/test/ferragens.prop.test.ts` |
| Z7–Z14 | `fc.property(arbCfg, arbPecas, (c, ps) => validaPlano(empacotar(ps, c)))` — 10 000 execuções no CI noturno, 500 no PR | `packages/core/test/corte.prop.test.ts` |
| Z15–Z19, T1, T2 | geradores de custos e configs; tolerância de 1 centavo | `packages/core/test/orcamento.prop.test.ts` |
| Z20–Z21 | teste baseado em modelo (`fc.commands`) da máquina de status | `services/comercial/test/orcamento-status.model.test.ts` |
| Z22 | gerador de pares de tenants × endpoints (todas as rotas registradas) | `services/projeto-svc/test/isolamento.test.ts` |
| Z32, Z33 | para cada heurística e para `otimizada-v1`: Z7–Z14; `o.nChapas ≤ r.nChapas`; duas execuções iguais; mesmo resultado no Node e no navegador (E2E) | `packages/core/test/corte-otimizado.prop.test.ts`, `apps/web/e2e/corte.spec.ts` |
| Z34 | retalhos de qualquer plano válido: dentro da área útil, lados ≥ 300, disjuntos (com kerf) das peças e entre si | `packages/core/test/retalhos.prop.test.ts` |
| Z35, Z36 | módulos válidos com `s32` e `minifix`: furos dentro da peça; tambores = Ø 8 de topo = Ø 5 de minifix = `HAF-MINIFIX` | `packages/core/test/furacao.prop.test.ts` |
| Z39 | projetos aleatórios × respostas aleatórias do modelo (falso): achados de regra preservados; IA nunca repete id de regra; módulo citado existe | `services/ia-svc/tests/test_revisar.py` |
| Z40 | conjuntos de fontes aleatórios × respostas aleatórias do modelo (falso, com citações e marcadores inventados): citações ⊆ fontes entregues; marcadores ⊆ citações; sem citação ⇔ frase fixa; sem fonte ⇒ modelo e débito não chamados | `services/ia-svc/tests/test_perguntar.py` |
| Z40 (RLS) | duas empresas com fichas distintas: a busca de uma nunca devolve trecho da outra; trechos globais aparecem para ambas | `services/projeto-svc/test/conhecimento.test.ts` |
| Z46 | câmeras sintéticas (altura 1–2,5 m, inclinação 15°–75°, campo 20°–120°) × retângulos 200–20 000 mm: focal e altura com erro ≤ 1%; reprojeção ≤ 1 px; determinismo | `packages/core/test/foto.prop.test.ts` |
| Z45 | módulos aleatórios válidos × rotações 0/90/180/270 × com e sem pés: caixa de cada módulo = medidas ±1 mm; conjunto centrado em X e Z; duas execuções com bytes iguais; GLB sem erros no validador da Khronos | `packages/core/test/ar.prop.test.ts`, `packages/core/test/ar-glb.test.ts` |
| Z44 | projetos aleatórios com e sem `medidasEstimadas` × emissão e exportação de produção: recusa ⇔ marca ligada; rascunho falso sempre com a marca | `services/projeto-svc/test/medidas-estimadas.test.ts`, `services/producao-svc/test/medidas-estimadas.test.ts`, `services/ia-svc/tests/test_rascunho_fotos.py` |
| Z43 | fontes aleatórias × respostas aleatórias do modelo (falso, com preços, citações e refs inventados): ref = a pedida; `source = ia-nao-verificado`; todo preço que sobra está no trecho da fonte citada; citações ⊆ fontes; ref conhecida ⇒ modelo e débito não chamados; o cliente HTTP falso nunca recebe escrita | `services/ia-svc/tests/test_sugerir_item.py` |
| Z42 | toda ferramenta MCP × entradas aleatórias: o cliente HTTP falso só recebe chamadas da lista permitida (método + caminho), sempre com o token do usuário; token de outro cliente → 401 | `services/ia-svc/tests/test_mcp.py` |
| Z41a | arestas aleatórias (tipos, refs do catálogo, requisitos): `validarAresta` aceita só as bem formadas; normaliza `incompativel_com` para `de < para` | `packages/core/test/compatibilidade.prop.test.ts` |
| Z41b, Z41c | módulos e mapas aleatórios: cada substituto cumpre a Z41b; aplicar a troca não recria o achado no mesmo campo | `packages/core/test/compatibilidade.prop.test.ts` |
| Z41 (RLS) | duas empresas com mapas distintos: uma nunca lê nem apaga a aresta da outra | `services/projeto-svc/test/compatibilidade.test.ts` |
| Z38 | débitos concorrentes e repetidos em ordem aleatória: soma do mês ≤ limite; mesmo `execucaoId` debita uma vez | `services/projeto-svc/test/creditos-ia.test.ts` |
| Z37 | módulos válidos: cotas externas = medidas do módulo; cadeias somam largura e altura com valores positivos; furos da vista lateral = furos A/B da lateral esquerda | `packages/core/test/croqui.prop.test.ts` |
| Z47 | empresas aleatórias (cortesia, pagas, antigas sem a marca, em teste, vencidas há menos e há mais de 24 h) × rotina de exclusão repetida e concorrente: só as excluíveis somem, vizinhas intactas, idempotente | `services/projeto-svc/test/exclusao-teste.test.ts`, `packages/core/test/assinatura.prop.test.ts` |
| Z49 | aviso ausente, recente ou de 23 h, pagamento depois do aviso, provedor fora, repetição e concorrência: só exclui com o `exclusao_24h` aceito há 23 h; um registro por aviso | `services/projeto-svc/test/exclusao-teste.test.ts` |
| Z48 | projetos criados em instantes aleatórios em volta da virada do mês (fuso de Brasília): a vaga zera no dia 1; arquivar não devolve; desarquivar não gasta | `services/projeto-svc/test/limite-projetos.test.ts` |
| Z29, Z31 | `efetivo` total e monótono no relógio dentro de cada faixa; crédito nunca termina antes de `agora + ciclo`; conversão proporcional nunca negativa | `packages/core/test/assinatura.prop.test.ts` |
| Z30 | webhook e retorno repetidos, em ordem aleatória e concorrentes: um crédito por cobrança e por transação | `services/projeto-svc/test/assinatura.test.ts` |
| Z23–Z25 | teste baseado em modelo da equipe (convidar, alterar, remover, em ordem aleatória e concorrente): sempre ≥ 1 dono ativo | `services/cadastro-svc/test/equipe.prop.test.ts` |
| Determinismo | `hash(gerarPecas(m))` no Node = no navegador (Playwright) | `apps/web/e2e/determinismo.spec.ts` |

O validador `validaPlano` é escrito **diretamente a partir de Z7–Z14** e é também usado em produção como *assertion* pós-cálculo na estratégia otimizada (defesa em profundidade): se falhar, o serviço descarta o resultado otimizado e devolve o rápido, emitindo o evento de log `corte.invariante_violada` (alerta crítico).

## 9. Verificação da especificação

- Os schemas são transcritos para LaTeX (`fuzz`/`zed-csp`) em `docs/03-notacao-z/latex/esquadro.tex` e verificados com `fuzz -t` no CI (job `z-typecheck`).
- Alternativa executável: tradução de Z7–Z14 para **Alloy 6** para busca de contraexemplos em escopo pequeno (≤ 6 peças, 2 chapas) quando o invariante for alterado.
