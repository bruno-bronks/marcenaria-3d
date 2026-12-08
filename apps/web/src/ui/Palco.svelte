<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { Editor } from "../lib/editor.svelte";
  import { TIPOS_MODULO, type Modulo, type TipoModulo } from "@esquadro/core";
  import type { Cena, Vista } from "../viewer/cena";
  import { corDoCatalogo, MENSAGEM_PROJETO_VAZIO, ROTULO_MOVEL_NA_FOTO, ROTULO_VER_NO_ESPACO, type CorDoItem } from "../lib/ver-no-espaco";
  import { faixa } from "../lib/faixa.svelte";
  import { ICONES_MODULO } from "../lib/icones";
  import { temMedidasEstimadas } from "../lib/medidas-estimadas";
  import Icone from "./Icone.svelte";
  import Orientacao from "./Orientacao.svelte";
  import VerNoEspaco from "./VerNoEspaco.svelte";
  import type MovelNaFoto from "./MovelNaFoto.svelte";

  let { editor, tema, nomeEmpresa, aoTocarModulo, aoEditar, aoMontar, orientacao = null, carregarVisualizador, carregarMovelNaFoto = () => import("./MovelNaFoto.svelte") }: {
    editor: Editor;
    tema: string;
    /** Nome da marcenaria (perfil da empresa), escrito no canto da imagem do "Móvel na foto". */
    nomeEmpresa?: string | null;
    /** Um módulo foi tocado na cena (a faixa média mostra as propriedades; a compacta não cobre o 3D, R9). */
    aoTocarModulo?: () => void;
    /** Abre as propriedades do módulo selecionado (atalho das faixas compacta e média). */
    aoEditar?: () => void;
    /** Abre a montagem, quando o projeto está vazio. */
    aoMontar?: () => void;
    /** Primeiro uso: o que os botões da orientação fazem; null quando ela não aparece. */
    orientacao?: { aoDispensar: () => void; aoNovo: () => void } | null;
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
  // Ambiente vazio: na compacta, o botão abre a folha Montar; nas outras faixas o painel já está à vista (abrir não mudaria nada
  // na tela), então a escolha do módulo aparece ali mesmo.
  let escolhendoModulo = $state(false);
  let gradeModulos = $state<HTMLDivElement>();
  let botaoMontar = $state<HTMLButtonElement>();
  $effect(() => { if (!semModulos) escolhendoModulo = false; });
  async function adicionarPrimeiro() {
    if (faixa.compacta) return aoMontar?.();
    escolhendoModulo = true;
    await tick();
    gradeModulos?.querySelector("button")?.focus();
  }
  async function desistirDeAdicionar() {
    escolhendoModulo = false;
    await tick();
    botaoMontar?.focus();
  }
  const moduloEscolhido = $derived(editor.projeto.modules.find((m) => m.id === editor.selecao.moduloId) ?? null);
  function pedir(qual: "espaco" | "foto") {
    if (moduloEscolhido) escolhendo = escolhendo === qual ? null : qual;
    else if (qual === "espaco") abrirVerNoEspaco();
    else void abrirMovelNaFoto();
  }
  function abrirVerNoEspaco(moduloId?: string) {
    escolhendo = null; ferramentas = false;
    // Retrato do projeto no momento do clique: o diálogo não muda se o desenho mudar depois.
    verEspaco = {
      modulos: $state.snapshot(editor.projeto.modules) as Modulo[],
      cor: corDoCatalogo($state.snapshot(editor.catalogo)),
      moduloId,
      medidasEstimadas: temMedidasEstimadas(editor.projeto.room),
    };
  }
  // Com pouco espaço, parte das ferramentas fica atrás do botão Ferramentas (R11): aí é ele quem recebe o foco de volta.
  let ferramentas = $state(false);
  let caixaFerramentas = $state<HTMLDivElement>();
  let botaoFerramentas = $state<HTMLButtonElement>();
  function focar(b: HTMLButtonElement | undefined) { b?.focus(); if (document.activeElement !== b) botaoFerramentas?.focus(); }
  function aoTeclar(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.defaultPrevented || !(ferramentas || escolhendo) || document.querySelector("dialog[open]")) return;
    e.preventDefault();          // o Esc fechou o menu; a seleção fica
    const alvo = escolhendo === "espaco" ? botaoEspaco : escolhendo === "foto" ? botaoFoto : botaoFerramentas;
    if (escolhendo) escolhendo = null; else ferramentas = false;
    focar(alvo);
  }
  function aoPressionar(e: PointerEvent) {
    if (!(ferramentas || escolhendo) || caixaFerramentas?.contains(e.target as Node)) return;
    ferramentas = false; escolhendo = null;
  }
  const fecharVerNoEspaco = () => { verEspaco = null; focar(botaoEspaco); };
  async function abrirMovelNaFoto(moduloId?: string) {
    escolhendo = null; ferramentas = false;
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
  const fecharMovelNaFoto = () => { movelNaFoto = null; focar(botaoFoto); };
  $effect(() => { void editor.selecao.moduloId; escolhendo = null; });

  onMount(() => {
    let destruida = false;
    // three.js num chunk próprio: a UI aparece antes da cena
    import("../viewer/cena").then(({ Cena }) => {
      if (destruida) return;
      try {
        cena = new Cena(canvas, {
          aoSelecionar: (m, p) => { editor.selecionar(m, p); if (m) aoTocarModulo?.(); },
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

<svelte:document onkeydown={aoTeclar} onpointerdown={aoPressionar} />

<section class="stage" aria-label="Visualização 3D">
  <canvas bind:this={canvas} aria-label="Cena 3D do projeto. Use a lista de módulos para navegar pelo teclado."></canvas>
  <div class="tools" bind:this={caixaFerramentas}>
    <div class="tgroup" role="group" aria-label="Vista">
      {#each [["3d", "3D"], ["frente", "Frente"], ["planta", "Planta"]] as [v, r] (v)}
        <button type="button" aria-pressed={vista === v} onclick={() => mudarVista(v as Vista)}>{r}</button>
      {/each}
    </div>
    <button class="btn ferramentas" type="button" bind:this={botaoFerramentas} aria-expanded={ferramentas} aria-controls="ferramentas3d" onclick={() => (ferramentas = !ferramentas)}><Icone nome="ajustes" />Ferramentas</button>
    <div class="extras" class:aberta={ferramentas} id="ferramentas3d">
      <div class="exibir">
        <div class="tgroup marcas" role="group" aria-label="Exibição">
          <button type="button" aria-pressed={aberto} onclick={() => (aberto = !aberto)}>Abrir portas</button>
          <button type="button" aria-pressed={cotas} onclick={() => (cotas = !cotas)}>Cotas</button>
          <button type="button" aria-pressed={paredes} onclick={() => (paredes = !paredes)}>Paredes</button>
        </div>
        <label class="explode">Explodir <input type="range" min="0" max="1" step="0.01" bind:value={explodir} /></label>
      </div>
      <div class="mostrar">
        <div class="espaco">
          <button type="button" class="btn" bind:this={botaoEspaco} disabled={semModulos}
            title={semModulos ? MENSAGEM_PROJETO_VAZIO : "Mostra o projeto em tamanho real no seu espaço, pela câmera do celular"}
            aria-haspopup={moduloEscolhido ? "true" : undefined} aria-expanded={moduloEscolhido ? escolhendo === "espaco" : undefined}
            onclick={() => pedir("espaco")}><Icone nome="espaco" />{ROTULO_VER_NO_ESPACO}</button>
          {#if escolhendo === "espaco" && moduloEscolhido}
            <div class="espaco-menu" role="group" aria-label="O que mostrar no seu espaço">
              <button type="button" onclick={() => abrirVerNoEspaco()}>Projeto inteiro</button>
              <button type="button" onclick={() => abrirVerNoEspaco(moduloEscolhido.id)}>Só este módulo</button>
            </div>
          {/if}
        </div>
        <div class="espaco">
          <button type="button" class="btn" bind:this={botaoFoto} disabled={semModulos}
            title={semModulos ? MENSAGEM_PROJETO_VAZIO : "Mostra o móvel numa foto do ambiente, marcando o chão"}
            aria-haspopup={moduloEscolhido ? "true" : undefined} aria-expanded={moduloEscolhido ? escolhendo === "foto" : undefined}
            onclick={() => pedir("foto")}><Icone nome="foto" />{ROTULO_MOVEL_NA_FOTO}</button>
          {#if escolhendo === "foto" && moduloEscolhido}
            <div class="espaco-menu" role="group" aria-label="O que mostrar na foto">
              <button type="button" onclick={() => abrirMovelNaFoto()}>Projeto inteiro</button>
              <button type="button" onclick={() => abrirMovelNaFoto(moduloEscolhido.id)}>Só este módulo</button>
            </div>
          {/if}
        </div>
      </div>
    </div>
  </div>
  {#if erro}<div class="vazio3d" role="status"><p>{erro}</p></div>
  {:else if semModulos}
    <div class="vazio3d" class:largo={escolhendoModulo}>
      {#if escolhendoModulo}
        <p><b>Qual módulo você quer adicionar?</b></p>
        <div class="escolha" role="group" aria-label="Escolher o primeiro módulo" bind:this={gradeModulos}>
          {#each Object.keys(TIPOS_MODULO) as TipoModulo[] as t (t)}
            <button class="modbtn" type="button" onclick={() => editor.adicionarModulo(t)}>
              <svg viewBox="0 0 60 44" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">{@html ICONES_MODULO[t]}</svg>
              <b>{TIPOS_MODULO[t].nome}</b>
            </button>
          {/each}
        </div>
        <button class="btn" type="button" onclick={desistirDeAdicionar}>Voltar</button>
      {:else}
      <p><b>O ambiente está vazio.</b><br />Adicione o primeiro módulo para começar o projeto. Depois, toque nele para mudar as medidas; o preço sai em Documentos.</p>
      {#if aoMontar}<button class="btn pri" type="button" bind:this={botaoMontar} onclick={adicionarPrimeiro}><Icone nome="montar" />Adicionar módulo</button>{/if}
      {/if}
    </div>
  {/if}
  <div class="rodape">
    {#if falhaFoto}<div class="falha-foto" role="alert">{falhaFoto}</div>{/if}
    {#if aoEditar && moduloEscolhido}<button class="btn atalho-editar" type="button" onclick={aoEditar}><Icone nome="ajustes" /><span>Editar {moduloEscolhido.nome}</span></button>{/if}
    {#if orientacao && !semModulos && !moduloEscolhido}<div class="ajuda-inicial"><Orientacao {...orientacao} /></div>
    {:else if !semModulos}
      <div class="dica">
        <span class="mouse">Arraste para girar · role para aproximar · clique para selecionar · arraste o módulo selecionado para movê-lo</span>
        <span class="toque">Arraste para girar · dois dedos para aproximar</span>
      </div>
    {/if}
  </div>
</section>

{#if verEspaco}
  <VerNoEspaco {...verEspaco} aoFechar={fecharVerNoEspaco} {carregarVisualizador} />
{/if}
{#if movelNaFoto}
  {@const Dialogo = movelNaFoto.Dialogo}
  <Dialogo {...movelNaFoto.props} aoFechar={fecharMovelNaFoto} />
{/if}

<style>
  /* As ferramentas se ajustam à largura do PALCO, não da tela: ele muda com os painéis. 560, 800 e 960 px são as larguras em
     que cada conjunto cabe em uma linha. */
  .stage { container-type: inline-size; isolation: isolate; }
  /* Absoluto: o tamanho do canvas segue o palco, nunca o contrário. */
  canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; touch-action: none; }
  .tools { position: absolute; z-index: 3; left: 8px; right: 8px; top: 8px; display: flex; gap: 8px; pointer-events: none; }
  .tools > *, .exibir > *, .mostrar > * { pointer-events: auto; }
  .tgroup { display: flex; flex: none; overflow: hidden; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; }
  .tgroup button { border: 0; border-right: 1px solid var(--line); background: none; padding: 0 11px; min-height: 36px; cursor: pointer; font-size: 14px; font-weight: 500; white-space: nowrap; }
  .tgroup button:last-child { border-right: 0; }
  .tgroup button:hover { background: var(--surface2); }
  .tgroup button:focus-visible { outline-offset: -3px; }
  .tgroup button[aria-pressed="true"] { background: var(--pencil); color: var(--pencil-ink); }
  /* Liga e desliga: marca discreta, para o amarelo cheio dizer só qual é a vista. */
  .marcas button[aria-pressed="true"] { background: var(--surface2); color: var(--ink); font-weight: 600; box-shadow: inset 0 -3px var(--pencil); }
  .explode { display: flex; align-items: center; gap: 8px; min-height: 38px; padding: 0 10px; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; font-size: 14px; }
  .explode input { width: 90px; accent-color: var(--pencil); }
  .ferramentas, .mostrar .btn { min-height: 38px; padding: 0 11px; }
  .ferramentas { margin-left: auto; }
  .ferramentas[aria-expanded="true"] { background: var(--ink); color: var(--surface); border-color: var(--ink); }
  .espaco { position: relative; }

  /* Palco estreito: tudo atrás do botão Ferramentas. */
  .extras { display: none; position: absolute; right: 0; top: calc(100% + 6px); width: min(280px, 100%); flex-direction: column; gap: 8px; padding: 10px; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 10px 30px rgba(10, 15, 16, .18); pointer-events: auto; }
  .extras.aberta { display: flex; }
  .exibir, .mostrar { display: flex; flex-direction: column; gap: 8px; }
  .extras .marcas button { flex: 1; padding: 0 6px; }
  .extras .explode input { flex: 1; min-width: 0; }
  .extras .mostrar .btn { width: 100%; justify-content: flex-start; }
  .espaco-menu { display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; overflow: hidden; margin-top: 4px; }
  .espaco-menu button { border: 0; border-bottom: 1px solid var(--line); background: none; min-height: 40px; padding: 8px 12px; text-align: left; cursor: pointer; font-size: 14px; font-weight: 500; white-space: nowrap; color: var(--ink); }
  .espaco-menu button:last-child { border-bottom: 0; }
  .espaco-menu button:hover { background: var(--surface2); }
  .espaco-menu button:focus-visible { outline-offset: -3px; }

  @container (min-width: 560px) {
    .ferramentas { margin-left: 0; }
    .extras, .extras.aberta { display: contents; }
    .mostrar { flex-direction: row; margin-left: auto; }
    .extras .mostrar .btn { width: auto; }
    .espaco-menu { position: absolute; right: 0; top: 100%; min-width: 100%; }
    .exibir { display: none; position: absolute; left: 0; top: calc(100% + 6px); width: 290px; padding: 10px; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 10px 30px rgba(10, 15, 16, .18); }
    .aberta .exibir { display: flex; }
  }
  @container (min-width: 800px) {
    .ferramentas { display: none; }
    .exibir, .aberta .exibir { display: contents; }
    .extras .marcas button { flex: none; padding: 0 10px; }
    .extras .explode input { flex: none; width: 56px; }
    .tools { flex-wrap: wrap; }
    .mostrar .btn :global(.icone) { display: none; }
  }

  @container (min-width: 960px) { .mostrar .btn :global(.icone) { display: block; } }

  .vazio3d { position: absolute; z-index: 1; left: 50%; top: 50%; translate: -50% -50%; width: min(320px, calc(100% - 32px)); padding: 16px; text-align: center; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
  .vazio3d.largo { z-index: 4; width: min(520px, calc(100% - 32px)); max-height: calc(100% - 16px); overflow-y: auto; }
  .escolha { display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); gap: 8px; margin-top: 12px; }
  .escolha .modbtn { min-width: 0; min-height: 44px; }
  .vazio3d p { margin: 0; color: var(--muted); }
  .vazio3d b { color: var(--ink); }
  .vazio3d .btn { margin-top: 12px; }
  .rodape { position: absolute; z-index: 2; left: 8px; right: 8px; bottom: 8px; display: flex; flex-direction: column; align-items: center; gap: 8px; pointer-events: none; }
  .falha-foto { max-width: 420px; padding: 8px 12px; border-radius: 6px; font-size: 13px; font-weight: 600; background: var(--surface); border: 1px solid var(--danger); color: var(--danger); }
  .ajuda-inicial { align-self: stretch; display: flex; pointer-events: none; }
  .dica { align-self: flex-start; max-width: 100%; padding: 3px 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--muted); background: var(--surface); border: 1px solid var(--line); border-radius: 4px; }
  .toque { display: none; }
  @media (hover: none) and (pointer: coarse) { .mouse { display: none; } .toque { display: inline; } }
  @container (max-width: 559.98px) { .mouse { display: none; } .toque { display: inline; } }
  .atalho-editar { display: inline-flex; max-width: 100%; min-height: 44px; padding: 0 18px; border-radius: 999px; background: var(--ink); border-color: var(--ink); color: var(--surface); box-shadow: 0 4px 16px rgba(10, 15, 16, .25); pointer-events: auto; }
  .atalho-editar:hover { background: var(--ink); filter: brightness(1.15); }
  .atalho-editar span { overflow: hidden; text-overflow: ellipsis; }
  @media (max-width: 767.98px), (pointer: coarse) {
    .tgroup button, .ferramentas, .mostrar .btn, .explode, .espaco-menu button { min-height: 44px; }
    .tgroup button { min-width: 44px; }
  }
</style>
