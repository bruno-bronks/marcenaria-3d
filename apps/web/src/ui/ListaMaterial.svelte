<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import { brl, n1, n2 } from "../lib/formato";
  import { rolavel } from "../lib/rolavel";

  let { editor }: { editor: Editor } = $props();
  const R = $derived(editor.resultado);
  const fita = (e: readonly number[]) => ["C1", "C2", "L1", "L2"].filter((_, i) => e[i]).join(" ") || "—";
  // Um projeto passa fácil de cem peças: o filtro por módulo evita rolar tudo, principalmente no celular.
  let modulo = $state("");
  const modulos = $derived([...new Set((R?.pecas ?? []).map((p) => p.modName))]);
  const filtro = $derived(modulos.includes(modulo) ? modulo : "");   // o módulo escolhido pode ter saído do projeto
  const pecas = $derived((R?.pecas ?? []).filter((p) => !filtro || p.modName === filtro));
</script>

<!-- No celular, cada linha vira um cartão (.cartoes, prototipo.css). Os papéis ARIA são ditos porque o CSS muda o display. -->
{#if !R}
  <p class="vazio" role="status">Calculando a lista de material…</p>
{:else}
  {#if !R.pecas.length}<p class="vazio">O projeto ainda não tem peças. Adicione um módulo em Montar e a lista aparece aqui.</p>{/if}
  <section>
    <h3>Chapas e fita</h3>
    <div class="tbl-wrap cartoes" use:rolavel={"Chapas e fita"}>
    <!-- svelte-ignore a11y_no_redundant_roles -->
    <table role="table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader">Item</th><th role="columnheader">Fabricante</th><th role="columnheader">Esp.</th><th class="n" role="columnheader">Qtd.</th><th class="n" role="columnheader">Área (m²)</th><th class="n" role="columnheader">Fita (m)</th><th class="n" role="columnheader">Custo</th></tr></thead>
      <tbody role="rowgroup">
        {#each R.linhas as l (l.ref + l.t)}
          <tr role="row"><td role="cell" class="tit">{l.nome}</td><td role="cell" data-rotulo="Fabricante">{l.fab}</td><td role="cell" data-rotulo="Espessura">{l.t} mm</td><td role="cell" class="n" data-rotulo="Chapas">{n2(l.qty)}</td><td role="cell" class="n" data-rotulo="Área (m²)">{n2(l.area)}</td><td role="cell" class="n" data-rotulo="Fita (m)">{n1(l.fitaM)}</td><td role="cell" class="n" data-rotulo="Custo">{brl(l.cost + l.fitaCost)}</td></tr>
        {/each}
      </tbody>
    </table></div>
  </section>

  <section>
    <h3>Ferragens e acessórios</h3>
    <div class="tbl-wrap cartoes" use:rolavel={"Ferragens e acessórios"}>
    <!-- svelte-ignore a11y_no_redundant_roles -->
    <table role="table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader">Item</th><th role="columnheader">Referência</th><th class="n" role="columnheader">Qtd.</th><th class="n" role="columnheader">Unit.</th><th class="n" role="columnheader">Total</th></tr></thead>
      <tbody role="rowgroup">
        {#each R.ferragens as h (h.ref)}
          <tr role="row"><td role="cell" class="tit">{h.nome}</td><td role="cell" class="larga" data-rotulo="Referência">{h.ref}</td><td role="cell" class="n" data-rotulo="Qtd.">{h.q}</td><td role="cell" class="n" data-rotulo="Unitário">{brl(h.unit)}</td><td role="cell" class="n" data-rotulo="Total">{brl(h.cost)}</td></tr>
        {/each}
      </tbody>
    </table></div>
  </section>

  <section>
    <div class="cab">
      <h3>Peças ({R.pecas.length})</h3>
      {#if modulos.length > 1}
        <div class="filtro"><label for="mat-modulo">Módulo</label>
          <select id="mat-modulo" value={filtro} onchange={(e) => (modulo = e.currentTarget.value)}><option value="">Todos</option>{#each modulos as m (m)}<option value={m}>{m}</option>{/each}</select></div>
      {/if}
    </div>
    <div class="tbl-wrap cartoes pecas" use:rolavel={"Peças"}>
    <!-- svelte-ignore a11y_no_redundant_roles -->
    <table role="table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader">Código</th><th role="columnheader">Peça</th><th class="n" role="columnheader">C × L × E</th><th role="columnheader">Módulo</th><th role="columnheader">Material</th><th role="columnheader">Fita</th><th role="columnheader">Usinagem</th></tr></thead>
      <tbody role="rowgroup">
        {#each pecas as p (p.code)}
          <tr role="row"><td role="cell" class="cod">{p.code}</td><td role="cell" class="peca">{p.nome}</td><td role="cell" class="n med">{p.L}×{p.W}×{p.t}</td><td role="cell" class="mod">{p.modName}</td><td role="cell" class="mat">{p.mat}</td><td role="cell" class="fita">{fita(p.edges)}</td><td role="cell" class="usi">{p.ops.length || ""}</td></tr>
        {/each}
      </tbody>
    </table></div>
    <p class="hint">Para baixar a lista de corte, o DXF e as etiquetas, abra a aba Arquivos e etiquetas.</p>
  </section>
{/if}

<style>
  section + section { margin-top: 28px; }
  .n { text-align: right; font-variant-numeric: tabular-nums; }
  .cab { display: flex; align-items: center; justify-content: space-between; gap: 8px 16px; flex-wrap: wrap; margin-bottom: 8px; }
  .cab h3 { margin: 0; }
  .filtro { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .filtro select { max-width: 220px; }
  @media (max-width: 767.98px) {
    .cartoes td.larga { grid-column: 1 / -1; }
    /* Peças: duas linhas por peça, com o código à esquerda (o mesmo da etiqueta) e a medida à direita. */
    .pecas tr { display: flex; flex-wrap: wrap; gap: 0 10px; padding: 8px 0; }
    .pecas td { font-size: 13px; color: var(--muted); }
    .pecas :is(.cod, .peca, .med) { color: var(--ink); font-size: 15px; font-weight: 600; }
    .pecas .cod { flex: 0 0 46px; }
    .pecas .peca { flex: 1 1 calc(100% - 190px); }
    .pecas .med { white-space: nowrap; font-weight: 400; }
    .pecas .mod { margin-left: 56px; }
    .pecas .fita::before { content: "fita "; }
    .pecas .usi:empty { display: none; }
    .pecas .usi::after { content: " usin."; }
  }
</style>
