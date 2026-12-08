<script lang="ts" module>
  export interface Aba { id: string; rotulo: string; idAba: string; idPainel: string; conta?: number }
</script>
<script lang="ts">
  // Faixa de abas que rola de lado quando não cabe: a seta no canto mostra que há mais abas, e a escolhida vem sempre à vista.
  // As setas do teclado andam entre as abas. A seta da tela é só para o dedo: pelo teclado todas as abas já são alcançáveis.
  import { tick } from "svelte";
  import { rolavel } from "../lib/rolavel";
  import Icone from "./Icone.svelte";

  let { abas, atual, rotulo, aoEscolher }: { abas: readonly Aba[]; atual: string; rotulo: string; aoEscolher: (id: string) => void } = $props();
  let faixa = $state<HTMLElement>();

  const suave = () => (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth") as ScrollBehavior;
  /** Só a faixa rola (scrollIntoView mexeria também na página). */
  function mostrar(b: HTMLElement | null | undefined) {
    if (!faixa || !b || faixa.scrollWidth <= faixa.clientWidth) return;
    faixa.scrollTo?.({ left: b.offsetLeft - (faixa.clientWidth - b.offsetWidth) / 2, behavior: suave() });
  }
  $effect(() => { const id = abas.find((a) => a.id === atual)?.idAba; void tick().then(() => mostrar(id ? document.getElementById(id) : null)); });
  function teclar(e: KeyboardEvent) {
    const passo = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!passo) return;
    e.preventDefault();
    const i = abas.findIndex((a) => a.idAba === (e.target as HTMLElement).id);
    const a = abas[(i + passo + abas.length) % abas.length]!;
    aoEscolher(a.id);
    document.getElementById(a.idAba)?.focus({ preventScroll: true });
  }
  const andar = (d: number) => faixa?.scrollBy({ left: d * faixa.clientWidth * 0.7, behavior: suave() });
</script>

<div class="abas">
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div class="dtabs" role="tablist" aria-label={rotulo} bind:this={faixa} use:rolavel onkeydown={teclar}>
    {#each abas as a (a.id)}
      <button type="button" role="tab" id={a.idAba} aria-controls={atual === a.id ? a.idPainel : undefined} aria-selected={atual === a.id} onclick={() => aoEscolher(a.id)}>{a.rotulo}{#if a.conta !== undefined}{" "}<span class="cont">{a.conta}</span>{/if}</button>
    {/each}
  </div>
  <button type="button" class="seta antes" tabindex="-1" aria-hidden="true" onclick={() => andar(-1)}><Icone nome="seta" tamanho={20} /></button>
  <button type="button" class="seta depois" tabindex="-1" aria-hidden="true" onclick={() => andar(1)}><Icone nome="seta" tamanho={20} /></button>
</div>

<style>
  .abas { position: relative; background: var(--surface); border-bottom: 1px solid var(--line); }
  .dtabs { position: relative; border-bottom: 0; scrollbar-width: none; }
  .dtabs button:focus-visible { outline-offset: -3px; }
  .cont { font-size: 12px; padding: 1px 7px; margin-left: 2px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
  .seta { position: absolute; top: 0; bottom: 0; display: none; place-items: center; width: 36px; padding: 0; border: 0; background: var(--surface); color: var(--ink); cursor: pointer; }
  .seta.antes { left: 0; border-right: 1px solid var(--line); transform: none; }
  .seta.depois { right: 0; border-left: 1px solid var(--line); }
  .seta.antes :global(svg) { transform: rotate(90deg); }
  .seta.depois :global(svg) { transform: rotate(-90deg); }
  .dtabs:global([data-mais~="antes"]) ~ .seta.antes, .dtabs:global([data-mais~="depois"]) ~ .seta.depois { display: grid; }
</style>
