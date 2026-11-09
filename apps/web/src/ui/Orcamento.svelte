<script lang="ts">
  import type { ConfigProjeto } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { brl, medidas } from "../lib/formato";
  import CampoNumero from "./CampoNumero.svelte";
  import VersoesOrcamento from "./VersoesOrcamento.svelte";
  import type { Conta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";

  let { editor, conta, sync, avisar }: { editor: Editor; conta?: Conta; sync?: Sincronizador; avisar?: (m: string) => void } = $props();
  const R = $derived(editor.resultado);
  const S = $derived(editor.projeto.settings);
  const nomeModulo = (id: string) => editor.projeto.modules.find((m) => m.id === id);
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
      <h3 class="sub">Ajustes comerciais</h3>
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
  {#if conta && sync}<VersoesOrcamento projetoId={editor.projeto.id} {conta} {sync} {avisar} bloqueado={R.temSobra} />{/if}
{/if}

<style>
  .sub { margin: 16px 0 6px; font-size: 17px; }
  .big { font-family: "Barlow Condensed", sans-serif; font-size: 34px; font-weight: 700; }
  .n { text-align: right; font-variant-numeric: tabular-nums; }
</style>
