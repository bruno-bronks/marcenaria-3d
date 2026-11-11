<script lang="ts">
  // Validação estrutural de prateleiras (RF-014, SPEC-001 R20–R25). Sem `moduloId`: lista do projeto (texto simples: o nome do módulo vai na frase);
  // com `moduloId`: detalhe do módulo selecionado. Só informa: não altera peças nem preço.
  import { buscarItem, type AvisoEstrutural } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { NIVEL_ROTULO, detalhesAviso, mensagemAviso, sugestaoTexto } from "../lib/estrutura";

  let { editor, moduloId = null }: { editor: Editor; moduloId?: string | null } = $props();

  const todos = $derived(editor.resultado?.estrutura ?? []);
  const avisos = $derived(moduloId ? todos.filter((a) => a.moduloId === moduloId) : todos);
  /** A prateleira mais carregada em relação ao limite: a sugestão dela atende as demais do módulo. */
  const pior = $derived(avisos.reduce<AvisoEstrutural | null>((p, a) => (!p || a.flecha / a.limiteAtencao > p.flecha / p.limiteAtencao ? a : p), null));
  const nomeModulo = (id: string) => editor.projeto.modules.find((m) => m.id === id)?.nome ?? "módulo";
</script>

{#snippet icone(nivel: "atencao" | "critico")}
  <svg class="ic" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    {#if nivel === "critico"}
      <polygon points="5,1 11,1 15,5 15,11 11,15 5,15 1,11 1,5" fill="currentColor" /><path d="M5.5 5.5l5 5m0-5l-5 5" stroke="var(--surface)" stroke-width="1.8" stroke-linecap="round" />
    {:else}
      <path d="M8 1.5L15 14H1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /><path d="M8 6v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /><circle cx="8" cy="12" r="1" fill="currentColor" />
    {/if}
  </svg>
{/snippet}

{#if avisos.length}
  {#if moduloId}
    <div class="sec" role="group" aria-label="Avisos de estrutura do módulo">
      <h3>Estrutura das prateleiras</h3>
      <ul class="avisos">
        {#each avisos as a (a.peca)}
          <li class={a.nivel}>
            <p class="nivel">{@render icone(a.nivel)}<b>{NIVEL_ROTULO[a.nivel]}</b></p>
            <p>{mensagemAviso(a, nomeModulo(a.moduloId))}</p>
          </li>
        {/each}
      </ul>
      {#if pior}
        <h4>{avisos.length > 1 ? `Detalhe do pior caso — ${pior.nomePeca}` : `Detalhe — ${pior.nomePeca}`}</h4>
        <dl class="det">
          {#each detalhesAviso(pior, buscarItem(editor.catalogo, pior.material)?.nome ?? pior.material) as d (d.rotulo)}
            <dt>{d.rotulo}</dt><dd>{d.valor}</dd>
          {/each}
        </dl>
        <p class="sugestao"><b>Sugestão:</b> {sugestaoTexto(pior)}</p>
        {#if pior.usoPadrao}<p class="hint">Uso considerado: padrão do tipo. Mude em “Uso das prateleiras” se for diferente.</p>{/if}
      {/if}
    </div>
  {:else}
    <div class="sec">
      <h3>Avisos de estrutura ({avisos.length})</h3>
      <ul class="avisos" aria-label="Avisos de estrutura do projeto">
        {#each avisos as a (a.moduloId + a.peca)}
          <li class={a.nivel}>
            <p class="nivel">{@render icone(a.nivel)}<b>{NIVEL_ROTULO[a.nivel]}</b></p>
            <p>{mensagemAviso(a, nomeModulo(a.moduloId))}</p>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
{/if}

<style>
  .avisos { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .avisos li { border-left: 4px solid var(--pencil); background: var(--surface2); padding: 6px 10px; font-size: 13px; }
  .avisos li.critico { border-left-color: var(--danger); }
  .avisos p { margin: 2px 0; }
  .nivel { display: inline-flex; align-items: center; gap: 6px; }
  .ic { flex: none; }
  h4 { font-size: 14px; margin: 10px 0 2px; }
  .det { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin: 6px 0; }
  .det dt { color: var(--muted); }
  .det dd { margin: 0; font-variant-numeric: tabular-nums; }
</style>
