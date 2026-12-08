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
  import { rolavel } from "../lib/rolavel";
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
  function verResumo() {
    const alvo = document.getElementById("orc-resumo");
    alvo?.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    alvo?.focus({ preventScroll: true });
  }
  const ajustes: [keyof ConfigProjeto, string, string, number][] = [
    ["moM2", "Mão de obra", "R$/m²", 1], ["margem", "Margem de lucro", "%", 1], ["impostos", "Impostos", "%", 0.5],
    ["instalacao", "Instalação", "R$", 10], ["frete", "Frete", "R$", 10], ["descontoVista", "Desconto à vista", "%", 0.5],
    ["parcelas", "Parcelas", "x", 1], ["perdaFita", "Perda de fita", "%", 1], ["prazo", "Prazo de entrega", "dias", 1],
    ["validade", "Validade da proposta", "dias", 1], ["garantia", "Garantia", "meses", 1],
  ];
</script>

{#if !R}
  <p class="vazio" role="status">Calculando o orçamento…</p>
{:else}
  <div class="orc">
    <section class="totbox" id="orc-resumo" tabindex="-1" aria-label="Resumo do orçamento">
      <span class="lab">Preço de venda</span>
      <div class="big" data-testid="total">{brl(R.total)}</div>
      <p class="hint">ou {S.parcelas}× de {brl(R.total / Math.max(1, S.parcelas))} · à vista {brl(R.vista)}</p>
      <div class="contas">
        <div class="totline"><span>Materiais</span><span>{brl(R.matCost + R.fitaCost + R.hwCost)}</span></div>
        <div class="totline"><span>Mão de obra</span><span>{brl(R.mo)}</span></div>
        <div class="totline"><span>Instalação e frete</span><span>{brl(S.instalacao + S.frete)}</span></div>
        <div class="totline b"><span>Custo</span><span>{brl(R.custo)}</span></div>
        <div class="totline"><span>Lucro ({S.margem}%)</span><span>{brl(R.comMargem - R.custo)}</span></div>
        <div class="totline"><span>Impostos ({Math.min(S.impostos, 60)}%)</span><span>{brl(R.total - R.comMargem)}</span></div>
        <div class="totline b"><span>Total</span><span>{brl(R.total)}</span></div>
      </div>
      {#if R.temSobra}<p class="note" role="alert">Há peças maiores que a chapa (veja o Plano de corte). O orçamento não pode ser emitido assim.</p>{/if}
    </section>
    <div class="detalhes">
      {#if conta && sync}<VersoesOrcamento projetoId={editor.projeto.id} {conta} {sync} {avisar} bloqueado={R.temSobra} medidasEstimadas={temMedidasEstimadas(editor.projeto.room)} />{/if}
      <section aria-labelledby="orc-modulos">
      <h3 id="orc-modulos">Valor por módulo</h3>
      {#if !R.perMod.length}<p class="vazio">O projeto ainda não tem módulos. Adicione o primeiro em Montar e o preço aparece aqui.</p>
      {:else}
      <div class="tbl-wrap" use:rolavel={"Valor por módulo"}>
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
      {/if}
      </section>
      <section aria-labelledby="orc-ajustes">
      <div class="sub-linha">
        <h3 class="sub" id="orc-ajustes">Ajustes comerciais</h3>
        {#if padrao}<button class="btn" type="button" onclick={usarPadraoDaEmpresa} title="Copia o padrão comercial da empresa para este projeto">Usar o padrão da empresa</button>{/if}
      </div>
      <div class="settings">
        {#each ajustes as [chave, rotulo, unidade, passo] (chave)}
          <CampoNumero {rotulo} {unidade} {passo} min={0} valor={Number(S[chave])} aoAlterar={(v) => editor.alterarConfig({ [chave]: v })} />
        {/each}
      </div>
      </section>
    </div>
    <!-- Compacta: o total acompanha quem está mexendo nos ajustes, sem rolar de volta. -->
    <div class="total-fixo"><span>Total <b>{brl(R.total)}</b></span><button class="btn" type="button" onclick={verResumo}>Ver resumo</button></div>
  </div>
{/if}

<style>
  .orc { display: grid; gap: 28px; align-items: start; }
  .detalhes { display: grid; gap: 28px; min-width: 0; }
  .detalhes > section { min-width: 0; }
  .totbox { padding: 18px; border-radius: 8px; }
  .totbox:focus { outline: none; }
  .big { font-family: "Barlow Condensed", sans-serif; font-size: 44px; font-weight: 700; }
  .contas { margin-top: 12px; padding-top: 8px; border-top: 1px solid var(--line); }
  .sub-linha { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .sub-linha .sub { margin: 0 auto 0 0; }
  .settings { margin-top: 12px; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 12px; align-items: end; }
  .n { text-align: right; font-variant-numeric: tabular-nums; }
  .total-fixo { position: sticky; bottom: 0; z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 -12px -32px; padding: 6px 12px; background: var(--surface); border-top: 1px solid var(--line); }
  .total-fixo b { font-size: 18px; font-variant-numeric: tabular-nums; }
  @media (max-width: 767.98px) { th, td { padding-inline: 8px; } td:first-child { white-space: normal; } }
  @media (min-width: 768px) {
    .orc { grid-template-columns: minmax(250px, 340px) minmax(0, 1fr); gap: 32px; }
    .totbox { position: sticky; top: 72px; }
    .total-fixo { display: none; }
  }
</style>
