# SPEC-004 — Catálogo e conectores de fornecedor

| Campo | Valor |
|---|---|
| Status | Aprovado (v1.1) — catálogo da empresa entregue na F2.4; conectores (R4–R8, R10) para quando houver API de fornecedor |
| Requisitos | RF-040…RF-045, RNF-014, RNF-021 |
| Contexto | Catálogo |
| Serviço | `catalogo-svc` |
| Fonte no protótipo | `CATALOG_BASE`, `TIPOS`, `normalizeItem`, importação CSV/JSON, `fetchConnector`, `connectorDialog` |

## 1. Objetivo
Manter, por empresa, um catálogo confiável de materiais e ferragens com preços atualizados, alimentado por importação e por integrações com fornecedores executadas com segurança no servidor.

## 2. Modelo de dados

```ts
type TipoItem = "chapa" | "fundo" | "dobradica" | "corredica" | "puxador" | "acessorio";
interface ItemCatalogo {                    // formato canônico do ROTEIRO
  ref: string;                              // maiúsculas, única por tenant
  fab: string; nome: string; tipo: TipoItem;
  cor: `#${string}`; tex: "liso" | "madeira";
  precos?: Record<EspessuraMm, Centavos>;   // chapa / fundo
  preco?: Centavos;                         // demais
  fita?: Centavos;                          // R$/m da fita compatível (chapa)
  source: "base" | "tabela" | `conector:${string}` | "ia-nao-verificado";
  fornecedorPadrao?: FornecedorId;
}
interface PrecoFornecedor { ref; fornecedorId; espessura?: Mm; valor: Centavos; vigenteDesde: Instant }
interface Conector {
  id; nome; tipo: "rest-json" | "csv-url" | "adaptador-nativo";
  baseUrl; path;                            // path com {ref}
  auth: { header: string; segredoRef: string };  // ponteiro para segredo cifrado; nunca o valor
  mapa: { ref; nome; fab?; preco; tipo?; cor? };
  status: "ok" | "erro" | "desativado"; ultimoSucesso?: Instant;
}
```

## 3. Regras

- **R1 — Catálogo base.** Todo tenant novo recebe cópia de `CATALOG_BASE` com `source = "base"`. Preços do base são **ilustrativos** e marcados como tal na UI até o tenant confirmar.
- **R2 — Normalização** (`normalizeItem`): tipo por palavras-chave (`dobra` → dobradiça, `corre|gaveta` → corrediça, `pux` → puxador, `fundo|hdf|3mm|6mm` → fundo, `chapa|mdf|mdp|painel` → chapa, senão acessório); espessura padrão 6 (fundo) ou 18; cor hex válida ou `#B9BDB8`; textura "madeira" por palavras `madeira|amadeirad|wood`; ref em maiúsculas, gerada se ausente.
- **R3 — Importação CSV.** Separador `;` se houver ao menos tantos `;` quanto `,` na 1ª linha; aspas duplas protegem separadores; cabeçalhos casados sem acento e por prefixo. Importação é transacional: relatório de linhas aceitas, rejeitadas (com motivo) e itens atualizados; nada é gravado se o usuário cancelar a pré-visualização.
- **R4 — Busca em cascata** `GET /v1/catalogo/buscar?ref=`: (1) catálogo do tenant; (2) conectores ativos do tenant, em paralelo, *timeout* 6 s cada; (3) IA (`ia-svc`), resposta marcada `ia-nao-verificado` e nunca gravada sem confirmação humana. Retorna a primeira fonte com resultado e a lista das fontes consultadas.
- **R5 — Segredos.** Credencial do conector é gravada cifrada (envelope: chave de dados AES-256-GCM, chave mestra no Kubernetes Secret selado / SOPS). A API **nunca** devolve o valor; só `segredoConfigurado: true`.
- **R6 — Rede.** Chamadas externas saem só do `catalogo-svc`, por *allowlist* de domínios por conector, bloqueando IPs privados e metadados (proteção SSRF).
- **R7 — Resiliência.** Por conector: *timeout* 6 s, 2 *retries* com *backoff* exponencial e *jitter* só para GET idempotente, *circuit breaker* (abre após 5 falhas em 60 s, meia-abertura após 30 s). Conector aberto → status `erro` e a cascata pula para a próxima fonte (RNF-014).
- **R8 — Cache.** Resultado de conector em cache por 24 h (Valkey), invalidado por sincronização.
- **R9 — Histórico de preço.** Toda mudança de preço grava `PrecoFornecedor` novo (não sobrescreve) e publica `esquadro.catalogo.preco.alterado.v1` via *outbox*.
- **R10 — Adaptador por fornecedor.** Fornecedores com API própria têm um adaptador (`adapters/out/fornecedores/<nome>.ts`) que implementa a porta `FornecedorPort` e converte para `ItemCatalogo` (Anti-Corruption Layer).

## 4. Exemplos

| ID | Entrada | Esperado |
|---|---|---|
| T-SPEC-004-01 | `normalizeItem({ tipo: "Corrediça telescópica" })` | `tipo = "corredica"`, `preco` definido, sem `precos` |
| T-SPEC-004-02 | `normalizeItem({ tipo: "MDF", nome: "Carvalho amadeirado", esp: 15, preco: 300 })` | `tipo = "chapa"`, `tex = "madeira"`, `precos = { 15: 30000 }`, `fita = 220` |
| T-SPEC-004-03 | CSV com campo `"MDF, branco"` entre aspas e separador `,` | Nome preservado com vírgula |
| T-SPEC-004-04 | Conector responde em 7 s | Erro "sem resposta em 6 s"; cascata segue para IA |
| T-SPEC-004-05 | Conector com `baseUrl = http://169.254.169.254` | Rejeitado na criação: `CONECTOR_DESTINO_PROIBIDO` |
| T-SPEC-004-06 | `GET /v1/conectores` | Nenhum campo com o valor da credencial (teste de contrato + teste de segredo) |

## 5. Erros
`CATALOGO_REF_DUPLICADA`, `CATALOGO_IMPORTACAO_INVALIDA` (com linhas), `CONECTOR_DESTINO_PROIBIDO`, `CONECTOR_INDISPONIVEL`, `CONECTOR_MAPA_INVALIDO`.

## 6. Observabilidade
Span por conector `fornecedor.chamar` (`fornecedor.nome`, `http.response.status_code`, `circuit.state`); métricas `conector_latencia_ms`, `conector_erros_total`, `catalogo_busca_fonte_total{fonte}`.

## 7. Decisões da v1.1 (F2.4, 2026-11-09)
- **Onde:** módulo `catalogo` dentro do `projeto-svc` (monolito modular), com esquema próprio no banco e código em `src/modulos/catalogo/`, extraível para um `catalogo-svc`. Decisão do produto: evita um pod a mais na VPS compartilhada (ADR-0013).
- **R1 por sobreposição:** o catálogo base não é copiado para cada empresa. O efetivo é **empresa → itens antigos deste navegador → base** (`catalogoEfetivo`); a empresa corrige o preço de referência gravando um item com a mesma `ref`.
- **Unidades:** API e banco em **centavos inteiros** (contrato); o core calcula em reais; a conversão fica na fronteira (`itemParaCentavos`/`itemDeCentavos`).
- **R2 endurecida:**
  - preço precisa ser maior que zero **depois** do arredondamento aos centavos;
  - números em formato brasileiro (`1.234,56`) — o protótipo lia 1,234;
  - item sem `ref` ganha uma ref **estável** derivada de fabricante + nome + espessura, e reimportar atualiza em vez de duplicar;
  - cor `#RGB` expandida (o próprio base tinha `#333`).
- **R3:** prévia (`confirmar=false`) e aplicação (`confirmar=true`) usam a mesma função; a linha informada é a do Excel, mesmo com linhas vazias ou quebras dentro de aspas; 5 000 linhas / 2 MB no máximo.
- **R9:** histórico append-only no banco, com a aplicação sem permissão de UPDATE/DELETE. O evento via outbox fica para quando houver NATS.
- **Exemplos** T-SPEC-004-01/02 em reais no core (`precos = { 15: 300 }`, `fita = 2,2`) e em centavos na API.

## Histórico
- v1.0 (2026-11-08) — Especificação inicial; conectores saem do navegador (RSK-01).
- v1.1 (2026-11-09) — Catálogo da empresa (§7).
