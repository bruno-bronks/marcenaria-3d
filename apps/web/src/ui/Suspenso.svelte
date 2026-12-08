<script lang="ts">
  // Menu suspenso de ações (SPEC-009 R6): botão com aria-expanded e uma lista de botões e links comuns. Fecha com Esc, toque
  // fora, saída do foco e escolha; o foco volta ao botão ANTES da ação, para que um diálogo aberto por ela também o devolva.
  import { tick, type Snippet } from "svelte";
  import Icone from "./Icone.svelte";

  let { id, rotulo, nomeAcessivel, soIcone = false, botao, itens, classe = "" }: {
    id: string;
    /** Texto do botão (ou use `botao` para um conteúdo próprio). */
    rotulo?: string;
    /** Nome da lista e, se o botão não tiver texto (`soIcone`), dele também. */
    nomeAcessivel?: string;
    soIcone?: boolean;
    botao?: Snippet;
    classe?: string;
    /** Recebe `escolher(acao)`: fecha o menu, devolve o foco e executa. */
    itens: Snippet<[(acao?: () => unknown) => void]>;
  } = $props();

  let aberto = $state(false);
  let raiz = $state<HTMLDivElement>();
  let gatilho = $state<HTMLButtonElement>();

  function fechar(devolverFoco: boolean) { aberto = false; if (devolverFoco) gatilho?.focus(); }
  function escolher(acao?: () => unknown) { fechar(true); acao?.(); }
  function aoTeclar(e: KeyboardEvent) {
    if (!aberto || e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();                       // o atalho global (limpar a seleção) vê que o Esc já foi usado
    fechar(true);
  }
  async function aoTeclarNoGatilho(e: KeyboardEvent) {
    if (e.key !== "ArrowDown") return;
    e.preventDefault();
    aberto = true;
    await tick();
    raiz?.querySelector<HTMLElement>(".pop button, .pop a")?.focus();
  }
</script>

<svelte:document onkeydown={aoTeclar} onpointerdown={(e) => { if (aberto && !raiz?.contains(e.target as Node)) fechar(false); }} />

<div class="suspenso" bind:this={raiz} onfocusout={(e) => { if (e.relatedTarget && !raiz?.contains(e.relatedTarget as Node)) aberto = false; }}>
  <button class="btn gatilho {classe}" type="button" bind:this={gatilho} aria-label={soIcone ? nomeAcessivel : undefined} aria-expanded={aberto} aria-controls={aberto ? id : undefined}
    onclick={() => (aberto = !aberto)} onkeydown={aoTeclarNoGatilho}>
    {#if botao}{@render botao()}{:else}{rotulo}{/if}
    <span class="seta" class:virada={aberto}><Icone nome="seta" tamanho={14} /></span>
  </button>
  {#if aberto}
    <div class="pop" {id} role="group" aria-label={nomeAcessivel ?? rotulo}>{@render itens(escolher)}</div>
  {/if}
</div>

<style>
  .suspenso { position: relative; flex: none; }
  .gatilho { min-height: 38px; }
  .gatilho[aria-expanded="true"] { background: var(--surface2); border-color: var(--muted); }
  .seta { color: var(--muted); transition: transform .15s; }
  .seta.virada { transform: rotate(180deg); }
  .pop { position: absolute; right: 0; top: calc(100% + 8px); z-index: 40; min-width: 232px; padding: 6px; background: var(--surface);
    border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 10px 30px rgba(10, 15, 16, .18); }
  @media (prefers-reduced-motion: reduce) { .seta { transition: none; } }
</style>
