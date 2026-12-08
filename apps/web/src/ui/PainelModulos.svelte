<script lang="ts">
  import { TIPOS_MODULO, buscarItem, type TipoModulo } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { ICONES_MODULO } from "../lib/icones";
  import { medidas } from "../lib/formato";
  import AvisosEstruturais from "./AvisosEstruturais.svelte";
  import RevisaoTecnica from "./RevisaoTecnica.svelte";

  let { editor }: { editor: Editor } = $props();
  const tipos = Object.keys(TIPOS_MODULO) as TipoModulo[];
  const catalogo = $derived(editor.catalogo);
</script>

<div class="sec">
  <h3>Adicionar módulo</h3>
  <div class="modgrid">
    {#each tipos as t (t)}
      {@const T = TIPOS_MODULO[t]}
      <button class="modbtn" type="button" onclick={() => editor.adicionarModulo(t)}>
        <svg viewBox="0 0 60 44" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">{@html ICONES_MODULO[t]}</svg>
        <b>{T.nome}</b><small>{medidas(T.w, T.h, T.d)}</small>
      </button>
    {/each}
  </div>
</div>

<div class="sec">
  <h3>Módulos do projeto</h3>
  <ul class="plist" aria-label="Módulos do projeto">
    {#each editor.projeto.modules as m (m.id)}
      <li>
        <button type="button" class="item" aria-current={editor.selecao.moduloId === m.id ? "true" : undefined} onclick={() => editor.selecionar(m.id)}>
          <span class="pswatch" style:background={buscarItem(catalogo, m.matF)?.cor ?? "#ccc"}></span>
          <span>{m.nome}</span><span class="d">{medidas(m.w, m.h)}</span>
        </button>
      </li>
    {:else}
      <li class="vazio">Nenhum módulo ainda.</li>
    {/each}
  </ul>
</div>

<AvisosEstruturais {editor} />
<RevisaoTecnica {editor} />

<style>
  .plist li { padding: 1px 0; }
  .item { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 38px; background: none; border: 0; border-radius: 4px; padding: 6px; cursor: pointer; text-align: left; color: inherit; }
  .item .d { margin-left: auto; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
  .item[aria-current="true"] { font-weight: 600; background: var(--surface2); box-shadow: inset 3px 0 var(--pencil); }
  .item:hover { background: var(--surface2); }
  .vazio { color: var(--muted); padding: 6px 4px; }
</style>
