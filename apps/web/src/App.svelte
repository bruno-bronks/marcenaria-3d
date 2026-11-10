<script lang="ts">
  import { tick, untrack } from "svelte";
  import PainelProducao from "./ui/PainelProducao.svelte";
  import type { Editor } from "./lib/editor.svelte";
  import BarraTopo from "./ui/BarraTopo.svelte";
  import type { Conta } from "./lib/conta.svelte";
  import type { Sincronizador } from "./lib/sincronizador.svelte";
  import type { CatalogoNuvem } from "./lib/catalogo-nuvem";
  import type { EstadoSessao } from "./lib/sessao";
  import Documentos from "./ui/Documentos.svelte";
  import Inspetor from "./ui/Inspetor.svelte";
  import Palco from "./ui/Palco.svelte";
  import PainelAmbiente from "./ui/PainelAmbiente.svelte";
  import PainelCatalogo from "./ui/PainelCatalogo.svelte";
  import PainelModulos from "./ui/PainelModulos.svelte";

  let { editor, conta, sync, catalogoNuvem, temaInicial, aoTrocarTema }: {
    editor: Editor; conta: Conta; sync: Sincronizador; catalogoNuvem?: CatalogoNuvem; temaInicial: "light" | "dark"; aoTrocarTema: (t: "light" | "dark") => void;
  } = $props();
  let tema = $state(untrack(() => temaInicial));   // só o valor inicial: depois o tema é do App
  let aba = $state<"mod" | "cat" | "amb">("mod");
  let aviso = $state<string | null>(null);
  let timerAviso: ReturnType<typeof setTimeout> | undefined;

  let producaoAberta = $state(false);

  /** O painel Produção fica abaixo dos Documentos: abre, rola até ele e põe o foco lá. */
  async function abrirProducao() {
    producaoAberta = true;
    await tick();
    const alvo = document.getElementById("producao");
    if (!alvo) return;
    const suave = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    alvo.scrollIntoView({ behavior: suave ? "smooth" : "auto", block: "start" });
    alvo.focus({ preventScroll: true });
  }
  function avisar(msg: string) { aviso = msg; clearTimeout(timerAviso); timerAviso = setTimeout(() => (aviso = null), 2600); }
  function trocarTema() { tema = tema === "dark" ? "light" : "dark"; aoTrocarTema(tema); }
  $effect(() => { document.documentElement.dataset.theme = tema; });
  $effect(() => { if (editor.ultimoErro) avisar(editor.ultimoErro); });
  // Catálogo da empresa (F2.4): cópia local primeiro (preços certos na hora), depois a nuvem.
  async function carregarCatalogo(e: EstadoSessao | null) {
    if (!catalogoNuvem) return;
    if (e === null) { const c = await catalogoNuvem.ultimaCopia(); if (c) editor.definirCatalogoEmpresa(c); return; }   // offline
    if (!e.autenticado || !e.organizacao) { editor.definirCatalogoEmpresa([]); return; }                             // demonstração
    const cache = await catalogoNuvem.emCache(e.organizacao);
    if (cache) editor.definirCatalogoEmpresa(cache);
    const r = await catalogoNuvem.carregar(e.organizacao);
    if (Array.isArray(r)) editor.definirCatalogoEmpresa(r);
  }
  $effect(() => { const e = conta.estado; if (e !== "carregando") untrack(() => void carregarCatalogo(e)); });
  // Sincroniza ao entrar/sair e ao trocar de projeto
  $effect(() => { void conta.autenticado; void editor.projeto.id; untrack(() => sync.agendar(0)); });
  $effect(() => {
    const ouvir = (e: Event) => avisar((e as CustomEvent<string>).detail);
    addEventListener("esquadro:aviso", ouvir);
    return () => removeEventListener("esquadro:aviso", ouvir);
  });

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

<BarraTopo {editor} {tema} aoTrocarTema={trocarTema} {avisar} {conta} {sync} aoAbrirProducao={abrirProducao} />
<main class="ws">
  <aside class="panel left" aria-label="Montagem do projeto">
    <div class="ptabs" role="tablist" aria-label="Painéis">
      {#each [["mod", "Módulos"], ["cat", "Catálogo"], ["amb", "Ambiente"]] as [id, r] (id)}
        <button type="button" role="tab" id="ptab-{id}" aria-controls="ppane-{id}" aria-selected={aba === id} onclick={() => (aba = id as typeof aba)}>{r}</button>
      {/each}
    </div>
    <div role="tabpanel" id="ppane-{aba}" aria-labelledby="ptab-{aba}">
      {#if aba === "mod"}<PainelModulos {editor} />{:else if aba === "cat"}<PainelCatalogo {editor} {conta} nuvem={catalogoNuvem} {avisar} />{:else}<PainelAmbiente {editor} />{/if}
    </div>
  </aside>
  <Palco {editor} {tema} />
  <aside class="panel right" aria-label="Propriedades"><Inspetor {editor} /></aside>
</main>
<Documentos {editor} {conta} {sync} {avisar} />
{#if producaoAberta && conta.autenticado}<PainelProducao {conta} {avisar} aoFechar={() => (producaoAberta = false)} />{/if}
<div class="toast" class:show={!!aviso} role="status" aria-live="polite">{aviso ?? ""}</div>
