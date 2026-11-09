<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import { brl, n1, n2 } from "../lib/formato";

  let { editor }: { editor: Editor } = $props();
  const R = $derived(editor.resultado);
  const fita = (e: readonly number[]) => ["C1", "C2", "L1", "L2"].filter((_, i) => e[i]).join(" ") || "—";
</script>

{#if R}
  <h3>Chapas e fita</h3>
  <div class="tbl-wrap"><table>
    <thead><tr><th>Item</th><th>Fabricante</th><th>Esp.</th><th class="n">Qtd.</th><th class="n">Área (m²)</th><th class="n">Fita (m)</th><th class="n">Custo</th></tr></thead>
    <tbody>
      {#each R.linhas as l (l.ref + l.t)}
        <tr><td>{l.nome}</td><td>{l.fab}</td><td>{l.t} mm</td><td class="n">{n2(l.qty)}</td><td class="n">{n2(l.area)}</td><td class="n">{n1(l.fitaM)}</td><td class="n">{brl(l.cost + l.fitaCost)}</td></tr>
      {/each}
    </tbody>
  </table></div>

  <h3>Ferragens e acessórios</h3>
  <div class="tbl-wrap"><table>
    <thead><tr><th>Item</th><th>Referência</th><th class="n">Qtd.</th><th class="n">Unit.</th><th class="n">Total</th></tr></thead>
    <tbody>
      {#each R.ferragens as h (h.ref)}
        <tr><td>{h.nome}</td><td>{h.ref}</td><td class="n">{h.q}</td><td class="n">{brl(h.unit)}</td><td class="n">{brl(h.cost)}</td></tr>
      {/each}
    </tbody>
  </table></div>

  <h3>Peças ({R.pecas.length})</h3>
  <div class="tbl-wrap"><table>
    <thead><tr><th>Código</th><th>Módulo</th><th>Peça</th><th class="n">C × L × E</th><th>Material</th><th>Fita</th><th>Usinagem</th></tr></thead>
    <tbody>
      {#each R.pecas as p (p.code)}
        <tr><td>{p.code}</td><td>{p.modName}</td><td>{p.nome}</td><td class="n">{p.L}×{p.W}×{p.t}</td><td>{p.mat}</td><td>{fita(p.edges)}</td><td>{p.ops.length || ""}</td></tr>
      {/each}
    </tbody>
  </table></div>
  <p class="hint">Exportação de CSV, DXF e etiquetas passa a ser gerada no servidor (F2.5), sempre a partir deste mesmo cálculo.</p>
{/if}

<style>
  h3 { margin: 14px 0 6px; font-size: 17px; }
  .n { text-align: right; font-variant-numeric: tabular-nums; }
</style>
