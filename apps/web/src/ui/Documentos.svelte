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
  import { papeisDaConta, podeGerarComIa } from "../lib/ia";

  let { editor, conta, sync, avisar, empresa }: { editor: Editor; conta?: Conta; sync?: Sincronizador; avisar?: (m: string) => void; empresa?: EmpresaSessao } = $props();
  const todasAbas = [["orc", "Orçamento"], ["mat", "Lista de material"], ["corte", "Plano de corte"], ["arq", "Arquivos e etiquetas"], ["ia", "Assistente IA"]] as const;
  // Papéis sem permissão para a IA (ex.: produção) não veem a aba; demonstração e offline veem só a dica (SPEC-006 R12).
  const semIa = $derived(!!conta?.autenticado && !podeGerarComIa(papeisDaConta(conta.estado)));
  const abas = $derived(semIa ? todasAbas.filter(([id]) => id !== "ia") : todasAbas);
  let escolhida = $state<(typeof todasAbas)[number][0]>("orc");
  const aba = $derived(semIa && escolhida === "ia" ? "orc" : escolhida);
</script>

<section class="docs" id="documentos" tabindex="-1" aria-label="Documentos do projeto">
  <div class="dtabs" role="tablist" aria-label="Documentos do projeto">
    {#each abas as [id, rotulo] (id)}
      <button type="button" role="tab" id="aba-{id}" aria-controls="painel-{id}" aria-selected={aba === id} onclick={() => (escolhida = id)}>{rotulo}</button>
    {/each}
  </div>
  <div class="dpane" role="tabpanel" id="painel-{aba}" aria-labelledby="aba-{aba}">
    {#if aba === "orc"}<Orcamento {editor} {conta} {sync} {avisar} {empresa} />
    {:else if aba === "mat"}<ListaMaterial {editor} />
    {:else if aba === "corte"}<PlanoCorte {editor} />
    {:else if aba === "arq"}{#if conta && sync}<Arquivos {conta} {sync} />{:else}<p class="hint">Os arquivos de produção são gerados no servidor.</p>{/if}
    {:else}<PainelIa {editor} {conta} {avisar} />
    {/if}
  </div>
</section>
