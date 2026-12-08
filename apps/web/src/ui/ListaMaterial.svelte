<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import { brl, n1, n2 } from "../lib/formato";
  import { faixa } from "../lib/faixa.svelte";
  import { rolavel } from "../lib/rolavel";
  import Icone from "./Icone.svelte";

  let { editor }: { editor: Editor } = $props();
  const R = $derived(editor.resultado);
  const fita = (e: readonly number[]) => ["C1", "C2", "L1", "L2"].filter((_, i) => e[i]).join(" ") || "—";
  // Um projeto passa fácil de cem peças: o filtro por módulo evita rolar tudo, principalmente no celular.
  let modulo = $state("");
  const modulos = $derived([...new Set((R?.pecas ?? []).map((p) => p.modName))]);
  const filtro = $derived(modulos.includes(modulo) ? modulo : "");   // o módulo escolhido pode ter saído do projeto
  const pecas = $derived((R?.pecas ?? []).filter((p) => !filtro || p.modName === filtro));
  // No celular, as peças vêm agrupadas por módulo e recolhidas: uma tela mostra o projeto inteiro. Nas outras faixas, a tabela
  // continua corrida, para comparar colunas. Com um módulo só (ou filtrado), não há o que recolher.
  let abertos = $state<string[]>([]);
  const agrupa = $derived(faixa.compacta && !filtro && modulos.length > 1);
  const grupos = $derived(agrupa ? modulos.map((nome) => ({ nome, pecas: pecas.filter((p) => p.modName === nome) })) : [{ nome: "", pecas }]);
  const todosAbertos = $derived(modulos.every((m) => abertos.includes(m)));
  const alternar = (m: string) => (abertos = abertos.includes(m) ? abertos.filter((x) => x !== m) : [...abertos, m]);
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
    {#if agrupa}<button class="btn tudo" type="button" onclick={() => (abertos = todosAbertos ? [] : [...modulos])}>{todosAbertos ? "Recolher tudo" : "Abrir todos os módulos"}</button>{/if}
    <div class="tbl-wrap cartoes pecas" use:rolavel={"Peças"}>
    <!-- svelte-ignore a11y_no_redundant_roles -->
    <table role="table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader">Código</th><th role="columnheader">Peça</th><th class="n" role="columnheader">C × L × E</th><th role="columnheader">Módulo</th><th role="columnheader">Material</th><th role="columnheader">Fita</th><th role="columnheader">Usinagem</th></tr></thead>
      {#each grupos as g (g.nome)}
        {@const aberto = !agrupa || abertos.includes(g.nome)}
        <tbody role="rowgroup">
          {#if agrupa}
            <tr role="row" class="grupo"><th role="rowheader" scope="rowgroup" colspan="7"><button type="button" aria-expanded={aberto} onclick={() => alternar(g.nome)}><Icone nome={aberto ? "subir" : "seta"} tamanho={20} /><span>{g.nome}</span><small>{g.pecas.length} {g.pecas.length === 1 ? "peça" : "peças"}</small></button></th></tr>
          {/if}
          {#if aberto}
            {#each g.pecas as p (p.code)}
              <tr role="row"><td role="cell" class="cod">{p.code}</td><td role="cell" class="peca">{p.nome}</td><td role="cell" class="n med">{p.L}×{p.W}×{p.t}</td><td role="cell" class="mod">{p.modName}</td><td role="cell" class="mat">{p.mat}</td><td role="cell" class="fita">{fita(p.edges)}</td><td role="cell" class="usi">{p.ops.length || ""}</td></tr>
            {/each}
          {/if}
        </tbody>
      {/each}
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
    .pecas tr.grupo { display: block; padding: 0; border-bottom: 1px solid var(--line); }
    .grupo th { display: block; padding: 0; border: 0; background: none; }
    .grupo button { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 48px; padding: 4px 0; border: 0; background: none; color: var(--ink); text-align: left; white-space: normal; cursor: pointer; }
    .grupo button:focus-visible { outline-offset: -2px; }
    .grupo span { flex: 1; min-width: 0; font-size: 16px; font-weight: 600; overflow-wrap: anywhere; }
    .grupo small { font-size: 13px; font-weight: 400; color: var(--muted); }
    .tudo { width: 100%; margin-bottom: 4px; }
    .grupo ~ tr .mod { display: none; }
    .grupo ~ tr .mat { margin-left: 56px; }
    .pecas .usi:empty { display: none; }
    .pecas .usi::after { content: " usin."; }
  }
</style>
