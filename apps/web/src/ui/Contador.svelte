<script lang="ts">
  // Stepper (protótipo: stepper) para quantidades inteiras.
  let { rotulo, valor, min = 0, max, aoAlterar }: {
    rotulo: string; valor: number; min?: number; max: number; aoAlterar: (v: number) => void;
  } = $props();
</script>

<div class="field">
  <span class="lab">{rotulo}</span>
  <div class="stepper" role="group" aria-label={rotulo}>
    <button class="btn sm" type="button" aria-label="Diminuir {rotulo.toLowerCase()}" disabled={valor <= min} onclick={() => aoAlterar(valor - 1)}>−</button>
    <output aria-live="polite">{valor}</output>
    <button class="btn sm" type="button" aria-label="Aumentar {rotulo.toLowerCase()}" disabled={valor >= max} onclick={() => aoAlterar(valor + 1)}>+</button>
  </div>
</div>

<style>
  .stepper { display: inline-flex; align-items: center; gap: 6px; }
  output { min-width: 2ch; text-align: center; font-variant-numeric: tabular-nums; }
</style>
