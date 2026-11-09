# ADR-0017 — producao-svc: exportações síncronas, sem banco próprio, impressão pelo navegador

- Status: Aceito
- Data: 2026-11-09
- Refina: [SPEC-005](../../02-spec-driven/specs/SPEC-005-exportacoes-producao.md) R3 e §5–§6 para a VPS compartilhada ([ADR-0013](ADR-0013-k3s-minimo-vps-compartilhada.md))
- Requisitos: RF-050, RF-051, RF-052, RF-053, RF-054

## Contexto
A SPEC-005 prevê jobs assíncronos, arquivos guardados no MinIO e PDF gerado no servidor (Gotenberg/Chromium). Na VPS compartilhada, cada contêiner pesa. Um Chromium headless sozinho ocupa 300–500 MB, e o teto de memória do k3s já precisou subir uma vez (F2.3). Ao mesmo tempo, CSV, DXF, etiquetas e proposta são gerados em milissegundos a partir do `@esquadro/core`.

## Decisão
1. **`producao-svc` sem banco próprio.** Ele lê o projeto no `projeto-svc` repassando o access token do usuário. O isolamento entre empresas continua garantido pelo RLS do `projeto-svc`, e o `producao-svc` também valida o JWT (assinatura, `iss`, `aud`, `exp`) antes de qualquer chamada.
2. **Exportações rápidas são síncronas:** `GET /v1/exportacoes/{tipo}?projetoId=&rev=` devolve o arquivo direto. A `rev` é obrigatória: se o projeto mudou, a resposta é `409 PROJETO_REVISAO_DIFERENTE`, e o arquivo nunca sai de uma versão diferente da que o usuário vê (SPEC-005 R1). Jobs (`POST /v1/exportacoes` → 202) ficam para o book e os lotes (F2.5b).
3. **Etiquetas e proposta em HTML pronto para imprimir** (CSS `@page`, A4 3 × 8 e térmica 100 × 50 mm). O "Salvar como PDF" do navegador gera o PDF. O QR é gerado no servidor, em SVG, sem dado pessoal do cliente.
4. **Permissões por papel (minimização, LGPD):**
   - arquivos de produção (CSV, DXF, etiquetas): `dono`, `projetista`, `producao`;
   - arquivos comerciais, com nome e telefone do cliente (proposta, WhatsApp): só `dono` e `projetista`.
5. **Identidade compartilhada:** a validação do JWT e as regras de papel saem do `projeto-svc` para o pacote `@esquadro/identidade`, usado pelos dois serviços. É código de segurança, então fica uma cópia só.

## Consequências
- (+) Um contêiner leve (~60 MB), sem banco, sem MinIO e sem Chromium; arquivos reproduzíveis (SPEC-005 R5).
- (+) O operador da produção não vê dados pessoais do cliente.
- (−) O PDF depende do navegador do usuário. A tipografia pode variar entre navegadores; o layout é fixado por CSS de impressão.
- (−) O catálogo próprio da empresa ainda está só no navegador (até a F2.4). O servidor calcula com o catálogo base, e itens próprios aparecem pela referência. **Resolvido na F2.4.**

## Confirmação
Testes do `producao-svc`:
- T-SPEC-005-01 a 06: BOM e 14 colunas, camadas e `$INSUNITS`, furo de peça rotacionada, 422 com sobra, QR decodificado igual à URL e sem dado pessoal, SHA-256 idênticos;
- 409 com revisão diferente;
- 403 para `producao` na proposta.

O DXF é auditado no CI com `ezdxf`.
