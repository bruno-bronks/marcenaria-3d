# Referências externas

| Campo | Valor |
|---|---|
| Status | Vivo: cada análise nova entra aqui |
| Fase do fluxo | Entrada de **REQUISITOS** e de **Melhoria contínua** (o loop de volta, ver `13-melhoria-continua/melhoria-continua.md`) |
| Saídas | Propostas candidatas (`CAND-*`) que, aprovadas, viram RF/RNF e seguem SPEC → Z → ADR → contrato → testes |
| Critério de saída de uma análise | Licença verificada, versão analisada registrada (commit), contribuição mapeada ao que já existe, limites e riscos (segurança, LGPD, desempenho) escritos, propostas com prioridade e dependências |

## Por que esta pasta existe
Projetos abertos resolvem partes do nosso problema: medir o ambiente, mostrar o móvel com realismo, explicar como ele funciona. Esta pasta registra **o que cada um ensina** e **como isso entra no Esquadro**, sem copiar código às cegas nem pular o fluxo.

Regras:
1. **Nenhuma análise vira código diretamente.** As propostas são candidatas; a decisão é do produto, e a implementação segue o fluxo obrigatório.
2. **Licença primeiro.** Código MIT pode ser portado com o aviso de autoria no arquivo. Ativos (imagens, texturas, medidas, modelos) só com licença explícita.
3. **Versão fixa.** Registrar o commit analisado: o projeto pode mudar depois.
4. **Nossas restrições valem sempre:**
   - CSP sem CDN;
   - sem Chromium na VPS (ADR-0017);
   - `core` puro e fonte única das peças;
   - LGPD.

## Análises
| Projeto | Em uma frase | Maior contribuição para o Esquadro | Licença |
|---|---|---|---|
| [3D Model Anything](3d-model-anything.md) | iPhone com LiDAR → cômodo real em Three.js, com fotos com pose | **Pré-medição do ambiente** (paredes, aberturas, esquadro) e o **projeto sobre a foto do cliente** | MIT no código; ativos da demo não |
| [Machine Skill](machine-skill.md) | Uma linha → simulação física interativa e filme, num HTML | **Validação estrutural calculada** (flecha, carga, tombamento) e o **vídeo de montagem** para a proposta | MIT |

## Síntese: onde cada proposta entra na jornada
```mermaid
flowchart LR
  A[Medição no cliente] --> B[Projeto no editor] --> C[Proposta e aprovação] --> D[Produção e montagem]
  A -.- A1[CAND-3D-01 importar RoomPlan<br/>CAND-3D-03 origem e confiança da medida]
  B -.- B1[CAND-3D-02 paredes com aberturas<br/>CAND-MS-01 validação estrutural]
  C -.- C1[CAND-3D-04 projeto sobre a foto<br/>CAND-MS-03 vídeo de montagem<br/>CAND-MS-05 materiais e estúdio]
  D -.- D1[CAND-3D-03 conferência antes da ordem<br/>CAND-MS-02 ordem de montagem]
```

## Recomendação de ordem (para decisão do produto)
1. **CAND-MS-01, validação estrutural** — em andamento: flecha de prateleira implementada (RF-014, SPEC-001 v1.2 R20–R25); corrediça, dobradiça e tombamento ficam para os próximos passos.
   - Só depende do `core` e do catálogo; nenhuma dependência externa nem dado pessoal.
   - Evita retrabalho e reclamação ("a prateleira envergou"), um diferencial técnico raro em configuradores.
2. **CAND-3D-03, origem e confiança da medida, com conferência antes da ordem de produção.**
   - Barato: é um dado novo e uma regra na liberação da ordem (F3.3).
   - Protege a produção de medida estimada, e prepara a entrada da medição por LiDAR.
3. **CAND-3D-01, importar RoomPlan.**
   - Antes da implementação, o **teste de campo**: três cozinhas medidas com LiDAR e com trena, com o erro registrado por medida. Esse número define o uso (orçar, projetar) e a tolerância da conferência.
4. **CAND-MS-02 → CAND-MS-03, ordem de montagem e vídeo da proposta.**
   - Antes do vídeo, um ADR sobre a gravação: no navegador ou num serviço fora da VPS.
5. **CAND-3D-04, projeto sobre a foto**, depois da base legal e do fluxo de consentimento para fotos do interior da casa do cliente.

Os itens de aparência (CAND-MS-04, CAND-MS-05 e CAND-MS-06) entram quando houver espaço, sempre com orçamento de desempenho medido no celular (link público).
