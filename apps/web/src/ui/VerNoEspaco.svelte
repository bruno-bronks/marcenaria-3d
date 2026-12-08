<script lang="ts">
  // Diálogo de tela cheia "Ver no meu espaço" (F7.2, SPEC-008 R13–R15, ADR-0029).
  // O <model-viewer> (Google, Apache-2.0) só é carregado quando este diálogo abre, num chunk à parte. O GLB (src) e o USDZ
  // (ios-src) nascem aqui, no navegador, por URLs blob:, e são revogados ao fechar. Nada vai ao servidor.
  import { onMount } from "svelte";
  import type { Modulo } from "@esquadro/core";
  import {
    AVISO_MEDIDAS_ESTIMADAS_AR, MENSAGEM_FALHA_GERAR, MENSAGEM_FALHA_VISUALIZADOR, MENSAGEM_SEM_AR, ROTULO_VER_NO_ESPACO,
    gerarArquivosAr, type CorDoItem,
  } from "../lib/ver-no-espaco";

  /** Elemento do <model-viewer> só no que este diálogo lê. */
  interface ElementoModelViewer extends HTMLElement { canActivateAR?: boolean }

  let {
    modulos, cor, moduloId, medidasEstimadas = false, aoFechar,
    carregarVisualizador = () => import("@google/model-viewer/dist/model-viewer.min.js"),
    esperaSuporteMs = 1500,
  }: {
    modulos: Modulo[];
    cor: CorDoItem;
    /** Só este módulo; ausente = o projeto inteiro (R11). */
    moduloId?: string;
    /** `room.medidasEstimadas` (R15). */
    medidasEstimadas?: boolean;
    aoFechar: () => void;
    /** Injetável para os testes: carrega (e registra) o <model-viewer> no primeiro uso. */
    carregarVisualizador?: () => Promise<unknown>;
    /** Tempo, depois do modelo carregado, para o componente confirmar que o aparelho abre a realidade aumentada. */
    esperaSuporteMs?: number;
  } = $props();

  let dialogo = $state<HTMLDialogElement>();
  let botaoFechar = $state<HTMLButtonElement>();
  let visualizador = $state<ElementoModelViewer>();
  let urlGlb = $state<string | null>(null);
  let urlUsdz = $state<string | null>(null);
  let pronto = $state(false);
  let erro = $state<string | null>(null);
  let suporte = $state<"verificando" | "sim" | "nao">("verificando");

  // Lista simples (sem $state) de propósito: ao fechar, o pai desmonta este componente no mesmo lote de atualizações, e a limpeza
  // ao destruir ainda enxergaria o valor antigo de um $state. Assim cada URL é revogada uma vez só.
  let urlsCriadas: string[] = [];
  function revogar() {
    for (const u of urlsCriadas) URL.revokeObjectURL(u);
    urlsCriadas = [];
    urlGlb = null;
    urlUsdz = null;
  }

  function fechar() {
    revogar();
    if (dialogo?.open) dialogo.close();   // devolve o foco a quem abriu
    aoFechar();
  }

  onMount(() => {
    let destruido = false;
    dialogo?.showModal();
    botaoFechar?.focus();

    const r = gerarArquivosAr({ modulos, cor }, moduloId);
    if (!r.ok) erro = r.mensagem;
    else {
      try {
        const glb = URL.createObjectURL(r.glb);
        urlsCriadas.push(glb);
        const usdz = URL.createObjectURL(r.usdz);
        urlsCriadas.push(usdz);
        urlGlb = glb;
        urlUsdz = usdz;
      } catch {
        revogar();
        erro = MENSAGEM_FALHA_GERAR;
      }
      if (!erro) {
        carregarVisualizador().then(
          () => { if (!destruido) pronto = true; },
          () => { if (!destruido) erro = MENSAGEM_FALHA_VISUALIZADOR; },
        );
      }
    }
    return () => {
      destruido = true;
      revogar();
      if (dialogo?.open) dialogo.close();
    };
  });

  // `src` e `ios-src` vão sempre como atributos: o Svelte escolhe entre atributo e propriedade conforme o elemento já esteja
  // registrado, e o <model-viewer> lê os dois pelos atributos.
  function atributos(el: HTMLElement, valores: Record<string, string>) {
    const aplicar = (v: Record<string, string>) => { for (const [k, x] of Object.entries(v)) el.setAttribute(k, x); };
    aplicar(valores);
    return { update: aplicar };
  }

  // Com o visualizador na tela: espera o modelo carregar e confere `canActivateAR`. O componente decide o modo de AR de forma
  // assíncrona (WebXR consulta o aparelho), por isso a conferência repete até o tempo acabar antes de dar o aparelho como sem AR.
  $effect(() => {
    const el = visualizador;
    if (!el) return;
    let carregou = false;
    let passos = 0;
    const aoCarregar = () => { carregou = true; };
    const aoFalhar = () => { erro = MENSAGEM_FALHA_GERAR; };
    el.addEventListener("load", aoCarregar);
    el.addEventListener("error", aoFalhar);
    const intervalo = setInterval(() => {
      if (el.canActivateAR) { suporte = "sim"; clearInterval(intervalo); return; }
      if (carregou && ++passos * 100 >= esperaSuporteMs) { suporte = "nao"; clearInterval(intervalo); }
    }, 100);
    return () => {
      clearInterval(intervalo);
      el.removeEventListener("load", aoCarregar);
      el.removeEventListener("error", aoFalhar);
    };
  });
</script>

<dialog
  bind:this={dialogo}
  class="vne"
  aria-labelledby="vne-titulo"
  aria-describedby="vne-descricao"
  data-testid="dialogo-ver-no-espaco"
  oncancel={(e) => { e.preventDefault(); fechar(); }}
>
  <header class="vne-cab">
    <div>
      <h2 id="vne-titulo">Seu projeto em tamanho real</h2>
      <p id="vne-descricao">
        {moduloId === undefined ? "Projeto inteiro" : "Só o módulo escolhido"}. Gire para olhar de todos os lados.
      </p>
    </div>
    <button type="button" class="btn" bind:this={botaoFechar} onclick={fechar}>Fechar</button>
  </header>

  {#if medidasEstimadas}
    <p class="vne-aviso" role="note" data-testid="aviso-medidas-estimadas-ar">{AVISO_MEDIDAS_ESTIMADAS_AR}</p>
  {/if}
  {#if erro}
    <p class="vne-aviso erro" role="alert">{erro}</p>
  {:else if suporte === "nao"}
    <p class="vne-aviso" role="status" data-testid="sem-suporte-ar">{MENSAGEM_SEM_AR}</p>
  {/if}

  <div class="vne-palco">
    {#if !erro && pronto && urlGlb && urlUsdz}
      <model-viewer
        bind:this={visualizador}
        use:atributos={{ src: urlGlb, "ios-src": urlUsdz }}
        ar
        ar-modes="webxr quick-look"
        ar-placement="floor"
        ar-scale="fixed"
        camera-controls
        touch-action="pan-y"
        shadow-intensity="1"
        alt="Modelo 3D dos móveis do projeto, em escala real"
      >
        <button slot="ar-button" type="button" class="vne-ar">{ROTULO_VER_NO_ESPACO}</button>
      </model-viewer>
    {:else if !erro}
      <p class="vne-carregando" role="status">Preparando o modelo…</p>
    {/if}
  </div>
</dialog>

<style>
  dialog.vne { position: fixed; inset: var(--topo-legal, 0px) 0 0; width: 100vw; max-width: none; height: calc(100dvh - var(--topo-legal, 0px)); max-height: none; margin: 0; padding: 0; border: 0;
    background: var(--bg); color: var(--ink); }
  dialog.vne[open] { display: flex; flex-direction: column; }
  dialog.vne::backdrop { background: rgba(0, 0, 0, .6); }
  .vne-cab { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; background: var(--surface); border-bottom: 1px solid var(--line); }
  .vne-cab h2 { margin: 0; font-size: 18px; }
  .vne-cab p { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
  .vne-aviso { margin: 0; padding: 8px 14px; font-size: 14px; background: var(--surface); border-bottom: 1px solid var(--line); border-left: 5px solid var(--pencil); }
  .vne-aviso.erro { border-left-color: var(--danger); color: var(--danger); font-weight: 600; }
  .vne-palco { position: relative; flex: 1; min-height: 0; background: var(--stage); }
  .vne-palco :global(model-viewer) { display: block; width: 100%; height: 100%; --poster-color: transparent; }
  .vne-carregando { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: var(--muted); }
  .vne-ar { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); min-height: 48px; padding: 10px 22px; border-radius: 6px;
    border: 1px solid var(--pencil); background: var(--pencil); color: var(--pencil-ink); font-weight: 600; font-size: 16px; cursor: pointer; }
</style>
