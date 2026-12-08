<script lang="ts">
  // Moldura única dos painéis da empresa (SPEC-009 R13): título, Atualizar, Fechar e a área que rola. Na compacta toma a tela;
  // nas outras faixas é um painel à direita do editor (posição em editor.css). Não usa <dialog> modal de propósito: a camada
  // superior do navegador cobriria o aviso de exclusão da conta e deixaria o botão Assinar sem ação. Quem torna o editor inerte,
  // fecha com Esc, confirma o descarte e devolve o foco é o App.
  import type { Snippet } from "svelte";
  import { rolavel } from "../lib/rolavel";
  import Icone from "./Icone.svelte";

  let { id, titulo, atualizar, atualizando = false, podeAtualizar = true, aoFechar, children }: {
    id: string; titulo: string;
    atualizar?: () => unknown; atualizando?: boolean; podeAtualizar?: boolean;
    aoFechar?: () => void;
    children: Snippet;
  } = $props();
</script>

<section class="painel-lateral" {id} tabindex="-1" aria-labelledby="{id}-titulo">
  <div class="pl-cab">
    <h2 id="{id}-titulo">{titulo}</h2>
    {#if atualizar}<button class="btn ghost" type="button" disabled={atualizando || !podeAtualizar} onclick={() => atualizar()}>{atualizando ? "Atualizando…" : "Atualizar"}</button>{/if}
    {#if aoFechar}<button class="btn ghost pl-fechar" type="button" aria-label="Fechar painel" title="Fechar painel (Esc)" onclick={aoFechar}><Icone nome="fechar" tamanho={22} /></button>{/if}
  </div>
  <!-- A div de dentro é o que o rolavel observa: o conteúdo chega depois, da rede. -->
  <div class="pl-corpo" use:rolavel={"Conteúdo do painel"}><div>{@render children()}</div></div>
</section>

<style>
  .painel-lateral { display: flex; flex-direction: column; min-height: 0; background: var(--surface); container-type: inline-size; }
  .painel-lateral:focus { outline: none; }
  .pl-cab { flex: none; display: flex; align-items: center; gap: 4px; min-height: 56px; padding: 0 6px 0 16px; border-bottom: 1px solid var(--line); }
  .pl-cab h2 { flex: 1; min-width: 0; font-size: 24px; line-height: 1.1; }
  .pl-cab .btn { flex: none; min-height: 40px; }
  .pl-cab .pl-fechar { justify-content: center; min-width: 44px; min-height: 44px; padding: 0; }
  .pl-corpo { position: relative; flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 16px 16px 32px; }
  .pl-corpo:focus-visible { outline-offset: -3px; }
  @container (min-width: 520px) { .pl-cab { padding: 0 10px 0 24px; } .pl-corpo { padding: 20px 24px 40px; } }
</style>
