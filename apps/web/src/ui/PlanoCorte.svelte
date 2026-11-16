<script lang="ts">
  import type { ConfigProjeto } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { pct } from "../lib/formato";
  import { resumoDoCorte } from "../lib/calculo";
  import CampoNumero from "./CampoNumero.svelte";

  let { editor }: { editor: Editor } = $props();
  const R = $derived(editor.resultado);
  const S = $derived(editor.projeto.settings);
  const porCodigo = $derived(new Map((R?.pecas ?? []).map((p) => [p.code, p])));
  const rc = $derived(resumoDoCorte(R?.grupos ?? []));
  const total = $derived(rc.chapas);
  const otimizada = $derived(S.corte === "otimizada-v1");
  const economia = $derived(rc.rapida ? rc.rapida.chapas - rc.chapas : 0);
  const totalRetalhos = $derived((R?.grupos ?? []).reduce((a, g) => a + g.retalhos.length, 0));
  const ajustes: [keyof ConfigProjeto, string, number][] = [["sheetL", "Chapa · comprimento", 10], ["sheetW", "Chapa · largura", 10], ["kerf", "Espessura da serra", 0.5], ["trim", "Refilo por lado", 1]];
  const FS = 120;
</script>

{#if R}
  <div class="estrategia">
    <label for="corte-estrategia">Otimização do corte</label>
    <select id="corte-estrategia" value={otimizada ? "otimizada-v1" : "rapida"} onchange={(e) => editor.alterarConfig({ corte: e.currentTarget.value })}>
      <option value="otimizada-v1">Otimizada: testa várias arrumações e fica com a que gasta menos chapa</option>
      <option value="rapida">Rápida: uma arrumação só</option>
    </select>
  </div>
  <div class="settings">
    {#each ajustes as [chave, rotulo, passo] (chave)}
      <CampoNumero {rotulo} {passo} min={0} valor={Number(S[chave])} aoAlterar={(v) => editor.alterarConfig({ [chave]: v })} />
    {/each}
  </div>
  <p class="hint" data-testid="total-chapas">{total} chapas no total, aproveitamento de {pct(rc.aproveitamento)}. Chapas amadeiradas mantêm o veio no sentido do comprimento; lisas podem girar (↻).</p>
  {#if rc.rapida}
    <p class="hint" data-testid="ganho-corte">
      {#if economia > 0}
        A otimização economizou {economia} {economia === 1 ? "chapa" : "chapas"}: o corte rápido usaria {rc.rapida.chapas}, com aproveitamento de {pct(rc.rapida.aproveitamento)}.
      {:else}
        O corte rápido usaria o mesmo número de chapas.
      {/if}
    </p>
  {/if}

  {#if totalRetalhos}
    <p class="hint" data-testid="retalhos">{totalRetalhos} {totalRetalhos === 1 ? "retalho aproveitável" : "retalhos aproveitáveis"} (sobras de pelo menos 300 × 300 mm na última chapa de cada material), marcados com hachura. Separe-os no corte para usar em outros projetos.</p>
  {/if}
  {#each R.grupos as g, gi (g.mat + g.t)}
    {#if g.sobra.length}
      <p class="note" role="alert">{g.nome} {g.t} mm: {g.sobra.length} peça(s) maior(es) que a área útil ({g.SW}×{g.SH}): {g.sobra.join(", ")}.</p>
    {/if}
    <div class="sheets">
      {#each g.chapas as ch, i (i)}
        {@const ret = i === g.chapas.length - 1 ? g.retalhos : []}
        <figure class="sheet">
          <h3><span>{g.nome} · {g.t} mm · chapa {i + 1}</span><span>{pct(ch.aproveitamento)}</span></h3>
          <svg viewBox="-10 -10 {S.sheetL + 20} {S.sheetW + 20}" role="img" aria-label="Chapa {i + 1} de {g.nome} com {ch.colocacoes.length} peças{ret.length ? ` e ${ret.length} ${ret.length === 1 ? "retalho" : "retalhos"}` : ""}">
            {#if ret.length}<defs><pattern id="hachura-retalho-{gi}" width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="40" stroke="var(--muted)" stroke-width="6" /></pattern></defs>{/if}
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
            {#each ret as r, k (k)}
              <g class="retalho" data-testid="retalho">
                <rect x={r.x + g.trim} y={r.y + g.trim} width={r.w} height={r.h} fill="url(#hachura-retalho-{gi})" fill-opacity=".5" stroke="var(--muted)" stroke-width="4" stroke-dasharray="24 12" />
                <text x={r.x + g.trim + r.w / 2} y={r.y + g.trim + r.h / 2} font-size={Math.min(FS * 0.8, r.h * 0.3)} text-anchor="middle" dominant-baseline="middle" fill="var(--ink)">Retalho {r.w}×{r.h}</text>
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
  .estrategia { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 14px; }
  .estrategia label { font-weight: 600; }
  .estrategia select { max-width: 100%; }
  .sheets { margin-bottom: 18px; }
</style>
