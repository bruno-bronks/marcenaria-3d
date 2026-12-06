<script lang="ts">
  import type { ConfigProjeto } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { brl, medidas } from "../lib/formato";
  import CampoNumero from "./CampoNumero.svelte";
  import VersoesOrcamento from "./VersoesOrcamento.svelte";
  import type { Conta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";
  import type { EmpresaSessao } from "../lib/empresa-sessao.svelte";
  import { camposDoPadrao } from "../lib/empresa";
  import { temMedidasEstimadas } from "../lib/medidas-estimadas";

  let { editor, conta, sync, avisar, empresa }: { editor: Editor; conta?: Conta; sync?: Sincronizador; avisar?: (m: string) => void; empresa?: EmpresaSessao } = $props();
  const R = $derived(editor.resultado);
  const S = $derived(editor.projeto.settings);
  const nomeModulo = (id: string) => editor.projeto.modules.find((m) => m.id === id);
  /** Padrão comercial da empresa (SPEC-007 R25): só com login e depois de carregado. */
  const padrao = $derived(conta?.autenticado && empresa?.configPadrao ? camposDoPadrao(empresa.configPadrao) : null);
  /** Uma única operação do editor: entra no desfazer e na sincronização como qualquer ajuste. */
  function usarPadraoDaEmpresa() {
    if (!padrao) return;
    const mudam = (Object.keys(padrao) as (keyof ConfigProjeto)[]).filter((k) => S[k] !== padrao[k]);
    if (!mudam.length) { avisar?.("Este projeto já usa o padrão da empresa."); return; }
    if (!confirm("Substituir as condições comerciais e a chapa deste projeto pelo padrão da empresa? Você pode desfazer logo depois (Ctrl+Z).")) return;
    const r = editor.alterarConfig(padrao);
    avisar?.(r.ok ? "Padrão da empresa aplicado ao projeto" : "Não foi possível aplicar o padrão da empresa.");
  }
  const ajustes: [keyof ConfigProjeto, string, string, number][] = [
    ["moM2", "Mão de obra", "R$/m²", 1], ["margem", "Margem de lucro", "%", 1], ["impostos", "Impostos", "%", 0.5],
    ["instalacao", "Instalação", "R$", 10], ["frete", "Frete", "R$", 10], ["descontoVista", "Desconto à vista", "%", 0.5],
    ["parcelas", "Parcelas", "x", 1], ["perdaFita", "Perda de fita", "%", 1], ["prazo", "Prazo de entrega", "dias", 1],
    ["validade", "Validade da proposta", "dias", 1], ["garantia", "Garantia", "meses", 1],
  ];
</script>

{#if !R}
  <p class="hint">Calculando…</p>
{:else}
  <div class="cols2">
    <div>
      <div class="tbl-wrap">
        <table>
          <caption class="sr">Valor por módulo</caption>
          <thead><tr><th>Módulo</th><th>Medidas</th><th class="n">Valor</th></tr></thead>
          <tbody>
            {#each R.perMod as pm (pm.moduloId)}
              {@const m = nomeModulo(pm.moduloId)}
              {#if m}<tr><td>{m.nome}</td><td>{medidas(m.w, m.h, m.d)}</td><td class="n">{brl(pm.value)}</td></tr>{/if}
            {/each}
          </tbody>
        </table>
      </div>
      <div class="sub-linha">
        <h3 class="sub">Ajustes comerciais</h3>
        {#if padrao}<button class="btn sm" type="button" onclick={usarPadraoDaEmpresa} title="Copia o padrão comercial da empresa para este projeto">Usar o padrão da empresa</button>{/if}
      </div>
      <div class="settings">
        {#each ajustes as [chave, rotulo, unidade, passo] (chave)}
          <CampoNumero {rotulo} {unidade} {passo} min={0} valor={Number(S[chave])} aoAlterar={(v) => editor.alterarConfig({ [chave]: v })} />
        {/each}
      </div>
    </div>
    <div class="totbox" aria-label="Resumo do orçamento">
      <span class="lab">Preço de venda</span>
      <div class="big" data-testid="total">{brl(R.total)}</div>
      <p class="hint">ou {S.parcelas}× de {brl(R.total / Math.max(1, S.parcelas))} · à vista {brl(R.vista)}</p>
      <div class="totline"><span>Materiais</span><span>{brl(R.matCost + R.fitaCost + R.hwCost)}</span></div>
      <div class="totline"><span>Mão de obra</span><span>{brl(R.mo)}</span></div>
      <div class="totline"><span>Instalação e frete</span><span>{brl(S.instalacao + S.frete)}</span></div>
      <div class="totline"><span>Custo</span><span>{brl(R.custo)}</span></div>
      <div class="totline"><span>Lucro ({S.margem}%)</span><span>{brl(R.comMargem - R.custo)}</span></div>
      <div class="totline"><span>Impostos ({Math.min(S.impostos, 60)}%)</span><span>{brl(R.total - R.comMargem)}</span></div>
      <div class="totline b"><span>Total</span><span>{brl(R.total)}</span></div>
      {#if R.temSobra}<p class="note" role="alert">Há peças maiores que a chapa (veja o Plano de corte). O orçamento não pode ser emitido assim.</p>{/if}
    </div>
  </div>
  {#if conta && sync}<VersoesOrcamento projetoId={editor.projeto.id} {conta} {sync} {avisar} bloqueado={R.temSobra} medidasEstimadas={temMedidasEstimadas(editor.projeto.room)} />{/if}
{/if}

<style>
  .sub { margin: 16px 0 6px; font-size: 17px; }
  .sub-linha { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .sub-linha .sub { margin-right: auto; }
  .big { font-family: "Barlow Condensed", sans-serif; font-size: 34px; font-weight: 700; }
  .n { text-align: right; font-variant-numeric: tabular-nums; }
</style>
