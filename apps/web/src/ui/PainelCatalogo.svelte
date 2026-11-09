<script lang="ts">
  import { CATALOGO_BASE, TIPOS_ITEM, precoChapa, type ItemCatalogo } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { brl } from "../lib/formato";

  let { editor }: { editor: Editor } = $props();
  let busca = $state("");
  let tipo = $state<string>("todos");
  const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const itens = $derived<ItemCatalogo[]>([...editor.catalogoProprio, ...CATALOGO_BASE].filter((i) =>
    (tipo === "todos" || i.tipo === tipo) && (!busca || semAcento(`${i.ref} ${i.nome} ${i.fab}`).includes(semAcento(busca)))));
  const filtros: [string, string][] = [["todos", "Todos"], ...Object.entries(TIPOS_ITEM)];
  const preco = (i: ItemCatalogo) => (i.precos ? `${brl(precoChapa(i, 18) || precoChapa(i, 6))} / chapa` : `${brl(i.preco ?? 0)} / un.`);
</script>

<div class="sec">
  <h3>Buscar por referência</h3>
  <div class="search">
    <label class="sr" for="buscaCat">Referência, nome ou fabricante</label>
    <input id="buscaCat" class="inp" type="search" placeholder="Ex.: DTX-HAN, Freijó, Blum" bind:value={busca} />
  </div>
  <div class="chips" role="group" aria-label="Filtrar por tipo">
    {#each filtros as [k, rotulo] (k)}
      <button type="button" class="chip" aria-pressed={tipo === k} onclick={() => (tipo = k)}>{rotulo}</button>
    {/each}
  </div>
  <ul class="cat-list" aria-label="Itens do catálogo">
    {#each itens as i (i.ref)}
      <li class="cat-item">
        <span class="sw" style:background={i.cor}></span>
        <div><b>{i.nome}</b><small>{i.fab} · {i.ref}</small></div>
        <span class="preco">{preco(i)}</span>
      </li>
    {:else}
      <li class="hint">Nada encontrado.</li>
    {/each}
  </ul>
  <p class="hint">Preços do catálogo de exemplo são ilustrativos.</p>
</div>

<div class="sec">
  <h3>Fontes de dados dos fabricantes</h3>
  <p class="hint">Conectores de fornecedor e importação de tabelas passam a funcionar no servidor (catálogo por empresa, F2.4), sem chaves de API no navegador. Itens do seu catálogo próprio do protótipo já foram importados com seus projetos.</p>
</div>

<style>
  .cat-list { list-style: none; margin: 8px 0 0; padding: 0; max-height: 52vh; overflow: auto; }
  .cat-item { display: grid; grid-template-columns: 18px 1fr auto; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .cat-item small { display: block; color: var(--muted); font-size: 12px; }
  .preco { font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .chip[aria-pressed="true"] { border-color: var(--pencil); background: var(--surface2); }
</style>
