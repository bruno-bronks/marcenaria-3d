<script lang="ts">
  import type { Conta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";
  import { faixa } from "../lib/faixa.svelte";
  import { infoNuvem } from "../lib/status-nuvem";

  let { conta, sync }: { conta: Conta; sync: Sincronizador } = $props();
  const info = $derived(infoNuvem(conta, sync));
</script>

{#if info}
  {#if info.acao === "entrar" && !faixa.compacta}
    <button type="button" class="nuvem {info.tom}" title={info.dica} onclick={() => conta.entrar()}>
      <span class="ponto" aria-hidden="true"></span><span class="texto">{info.texto}</span>
    </button>
  {:else}
    <span class="nuvem {info.tom}" role="status" title={info.dica}><span class="ponto" aria-hidden="true"></span><span class="texto">{info.texto}</span></span>
  {/if}
{/if}

<style>
  /* Compacta: linha pequena dentro do campo do nome (só texto: o toque ali é do campo, e "Entrar" tem botão próprio na barra). */
  .nuvem { position: absolute; left: 9px; right: 4px; bottom: 4px; display: flex; align-items: center; gap: 5px; min-width: 0; padding: 0; border: 0; background: none;
    font: inherit; font-size: 11px; line-height: 14px; color: var(--muted); pointer-events: none; text-align: left; }
  .texto { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ponto { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
  .ok .ponto { background: var(--ok); }
  .atencao { color: var(--ink); }
  .atencao .ponto { background: var(--pencil); }
  @media (min-width: 768px) {
    .nuvem { position: static; flex: 0 1 auto; max-width: 220px; gap: 6px; font-size: 12px; line-height: 18px; pointer-events: auto; border: 1px solid var(--line); border-radius: 999px; padding: 3px 10px; }
    button.nuvem { cursor: pointer; }
    button.nuvem:hover { color: var(--ink); }
    @media (pointer: coarse) { button.nuvem { min-height: 44px; } }
  }
</style>
