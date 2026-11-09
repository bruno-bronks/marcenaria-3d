<script lang="ts">
  import type { ConfigProjeto } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { pct } from "../lib/formato";
  import CampoNumero from "./CampoNumero.svelte";

  let { editor }: { editor: Editor } = $props();
  const R = $derived(editor.resultado);
  const S = $derived(editor.projeto.settings);
  const porCodigo = $derived(new Map((R?.pecas ?? []).map((p) => [p.code, p])));
  const total = $derived((R?.grupos ?? []).reduce((a, g) => a + g.chapas.length, 0));
  const ajustes: [keyof ConfigProjeto, string, number][] = [["sheetL", "Chapa · comprimento", 10], ["sheetW", "Chapa · largura", 10], ["kerf", "Espessura da serra", 0.5], ["trim", "Refilo por lado", 1]];
  const FS = 120;
</script>

{#if R}
  <div class="settings">
    {#each ajustes as [chave, rotulo, passo] (chave)}
      <CampoNumero {rotulo} {passo} min={0} valor={Number(S[chave])} aoAlterar={(v) => editor.alterarConfig({ [chave]: v })} />
    {/each}
  </div>
  <p class="hint" data-testid="total-chapas">{total} chapas no total. Chapas amadeiradas mantêm o veio no sentido do comprimento; lisas podem girar (↻).</p>

  {#each R.grupos as g (g.mat + g.t)}
    {#if g.sobra.length}
      <p class="note" role="alert">{g.nome} {g.t} mm: {g.sobra.length} peça(s) maior(es) que a área útil ({g.SW}×{g.SH}): {g.sobra.join(", ")}.</p>
    {/if}
    <div class="sheets">
      {#each g.chapas as ch, i (i)}
        <figure class="sheet">
          <h3><span>{g.nome} · {g.t} mm · chapa {i + 1}</span><span>{pct(ch.aproveitamento)}</span></h3>
          <svg viewBox="-10 -10 {S.sheetL + 20} {S.sheetW + 20}" role="img" aria-label="Chapa {i + 1} de {g.nome} com {ch.colocacoes.length} peças">
            <rect x="0" y="0" width={S.sheetL} height={S.sheetW} fill="var(--surface)" stroke="var(--muted)" stroke-width="4" />
            <rect x={g.trim} y={g.trim} width={S.sheetL - 2 * g.trim} height={S.sheetW - 2 * g.trim} fill="none" stroke="var(--line)" stroke-width="3" stroke-dasharray="20 14" />
            {#each ch.colocacoes as c (c.code)}
              {@const p = porCodigo.get(c.code)}
              {@const x = c.x + g.trim}
              {@const y = c.y + g.trim}
              {@const pequeno = Math.min(c.w, c.h) < 300}
              <g>
                <rect {x} {y} width={c.w} height={c.h} fill={g.cor} fill-opacity=".55" stroke="#1C2628" stroke-width="3" />
                {#if c.w > 230 && c.h > 120}
                  <text x={x + c.w / 2} y={y + c.h / 2 - (pequeno ? 0 : FS * 0.35)} font-size={pequeno ? Math.min(FS * 0.8, Math.min(c.w, c.h) * 0.7) : FS} text-anchor="middle" dominant-baseline="middle" fill="#1C2628" font-weight="600">{c.code}</text>
                  {#if !pequeno && p}
                    <text x={x + c.w / 2} y={y + c.h / 2 + FS * 0.7} font-size={FS * 0.7} text-anchor="middle" dominant-baseline="middle" fill="#1C2628">{p.L}×{p.W}{c.rot ? " ↻" : ""}</text>
                  {/if}
                {/if}
              </g>
            {/each}
          </svg>
        </figure>
      {/each}
    </div>
  {/each}
{/if}

<style>
  figure { margin: 0; }
  .sheets { margin-bottom: 18px; }
</style>
