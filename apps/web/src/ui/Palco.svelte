<script lang="ts">
  import { onMount } from "svelte";
  import type { Editor } from "../lib/editor.svelte";
  import type { Modulo } from "@esquadro/core";
  import type { Cena, Vista } from "../viewer/cena";
  import { corDoCatalogo, MENSAGEM_PROJETO_VAZIO, ROTULO_MOVEL_NA_FOTO, ROTULO_VER_NO_ESPACO, type CorDoItem } from "../lib/ver-no-espaco";
    import { temMedidasEstimadas } from "../lib/medidas-estimadas";
  import VerNoEspaco from "./VerNoEspaco.svelte";
  import type MovelNaFoto from "./MovelNaFoto.svelte";

  let { editor, tema, nomeEmpresa, carregarVisualizador, carregarMovelNaFoto = () => import("./MovelNaFoto.svelte") }: {
    editor: Editor;
    tema: string;
    /** Nome da marcenaria (perfil da empresa), escrito no canto da imagem do "Móvel na foto". */
    nomeEmpresa?: string | null;
    /** Injetável para os testes: carrega o <model-viewer> (veja VerNoEspaco). */
    carregarVisualizador?: () => Promise<unknown>;
    /** Injetável para os testes: carrega o diálogo "Móvel na foto" (chunk à parte, só no clique — SPEC-008 R24). */
    carregarMovelNaFoto?: () => Promise<{ default: typeof MovelNaFoto }>;
  } = $props();
  let canvas: HTMLCanvasElement;
  let cena = $state.raw<Cena | null>(null);
  let erro = $state<string | null>(null);
  let vista = $state<Vista>("3d");
  let aberto = $state(false);
  let cotas = $state(true);
  let paredes = $state(true);
  let explodir = $state(0);

  // Ver no meu espaço (F7.2, SPEC-008 R11) e Móvel na foto (F7.3b, R24): sem seleção, o projeto inteiro; com um módulo
  // selecionado, pergunta qual.
  let escolhendo = $state<"espaco" | "foto" | null>(null);
  let verEspaco = $state.raw<{ modulos: Modulo[]; cor: CorDoItem; moduloId?: string; medidasEstimadas: boolean } | null>(null);
  let botaoEspaco = $state<HTMLButtonElement>();
  let movelNaFoto = $state.raw<{ Dialogo: typeof MovelNaFoto; props: { modulos: Modulo[]; cor: CorDoItem; moduloId?: string; medidasEstimadas: boolean; nomeMarcenaria: string | null } } | null>(null);
  let botaoFoto = $state<HTMLButtonElement>();
  let falhaFoto = $state<string | null>(null);
  const semModulos = $derived(editor.projeto.modules.length === 0);
  const moduloEscolhido = $derived(editor.projeto.modules.find((m) => m.id === editor.selecao.moduloId) ?? null);
  function pedir(qual: "espaco" | "foto") {
    if (moduloEscolhido) escolhendo = escolhendo === qual ? null : qual;
    else if (qual === "espaco") abrirVerNoEspaco();
    else void abrirMovelNaFoto();
  }
  function abrirVerNoEspaco(moduloId?: string) {
    escolhendo = null;
    // Retrato do projeto no momento do clique: o diálogo não muda se o desenho mudar depois.
    verEspaco = {
      modulos: $state.snapshot(editor.projeto.modules) as Modulo[],
      cor: corDoCatalogo($state.snapshot(editor.catalogo)),
      moduloId,
      medidasEstimadas: temMedidasEstimadas(editor.projeto.room),
    };
  }
  const fecharVerNoEspaco = () => { verEspaco = null; botaoEspaco?.focus(); };
  async function abrirMovelNaFoto(moduloId?: string) {
    escolhendo = null;
    falhaFoto = null;
    // Retrato do projeto no momento do clique, como no "Ver no meu espaço".
    const props = {
      modulos: $state.snapshot(editor.projeto.modules) as Modulo[],
      cor: corDoCatalogo($state.snapshot(editor.catalogo)),
      moduloId,
      medidasEstimadas: temMedidasEstimadas(editor.projeto.room),
      nomeMarcenaria: nomeEmpresa?.trim() || null,
    };
    try { movelNaFoto = { Dialogo: (await carregarMovelNaFoto()).default, props }; }
    catch { falhaFoto = "Não foi possível abrir o “Móvel na foto” agora. Verifique a conexão e tente novamente."; }
  }
  const fecharMovelNaFoto = () => { movelNaFoto = null; botaoFoto?.focus(); };
  $effect(() => { void editor.selecao.moduloId; escolhendo = null; });

  onMount(() => {
    let destruida = false;
    // three.js num chunk próprio: a UI aparece antes da cena
    import("../viewer/cena").then(({ Cena }) => {
      if (destruida) return;
      try {
        cena = new Cena(canvas, {
          aoSelecionar: (m, p) => editor.selecionar(m, p),
          // Recusado pela validação: o projeto não muda, então a cena é redesenhada e o módulo volta ao lugar.
          aoMover: (id, x, z) => { if (!editor.alterarModulo(id, { x, z }).ok) cena?.atualizar(editor.projeto, editor.catalogo); },
        });
      }
      catch { erro = "Este navegador não conseguiu iniciar a visualização 3D (WebGL). Os demais painéis funcionam normalmente."; }
    });
    return () => { destruida = true; cena?.destruir(); };
  });

  $effect(() => { cena?.atualizar(editor.projeto, editor.catalogo); });
  $effect(() => { cena?.selecionar(editor.selecao.moduloId); });
  $effect(() => { cena?.definirAbertura(aberto); });
  $effect(() => { cena?.definirCotas(cotas); });
  $effect(() => { cena?.definirParedes(paredes); });
  $effect(() => { cena?.definirExplodir(explodir); });
  $effect(() => { void tema; cena?.atualizarTema(); });
  const mudarVista = (v: Vista) => { vista = v; cena?.definirVista(v); };
</script>

<section class="stage" aria-label="Visualização 3D">
  <canvas bind:this={canvas} aria-label="Cena 3D do projeto. Use a lista de módulos para navegar pelo teclado."></canvas>
  <div class="tools">
    <div class="tgroup" role="group" aria-label="Vista">
      {#each [["3d", "3D"], ["frente", "Frente"], ["planta", "Planta"]] as [v, r] (v)}
        <button type="button" aria-pressed={vista === v} onclick={() => mudarVista(v as Vista)}>{r}</button>
      {/each}
    </div>
    <div class="tgroup" role="group" aria-label="Exibição">
      <button type="button" aria-pressed={aberto} onclick={() => (aberto = !aberto)}>Abrir portas</button>
      <button type="button" aria-pressed={cotas} onclick={() => (cotas = !cotas)}>Cotas</button>
      <button type="button" aria-pressed={paredes} onclick={() => (paredes = !paredes)}>Paredes</button>
    </div>
    <label class="explode">Explodir <input type="range" min="0" max="1" step="0.01" bind:value={explodir} /></label>
    <div class="espaco">
      <button type="button" class="btn sm acc" bind:this={botaoEspaco} disabled={semModulos}
        title={semModulos ? MENSAGEM_PROJETO_VAZIO : "Mostra o projeto em tamanho real no seu espaço, pela câmera do celular"}
        aria-haspopup={moduloEscolhido ? "true" : undefined} aria-expanded={moduloEscolhido ? escolhendo === "espaco" : undefined}
        onclick={() => pedir("espaco")}>{ROTULO_VER_NO_ESPACO}</button>
      {#if escolhendo === "espaco" && moduloEscolhido}
        <div class="espaco-menu" role="group" aria-label="O que mostrar no seu espaço">
          <button type="button" onclick={() => abrirVerNoEspaco()}>Projeto inteiro</button>
          <button type="button" onclick={() => abrirVerNoEspaco(moduloEscolhido.id)}>Só este módulo</button>
        </div>
      {/if}
    </div>
    <div class="espaco">
      <button type="button" class="btn sm acc" bind:this={botaoFoto} disabled={semModulos}
        title={semModulos ? MENSAGEM_PROJETO_VAZIO : "Mostra o móvel numa foto do ambiente, marcando o chão"}
        aria-haspopup={moduloEscolhido ? "true" : undefined} aria-expanded={moduloEscolhido ? escolhendo === "foto" : undefined}
        onclick={() => pedir("foto")}>{ROTULO_MOVEL_NA_FOTO}</button>
      {#if escolhendo === "foto" && moduloEscolhido}
        <div class="espaco-menu" role="group" aria-label="O que mostrar na foto">
          <button type="button" onclick={() => abrirMovelNaFoto()}>Projeto inteiro</button>
          <button type="button" onclick={() => abrirMovelNaFoto(moduloEscolhido.id)}>Só este módulo</button>
        </div>
      {/if}
    </div>
  </div>
  {#if falhaFoto}<div class="falha-foto" role="alert">{falhaFoto}</div>{/if}
  {#if erro}<div class="empty3d" role="status">{erro}</div>
  {:else if !editor.projeto.modules.length}<div class="empty3d">Adicione um módulo pela lista à esquerda.</div>{/if}
  <div class="stage-info">Arraste para girar · role para aproximar · clique numa peça para selecionar · arraste o módulo selecionado para movê-lo (Esc cancela)</div>
</section>

{#if verEspaco}
  <VerNoEspaco {...verEspaco} aoFechar={fecharVerNoEspaco} {carregarVisualizador} />
{/if}
{#if movelNaFoto}
  {@const Dialogo = movelNaFoto.Dialogo}
  <Dialogo {...movelNaFoto.props} aoFechar={fecharMovelNaFoto} />
{/if}

<style>
  canvas { display: block; width: 100%; height: 100%; touch-action: none; }
  .espaco { position: relative; }
  .falha-foto { position: absolute; left: 12px; bottom: 44px; z-index: 4; max-width: 420px; padding: 8px 12px; border-radius: 6px; font-size: 13px; font-weight: 600;
    background: var(--surface); border: 1px solid var(--danger); color: var(--danger); }
  .espaco-menu { position: absolute; left: 0; top: calc(100% + 4px); z-index: 4; display: flex; flex-direction: column; min-width: 100%;
    background: var(--surface); border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
  .espaco-menu button { border: 0; border-bottom: 1px solid var(--line); background: none; padding: 8px 12px; text-align: left; cursor: pointer; font-size: 13px; font-weight: 500; white-space: nowrap; color: var(--ink); }
  .espaco-menu button:last-child { border-bottom: 0; }
  .espaco-menu button:hover { background: var(--surface2); }
</style>
