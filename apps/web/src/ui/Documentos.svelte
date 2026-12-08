<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import ListaMaterial from "./ListaMaterial.svelte";
  import Orcamento from "./Orcamento.svelte";
  import PlanoCorte from "./PlanoCorte.svelte";
  import Arquivos from "./Arquivos.svelte";
  import type { Conta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";

  import type { EmpresaSessao } from "../lib/empresa-sessao.svelte";
  import PainelIa from "./PainelIa.svelte";
  import Abas from "./Abas.svelte";
  import { temMedidasEstimadas } from "../lib/medidas-estimadas";

  let { editor, conta, sync, avisar, empresa }: { editor: Editor; conta?: Conta; sync?: Sincronizador; avisar?: (m: string) => void; empresa?: EmpresaSessao } = $props();
  const todasAbas = [["orc", "Orçamento"], ["mat", "Lista de material"], ["corte", "Plano de corte"], ["arq", "Arquivos e etiquetas"], ["ia", "Assistente IA"]] as const;
  // A aba é de todos os papéis (F5.3): perguntar é do dono, projetistas e produção, e a lista de fichas técnicas é de todos;
  // o painel mostra a cada papel só o que ele pode usar. Demonstração e offline veem só a dica (SPEC-006 R12).
  let escolhida = $state<(typeof todasAbas)[number][0]>("orc");
  const aba = $derived(escolhida);
  let secao: HTMLElement;
  /** A faixa de abas fica à vista no pé da tela, sob o 3D: escolher uma aba dali traz o conteúdo para cima. */
  function escolher(id: typeof escolhida) {
    escolhida = id;
    if (secao.getBoundingClientRect().top < innerHeight * 0.6) return;
    secao.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
</script>

<section class="docs" bind:this={secao} id="documentos" tabindex="-1" aria-label="Documentos do projeto">
  <div class="faixa-abas"><Abas abas={todasAbas.map(([id, rotulo]) => ({ id, rotulo, idAba: `aba-${id}`, idPainel: `painel-${id}` }))} atual={aba} rotulo="Documentos do projeto" aoEscolher={(id) => escolher(id as typeof escolhida)} /></div>
  <div class="dpane" role="tabpanel" id="painel-{aba}" aria-labelledby="aba-{aba}">
    {#if aba === "orc"}<Orcamento {editor} {conta} {sync} {avisar} {empresa} />
    {:else if aba === "mat"}<ListaMaterial {editor} />
    {:else if aba === "corte"}<PlanoCorte {editor} />
    {:else if aba === "arq"}{#if conta && sync}<Arquivos {conta} {sync} medidasEstimadas={temMedidasEstimadas(editor.projeto.room)} />{:else}<p class="hint">Os arquivos de produção são gerados no servidor.</p>{/if}
    {:else}<PainelIa {editor} {conta} {avisar} />
    {/if}
  </div>
</section>

<style>
  .faixa-abas { position: sticky; top: 0; z-index: 10; }
</style>
