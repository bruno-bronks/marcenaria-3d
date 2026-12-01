<script lang="ts">
  // Revisão técnica grátis do projeto (F5.2, SPEC-006 R18): achados do motor de engenharia, calculados junto com o orçamento
  // no Web Worker. Funciona offline e sem login. Só informa: não altera o projeto. Discreta: o resumo fica sempre à vista e a
  // lista abre sob demanda (a lista vira o "selo de N alertas").
  import type { Editor } from "../lib/editor.svelte";
  import { resumoContagem } from "../lib/revisao";
  import ListaAchados from "./ListaAchados.svelte";

  let { editor }: { editor: Editor } = $props();

  const calculado = $derived(editor.resultado !== null);
  const achados = $derived(editor.resultado?.revisao ?? []);
  let aberta = $state(false);
</script>

<div class="sec" data-testid="revisao-tecnica">
  <h3>Revisão técnica</h3>
  {#if !calculado}
    <p class="hint" role="status">Revisando o projeto…</p>
  {:else if !achados.length}
    <p class="ok" role="status" data-testid="revisao-vazia"><span aria-hidden="true">✓</span> Nenhum alerta: as medidas do projeto estão dentro do usual.</p>
  {:else}
    <details bind:open={aberta}>
      <summary data-testid="revisao-selo">{resumoContagem(achados)}</summary>
      {#if aberta}
        <ListaAchados rotulo="Alertas da revisão técnica" {achados} modulos={editor.projeto.modules} aoSelecionar={(id) => editor.selecionar(id)} />
        <p class="hint">Revisão automática pelas regras de engenharia do Esquadro, sem custo. Ela só avisa: nada muda no projeto.</p>
      {/if}
    </details>
  {/if}
</div>

<style>
  .ok { margin: 4px 0; font-size: 13px; color: var(--ok); }
  details { display: grid; gap: 8px; }
  summary { cursor: pointer; font-size: 13px; font-weight: 600; padding: 4px 0; }
  summary:focus-visible { outline: 2px solid var(--pencil); outline-offset: 2px; }
  details[open] summary { margin-bottom: 6px; }
</style>
