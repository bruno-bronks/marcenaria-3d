<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import ListaMaterial from "./ListaMaterial.svelte";
  import Orcamento from "./Orcamento.svelte";
  import PlanoCorte from "./PlanoCorte.svelte";

  let { editor }: { editor: Editor } = $props();
  const abas = [["orc", "Orçamento"], ["mat", "Lista de material"], ["corte", "Plano de corte"], ["etq", "Etiquetas"], ["ia", "Assistente IA"]] as const;
  let aba = $state<(typeof abas)[number][0]>("orc");
</script>

<section class="docs" aria-label="Documentos do projeto">
  <div class="dtabs" role="tablist" aria-label="Documentos do projeto">
    {#each abas as [id, rotulo] (id)}
      <button type="button" role="tab" id="aba-{id}" aria-controls="painel-{id}" aria-selected={aba === id} onclick={() => (aba = id)}>{rotulo}</button>
    {/each}
  </div>
  <div class="dpane" role="tabpanel" id="painel-{aba}" aria-labelledby="aba-{aba}">
    {#if aba === "orc"}<Orcamento {editor} />
    {:else if aba === "mat"}<ListaMaterial {editor} />
    {:else if aba === "corte"}<PlanoCorte {editor} />
    {:else if aba === "etq"}<p class="hint">Etiquetas com QR code serão geradas no servidor (F2.5), junto com CSV e DXF — sempre a partir do mesmo cálculo de peças.</p>
    {:else}<p class="hint">O assistente de IA volta com o serviço próprio (F5): a chave do modelo fica no servidor, e toda proposta passa pela validação do core antes de chegar a você.</p>
    {/if}
  </div>
</section>
