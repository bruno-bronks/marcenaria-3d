<script lang="ts">
  import { untrack } from "svelte";
  import type { Editor } from "./lib/editor.svelte";
  import BarraTopo from "./ui/BarraTopo.svelte";
  import { criarConta } from "./lib/conta.svelte";
  import Documentos from "./ui/Documentos.svelte";
  import Inspetor from "./ui/Inspetor.svelte";
  import Palco from "./ui/Palco.svelte";
  import PainelAmbiente from "./ui/PainelAmbiente.svelte";
  import PainelCatalogo from "./ui/PainelCatalogo.svelte";
  import PainelModulos from "./ui/PainelModulos.svelte";

  let { editor, temaInicial, aoTrocarTema }: { editor: Editor; temaInicial: "light" | "dark"; aoTrocarTema: (t: "light" | "dark") => void } = $props();
  let tema = $state(untrack(() => temaInicial));   // só o valor inicial: depois o tema é do App
  let aba = $state<"mod" | "cat" | "amb">("mod");
  const conta = criarConta();
  let aviso = $state<string | null>(null);
  let timerAviso: ReturnType<typeof setTimeout> | undefined;

  function avisar(msg: string) { aviso = msg; clearTimeout(timerAviso); timerAviso = setTimeout(() => (aviso = null), 2600); }
  function trocarTema() { tema = tema === "dark" ? "light" : "dark"; aoTrocarTema(tema); }
  $effect(() => { document.documentElement.dataset.theme = tema; });
  $effect(() => { if (editor.ultimoErro) avisar(editor.ultimoErro); });

  function atalhos(e: KeyboardEvent) {
    const alvo = e.target as HTMLElement;
    if (alvo.closest("input, select, textarea")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) editor.refazer(); else editor.desfazer(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); editor.refazer(); }
    else if ((e.key === "Delete") && editor.selecao.moduloId) editor.removerModulo(editor.selecao.moduloId);
    else if (e.key === "Escape") editor.selecionar(null);
  }
</script>

<svelte:window onkeydown={atalhos} />

<BarraTopo {editor} {tema} aoTrocarTema={trocarTema} {avisar} {conta} />
<main class="ws">
  <aside class="panel left" aria-label="Montagem do projeto">
    <div class="ptabs" role="tablist" aria-label="Painéis">
      {#each [["mod", "Módulos"], ["cat", "Catálogo"], ["amb", "Ambiente"]] as [id, r] (id)}
        <button type="button" role="tab" id="ptab-{id}" aria-controls="ppane-{id}" aria-selected={aba === id} onclick={() => (aba = id as typeof aba)}>{r}</button>
      {/each}
    </div>
    <div role="tabpanel" id="ppane-{aba}" aria-labelledby="ptab-{aba}">
      {#if aba === "mod"}<PainelModulos {editor} />{:else if aba === "cat"}<PainelCatalogo {editor} />{:else}<PainelAmbiente {editor} />{/if}
    </div>
  </aside>
  <Palco {editor} {tema} />
  <aside class="panel right" aria-label="Propriedades"><Inspetor {editor} /></aside>
</main>
<Documentos {editor} />
<div class="toast" class:show={!!aviso} role="status" aria-live="polite">{aviso ?? ""}</div>
