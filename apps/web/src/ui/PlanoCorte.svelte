<script lang="ts">
  import type { ConfigProjeto } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { pct } from "../lib/formato";
  import { resumoDoCorte } from "../lib/calculo";
  import { faixa } from "../lib/faixa.svelte";
  import { rolavel } from "../lib/rolavel";
  import Icone from "./Icone.svelte";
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

  // Visor da chapa (SPEC-009 R14): tela cheia, com ampliação, as chapas em sequência e a lista das peças. No celular já abre
  // ampliado: na largura da tela, as medidas não se leem.
  let visor = $state<HTMLDialogElement>();
  let vendo = $state<number | null>(null);
  let zoom = $state(1);
  const todas = $derived((R?.grupos ?? []).flatMap((g, gi) => g.chapas.map((_, i) => ({ gi, i }))));
  const vista = $derived.by(() => { if (vendo === null || !todas.length) return null; const n = Math.min(vendo, todas.length - 1); return { n, ...todas[n]! }; });
  function ampliar(gi: number, i: number) {
    vendo = todas.findIndex((c) => c.gi === gi && c.i === i);
    zoom = faixa.compacta ? 2 : 1;
    visor?.showModal();
  }
</script>

<!-- `grande`: a versão ampliada escreve o código em todas as peças, de pé nas estreitas. O papel é sempre claro, nos dois temas,
     como nas etiquetas: a cor do material fica fiel e o texto, legível. -->
{#snippet desenho(gi: number, i: number, grande = false)}
  {@const g = R!.grupos[gi]!}
  {@const ch = g.chapas[i]!}
  {@const ret = i === g.chapas.length - 1 ? g.retalhos : []}
  {@const hachura = `hachura-retalho-${gi}${grande ? "-g" : ""}`}
  <svg class="chapa" viewBox="-10 -10 {S.sheetL + 20} {S.sheetW + 20}" role="img" aria-label="Chapa {i + 1} de {g.nome} com {ch.colocacoes.length} peças{ret.length ? ` e ${ret.length} ${ret.length === 1 ? "retalho" : "retalhos"}` : ""}">
    {#if ret.length}<defs><pattern id={hachura} width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="40" stroke="#5D6A6D" stroke-width="6" /></pattern></defs>{/if}
    <rect x="0" y="0" width={S.sheetL} height={S.sheetW} fill="#fff" stroke="#5D6A6D" stroke-width="4" />
    <rect x={g.trim} y={g.trim} width={S.sheetL - 2 * g.trim} height={S.sheetW - 2 * g.trim} fill="none" stroke="#D2D8D5" stroke-width="3" stroke-dasharray="20 14" />
    {#each ch.colocacoes as c (c.code)}
      {@const p = porCodigo.get(c.code)}
      {@const x = c.x + g.trim}
      {@const y = c.y + g.trim}
      {@const pequeno = Math.min(c.w, c.h) < 300}
      <g>
        <rect {x} {y} width={c.w} height={c.h} fill={g.cor} fill-opacity=".55" stroke="#1C2628" stroke-width="3" />
        {#if grande}
          {@const emPe = c.h > c.w * 1.2 && c.w < 420}
          {@const comp = emPe ? c.h : c.w}
          {@const larg = emPe ? c.w : c.h}
          {@const fs = Math.max(34, Math.min(84, larg * 0.5, comp / 4.5))}
          {@const med = p && larg > 170 && comp > 330}
          <g class="txt" transform="translate({x + c.w / 2} {y + c.h / 2}){emPe ? ' rotate(-90)' : ''}">
            <text y={med ? -fs * 0.5 : 0} font-size={fs} font-weight="600">{c.code}</text>
            {#if med && p}<text y={fs * 0.6} font-size={fs * 0.75}>{p.L}×{p.W}{c.rot ? " ↻" : ""}</text>{/if}
          </g>
        {:else if c.w > 230 && c.h > 120}
          <g class="txt" transform="translate({x + c.w / 2} {y + c.h / 2})">
            <text y={pequeno ? 0 : -FS * 0.35} font-size={pequeno ? Math.min(FS * 0.8, Math.min(c.w, c.h) * 0.7) : FS} font-weight="600">{c.code}</text>
            {#if !pequeno && p && c.w > 430}<text y={FS * 0.7} font-size={FS * 0.7}>{p.L}×{p.W}{c.rot ? " ↻" : ""}</text>{/if}
          </g>
        {/if}
      </g>
    {/each}
    {#each ret as r, k (k)}
      <g class="retalho" data-testid={grande ? undefined : "retalho"}>
        <rect x={r.x + g.trim} y={r.y + g.trim} width={r.w} height={r.h} fill="url(#{hachura})" fill-opacity=".5" stroke="#5D6A6D" stroke-width="4" stroke-dasharray="24 12" />
        <g class="txt" transform="translate({r.x + g.trim + r.w / 2} {r.y + g.trim + r.h / 2})"><text font-size={Math.min(FS * (grande ? 0.6 : 0.75), r.h * 0.3, r.w / 5)}><tspan x="0" dy="-.55em">Retalho</tspan> <tspan x="0" dy="1.1em">{r.w}×{r.h}</tspan></text></g>
      </g>
    {/each}
  </svg>
{/snippet}

{#if !R}
  <p class="vazio" role="status">Calculando o plano de corte…</p>
{:else}
  {#if !R.pecas.length}<p class="vazio">O projeto ainda não tem peças para cortar. Adicione um módulo em Montar e as chapas aparecem aqui.</p>{/if}
  <p class="resumo" data-testid="total-chapas"><b>{total} chapas no total</b>, aproveitamento de {pct(rc.aproveitamento)}.</p>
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
  <!-- No celular, os ajustes começam fechados: quem abre o plano quer ver as chapas. -->
  <details class="ajustes" open={!faixa.compacta}>
    <summary>Ajustes da chapa e do corte</summary>
    <div class="estrategia">
      <label class="lab" for="corte-estrategia">Otimização do corte</label>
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
    <p class="hint">Chapas amadeiradas mantêm o veio no sentido do comprimento; lisas podem girar (↻).</p>
  </details>

  {#each R.grupos as g, gi (g.mat + g.t)}
    {#if g.sobra.length}
      <p class="note" role="alert">{g.nome} {g.t} mm: {g.sobra.length} peça(s) maior(es) que a área útil ({g.SW}×{g.SH}): {g.sobra.join(", ")}.</p>
    {/if}
    <div class="sheets">
      {#each g.chapas as ch, i (i)}
        <figure class="sheet">
          <h3><span>{g.nome} · {g.t} mm · chapa {i + 1}</span><span>{pct(ch.aproveitamento)}</span></h3>
          {@render desenho(gi, i)}
          <button class="btn ampliar" type="button" aria-label="Ampliar e ver peças da chapa {i + 1} de {g.nome}, {g.t} mm" onclick={() => ampliar(gi, i)}>Ampliar e ver peças</button>
        </figure>
      {/each}
    </div>
  {/each}
{/if}

<dialog class="visor" bind:this={visor} aria-labelledby="tituloChapa" onclose={() => (vendo = null)}>
  {#if R && vista}
    {@const { gi, i } = vista}
    {@const g = R.grupos[gi]!}
    <div class="cab-visor">
      <h2 id="tituloChapa">{g.nome} · {g.t} mm <small>chapa {i + 1} de {g.chapas.length}</small></h2>
      <button class="btn ghost quadrado" type="button" aria-label="Fechar" onclick={() => visor?.close()}><Icone nome="fechar" tamanho={22} /></button>
    </div>
    <div class="barra-visor">
      <button class="btn quadrado" type="button" aria-label="Chapa anterior" disabled={vista.n === 0} onclick={() => (vendo = vista.n - 1)}><span class="vira-esq"><Icone nome="seta" /></span></button>
      <span class="pos" aria-live="polite">{vista.n + 1} de {todas.length}</span>
      <button class="btn quadrado" type="button" aria-label="Próxima chapa" disabled={vista.n === todas.length - 1} onclick={() => (vendo = vista.n + 1)}><span class="vira-dir"><Icone nome="seta" /></span></button>
      <span class="sp"></span>
      <button class="btn quadrado" type="button" aria-label="Diminuir" disabled={zoom <= 1} onclick={() => (zoom = Math.max(1, zoom - 0.5))}>−</button>
      <span class="pos" aria-live="polite">{Math.round(zoom * 100)}%</span>
      <button class="btn quadrado" type="button" aria-label="Aumentar" disabled={zoom >= 4} onclick={() => (zoom = Math.min(4, zoom + 0.5))}>+</button>
    </div>
    <div class="corpo-visor" use:rolavel={"Chapa e lista de peças"}>
      {#key vista.n}<div class="folha" use:rolavel={"Desenho da chapa"}><div class="desenho" style:width="{zoom * 100}%">{@render desenho(gi, i, true)}</div></div>{/key}
      <h3>Peças desta chapa ({g.chapas[i]!.colocacoes.length})</h3>
      <div class="tbl-wrap" use:rolavel={"Peças desta chapa"}><table>
        <thead><tr><th>Código</th><th>Peça</th><th class="n">C × L (mm)</th></tr></thead>
        <tbody>
          {#each g.chapas[i]!.colocacoes as c (c.code)}
            {@const p = porCodigo.get(c.code)}
            <tr><td><b>{c.code}</b></td><td class="quebra">{p?.nome}<small>{p?.modName}</small></td><td class="n">{#if p}{p.L}×{p.W}{/if}{c.rot ? " ↻" : ""}</td></tr>
          {/each}
        </tbody>
      </table></div>
    </div>
  {/if}
</dialog>

<style>
  figure { margin: 0; display: flex; flex-direction: column; }
  .resumo { margin: 0; font-size: 17px; }
  .ajustes { margin: 14px 0 20px; padding: 0 14px; border: 1px solid var(--line); border-radius: 8px; }
  .ajustes[open] { padding-bottom: 14px; }
  .ajustes summary { padding: 8px 0; font-weight: 600; cursor: pointer; }
  .settings { margin-top: 10px; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); align-items: end; }
  .sheets { margin-bottom: 18px; grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr)); }
  .sheet h3 { margin: 0; font-size: 17px; }
  .ampliar { align-self: flex-start; margin-top: 8px; }
  .chapa { display: block; width: 100%; height: auto; }
  .txt { text-anchor: middle; dominant-baseline: central; fill: #1C2628; stroke: #fff; stroke-width: 14px; stroke-linejoin: round; paint-order: stroke; }

  .visor { position: fixed; inset: var(--topo-legal, 0px) 0 0; width: 100vw; max-width: none; height: calc(100dvh - var(--topo-legal, 0px)); max-height: none; margin: 0; border: 0; border-radius: 0; background: var(--surface); }
  .visor[open] { display: flex; flex-direction: column; }
  .cab-visor, .barra-visor { flex: none; display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 14px; border-bottom: 1px solid var(--line); }
  .cab-visor h2 { flex: 1; min-width: 0; font-size: 20px; line-height: 1.15; }
  .cab-visor small { color: var(--muted); font-size: 15px; font-weight: 500; white-space: nowrap; }
  .barra-visor { padding-left: 8px; background: var(--surface2); }
  .barra-visor .sp { flex: 1; }
  .pos { min-width: 44px; text-align: center; font-size: 14px; font-variant-numeric: tabular-nums; }
  .quadrado { flex: none; justify-content: center; min-width: 44px; min-height: 44px; padding: 0; font-size: 20px; }
  .vira-esq { rotate: 90deg; }
  .vira-dir { rotate: -90deg; }
  .corpo-visor { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 12px; }
  .folha { overflow: auto; max-height: 62dvh; border: 1px solid var(--line); background: var(--stage); }
  .corpo-visor h3 { margin: 20px 0 8px; font-size: 20px; }
  .n { text-align: right; font-variant-numeric: tabular-nums; }
  .quebra { white-space: normal; }
  .quebra small { display: block; color: var(--muted); font-size: 12px; }
  @media (min-width: 768px) { .corpo-visor { padding: 16px 24px 32px; } .folha { max-height: none; } }
  @media (min-width: 1200px) {
    /* Chapa e lista lado a lado. */
    .corpo-visor { display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) 360px; gap: 0 24px; overflow: hidden; }
    .folha { grid-area: 1 / 1 / span 2; min-height: 0; align-self: start; max-height: 100%; }
    .corpo-visor h3 { margin-top: 0; }
    .corpo-visor .tbl-wrap { overflow: auto; min-height: 0; align-self: start; max-height: 100%; }
  }
</style>
