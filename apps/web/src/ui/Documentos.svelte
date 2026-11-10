<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import ListaMaterial from "./ListaMaterial.svelte";
  import Orcamento from "./Orcamento.svelte";
  import PlanoCorte from "./PlanoCorte.svelte";
  import Arquivos from "./Arquivos.svelte";
  import type { Conta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";

  import type { EmpresaSessao } from "../lib/empresa-sessao.svelte";

  let { editor, conta, sync, avisar, empresa }: { editor: Editor; conta?: Conta; sync?: Sincronizador; avisar?: (m: string) => void; empresa?: EmpresaSessao } = $props();
  const abas = [["orc", "Orçamento"], ["mat", "Lista de material"], ["corte", "Plano de corte"], ["arq", "Arquivos e etiquetas"], ["ia", "Assistente IA"]] as const;
  let aba = $state<(typeof abas)[number][0]>("orc");
</script>

<section class="docs" id="documentos" tabindex="-1" aria-label="Documentos do projeto">
  <div class="dtabs" role="tablist" aria-label="Documentos do projeto">
    {#each abas as [id, rotulo] (id)}
      <button type="button" role="tab" id="aba-{id}" aria-controls="painel-{id}" aria-selected={aba === id} onclick={() => (aba = id)}>{rotulo}</button>
    {/each}
  </div>
  <div class="dpane" role="tabpanel" id="painel-{aba}" aria-labelledby="aba-{aba}">
    {#if aba === "orc"}<Orcamento {editor} {conta} {sync} {avisar} {empresa} />
    {:else if aba === "mat"}<ListaMaterial {editor} />
    {:else if aba === "corte"}<PlanoCorte {editor} />
    {:else if aba === "arq"}{#if conta && sync}<Arquivos {conta} {sync} />{:else}<p class="hint">Os arquivos de produção são gerados no servidor.</p>{/if}
    {:else}<p class="hint">O assistente de IA volta com o serviço próprio (F5): a chave do modelo fica no servidor, e toda proposta passa pela validação do core antes de chegar a você.</p>
    {/if}
  </div>
</section>
