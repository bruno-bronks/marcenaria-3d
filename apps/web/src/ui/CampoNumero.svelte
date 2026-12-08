<script lang="ts">
  // Campo numérico com unidade. Confirma no change (blur/Enter), não a cada tecla.
  let { rotulo, valor, unidade = "mm", passo = 10, min, max, aoAlterar }: {
    rotulo: string; valor: number; unidade?: string; passo?: number; min?: number; max?: number;
    aoAlterar: (v: number) => void;
  } = $props();
  const id = `cn-${Math.random().toString(36).slice(2, 9)}`;
  function confirmar(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const v = Number(el.value.replace(",", "."));
    if (Number.isFinite(v)) aoAlterar(v); else el.value = String(valor);
  }
</script>

<div>
  <label class="lab" for={id}>{rotulo}</label>
  <div class="num">
    <input {id} type="number" inputmode="decimal" value={valor} step={passo} {min} {max} onchange={confirmar} />
    <span>{unidade}</span>
  </div>
</div>
