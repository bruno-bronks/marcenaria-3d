<script lang="ts">
  // Revisão técnica grátis do projeto (F5.2, SPEC-006 R18): achados do motor de engenharia, calculados junto com o orçamento
  // no Web Worker. Funciona offline e sem login. Só informa: não altera o projeto. Discreta: o resumo fica sempre à vista e a
  // lista abre sob demanda (a lista vira o "selo de N alertas").
  import type { AchadoRevisao } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { resumoContagem } from "../lib/revisao";
  import ListaAchados from "./ListaAchados.svelte";

  let { editor }: { editor: Editor } = $props();

  const calculado = $derived(editor.resultado !== null);
  const achados = $derived(editor.resultado?.revisao ?? []);
  let aberta = $state(false);

  const NOME_CAMPO = { mat: "o material do corpo", matF: "o material da frente", matB: "o material do fundo", hinge: "a dobradiça", slide: "a corrediça", handle: "o puxador" } as const;
  const avisar = (detail: string) => dispatchEvent(new CustomEvent("esquadro:aviso", { detail }));
  /** "Trocar por …" (R23): edição normal do módulo, que dá para desfazer; a revisão recalcula sozinha. */
  function trocar(a: AchadoRevisao, ref: string) {
    if (!a.moduloId || !a.troca) return;
    const r = editor.trocarReferencia(a.moduloId, a.troca.campo, a.troca.atual, ref);
    if (!r.ok) { avisar(r.erro); return; }
    const nome = a.troca.substitutos.find((s) => s.ref === ref)?.nome ?? ref;
    avisar(`Troca feita: ${NOME_CAMPO[a.troca.campo]} agora é «${nome}». Ctrl+Z desfaz.`);
  }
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
        <ListaAchados rotulo="Alertas da revisão técnica" {achados} modulos={editor.projeto.modules} aoSelecionar={(id) => editor.selecionar(id)} aoTrocar={trocar} />
        <p class="hint">Revisão automática pelas regras de engenharia do Esquadro, sem custo. Ela só avisa: nada muda no projeto até você escolher uma troca.</p>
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
