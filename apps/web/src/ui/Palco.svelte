<script lang="ts">
  import { onMount } from "svelte";
  import type { Editor } from "../lib/editor.svelte";
  import type { Cena, Vista } from "../viewer/cena";

  let { editor, tema }: { editor: Editor; tema: string } = $props();
  let canvas: HTMLCanvasElement;
  let cena = $state.raw<Cena | null>(null);
  let erro = $state<string | null>(null);
  let vista = $state<Vista>("3d");
  let aberto = $state(false);
  let cotas = $state(true);
  let paredes = $state(true);
  let explodir = $state(0);

  onMount(() => {
    let destruida = false;
    // three.js num chunk próprio: a UI aparece antes da cena
    import("../viewer/cena").then(({ Cena }) => {
      if (destruida) return;
      try {
        cena = new Cena(canvas, {
          aoSelecionar: (m, p) => editor.selecionar(m, p),
          // Recusado pela validação: o projeto não muda, então a cena é redesenhada e o módulo volta ao lugar.
          aoMover: (id, x, z) => { if (!editor.alterarModulo(id, { x, z }).ok) cena?.atualizar(editor.projeto, editor.catalogo); },
        });
      }
      catch { erro = "Este navegador não conseguiu iniciar a visualização 3D (WebGL). Os demais painéis funcionam normalmente."; }
    });
    return () => { destruida = true; cena?.destruir(); };
  });

  $effect(() => { cena?.atualizar(editor.projeto, editor.catalogo); });
  $effect(() => { cena?.selecionar(editor.selecao.moduloId); });
  $effect(() => { cena?.definirAbertura(aberto); });
  $effect(() => { cena?.definirCotas(cotas); });
  $effect(() => { cena?.definirParedes(paredes); });
  $effect(() => { cena?.definirExplodir(explodir); });
  $effect(() => { void tema; cena?.atualizarTema(); });
  const mudarVista = (v: Vista) => { vista = v; cena?.definirVista(v); };
</script>

<section class="stage" aria-label="Visualização 3D">
  <canvas bind:this={canvas} aria-label="Cena 3D do projeto. Use a lista de módulos para navegar pelo teclado."></canvas>
  <div class="tools">
    <div class="tgroup" role="group" aria-label="Vista">
      {#each [["3d", "3D"], ["frente", "Frente"], ["planta", "Planta"]] as [v, r] (v)}
        <button type="button" aria-pressed={vista === v} onclick={() => mudarVista(v as Vista)}>{r}</button>
      {/each}
    </div>
    <div class="tgroup" role="group" aria-label="Exibição">
      <button type="button" aria-pressed={aberto} onclick={() => (aberto = !aberto)}>Abrir portas</button>
      <button type="button" aria-pressed={cotas} onclick={() => (cotas = !cotas)}>Cotas</button>
      <button type="button" aria-pressed={paredes} onclick={() => (paredes = !paredes)}>Paredes</button>
    </div>
    <label class="explode">Explodir <input type="range" min="0" max="1" step="0.01" bind:value={explodir} /></label>
  </div>
  {#if erro}<div class="empty3d" role="status">{erro}</div>
  {:else if !editor.projeto.modules.length}<div class="empty3d">Adicione um módulo pela lista à esquerda.</div>{/if}
  <div class="stage-info">Arraste para girar · role para aproximar · clique numa peça para selecionar · arraste o módulo selecionado para movê-lo (Esc cancela)</div>
</section>

<style>
  canvas { display: block; width: 100%; height: 100%; touch-action: none; }
</style>
