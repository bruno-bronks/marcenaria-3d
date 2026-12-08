<script lang="ts">
  // Faixa de medidas estimadas por fotos (F5.7, SPEC-006 R27 item 4; Z44). Todos os papéis veem a faixa; só dono e projetista
  // têm o botão "Conferi as medidas na obra", que pede confirmação e grava `medidasEstimadas: false` por um `ambiente.alterar`
  // comum (fica na revisão do projeto com o autor). A IA nunca desliga a marca.
  import { tick } from "svelte";
  import type { Editor } from "../lib/editor.svelte";
  import type { Conta } from "../lib/conta.svelte";
  import { papeisDaConta } from "../lib/ia";
  import { ROTULO_CONFERIR, TEXTO_FAIXA, podeConferirMedidas, temMedidasEstimadas } from "../lib/medidas-estimadas";

  let { editor, conta, avisar }: { editor: Editor; conta?: Conta; avisar?: (m: string) => void } = $props();

  let dialogo = $state<HTMLDialogElement>();
  let botao = $state<HTMLButtonElement>();
  const estimadas = $derived(temMedidasEstimadas(editor.projeto.room));
  // Sem conta (demonstração, offline) o projeto é só deste navegador: quem o edita pode conferir.
  const podeConferir = $derived(!conta || conta.estado === null
    || (conta.estado !== "carregando" && (!conta.autenticado || podeConferirMedidas(papeisDaConta(conta.estado)))));
  const room = $derived(editor.projeto.room);

  function abrir() { dialogo?.showModal(); }
  async function cancelar() { dialogo?.close(); await tick(); botao?.focus(); }
  function confirmar() {
    dialogo?.close();
    const r = editor.conferirMedidas();
    avisar?.(r.ok ? "Medidas conferidas. O orçamento, a proposta e os arquivos de produção estão liberados." : "Não foi possível registrar a conferência.");
  }
</script>

{#if estimadas}
  <div class="faixa" role="region" aria-label="Medidas estimadas" data-testid="faixa-medidas-estimadas">
    <span><b>{TEXTO_FAIXA}.</b> Enquanto isso, o orçamento não é emitido e a proposta e os arquivos de produção não são gerados.</span>
    {#if podeConferir}
      <button class="btn sm acc" type="button" bind:this={botao} onclick={abrir}>{ROTULO_CONFERIR}</button>
    {/if}
  </div>
{/if}

<dialog bind:this={dialogo} aria-labelledby="conferir-titulo" aria-describedby="conferir-texto" oncancel={() => void cancelar()}>
  <div class="dlg">
    <h2 id="conferir-titulo">Conferiu as medidas na obra?</h2>
    <p id="conferir-texto">
      O ambiente está com {room.w.toLocaleString("pt-BR")} × {room.d.toLocaleString("pt-BR")} mm e pé-direito de {room.h.toLocaleString("pt-BR")} mm.
      Confirme só depois de medir na trena e corrigir o que for preciso no painel "Ambiente" e nos módulos. A conferência fica registrada no histórico do projeto com o seu nome.
    </p>
    <div class="acoes">
      <button class="btn pri" type="button" onclick={confirmar}>Sim, conferi na obra</button>
      <button class="btn" type="button" onclick={() => void cancelar()}>Ainda não</button>
    </div>
  </div>
</dialog>

<style>
  .faixa { display: flex; align-items: center; justify-content: center; gap: 10px; flex-wrap: wrap; padding: 6px 12px; font-size: 13px; line-height: 1.35;
    background: var(--surface); border-bottom: 2px solid var(--danger); color: var(--ink); }
  @media (min-width: 768px) { .faixa { flex-wrap: nowrap; padding: 6px 16px; font-size: 14px; } .faixa .btn { flex: none; } }
  dialog { border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--ink); padding: 0; width: min(520px, 94vw); }
  dialog::backdrop { background: rgba(0, 0, 0, .35); }
  .dlg { padding: 16px 18px; display: grid; gap: 10px; }
  h2 { margin: 0; font-size: 18px; }
  p { margin: 0; }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
</style>
