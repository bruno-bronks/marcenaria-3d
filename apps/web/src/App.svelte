<script lang="ts">
  import { tick, untrack } from "svelte";
  import PainelProducao from "./ui/PainelProducao.svelte";
  import PainelEmpresa from "./ui/PainelEmpresa.svelte";
  import PainelEquipe from "./ui/PainelEquipe.svelte";
  import PainelPlano from "./ui/PainelPlano.svelte";
  import { MENSAGEM_CONFIRMACAO, criarAssinaturaApi, lerRetornoPagamento, textoDaExclusao, textoDaExpirada, textoDoAviso, urlSemRetorno, type Assinatura } from "./lib/assinatura";
  import { criarEmpresaSessao, type EmpresaSessao } from "./lib/empresa-sessao.svelte";
  import type { Editor } from "./lib/editor.svelte";
  import type { PrimeiroUso } from "./lib/primeiro-uso.svelte";
  import BarraTopo from "./ui/BarraTopo.svelte";
  import type { Conta } from "./lib/conta.svelte";
  import type { Sincronizador } from "./lib/sincronizador.svelte";
  import type { CatalogoNuvem } from "./lib/catalogo-nuvem";
  import type { CompatibilidadeApi } from "./lib/compatibilidade";
  import type { EstadoSessao } from "./lib/sessao";
  import Documentos from "./ui/Documentos.svelte";
  import Inspetor from "./ui/Inspetor.svelte";
  import Palco from "./ui/Palco.svelte";
  import PainelAmbiente from "./ui/PainelAmbiente.svelte";
  import PainelCatalogo from "./ui/PainelCatalogo.svelte";
  import PainelModulos from "./ui/PainelModulos.svelte";
  import FaixaMedidasEstimadas from "./ui/FaixaMedidasEstimadas.svelte";
  import AvisoDemonstracao from "./ui/AvisoDemonstracao.svelte";
  import Icone from "./ui/Icone.svelte";
  import { irParaDocumentos } from "./lib/ir-para-documentos";
  import { faixa } from "./lib/faixa.svelte";

  let { editor, conta, sync, primeiroUso, catalogoNuvem, compatibilidadeApi, temaInicial, aoTrocarTema, empresa = criarEmpresaSessao(), assinaturaApi = criarAssinaturaApi() }: {
    editor: Editor; conta: Conta; sync: Sincronizador; catalogoNuvem?: CatalogoNuvem; compatibilidadeApi?: CompatibilidadeApi; temaInicial: "light" | "dark"; aoTrocarTema: (t: "light" | "dark") => void;
    /** Orientação de quem abre o editor pela primeira vez neste navegador. */
    primeiroUso?: PrimeiroUso;
    /** Empresa da sessão (perfil e padrão comercial); injetável para os testes. */
    empresa?: EmpresaSessao;
    /** Plano da empresa (F3.5a): faixa de aviso para o dono e painel Plano; injetável para os testes. */
    assinaturaApi?: ReturnType<typeof criarAssinaturaApi>;
  } = $props();
  let barra = $state<BarraTopo>();
  // Quem já mudou alguma coisa, ou abriu outro projeto, não precisa mais da orientação.
  const projetoInicial = untrack(() => editor.projeto.id);
  $effect(() => { if (editor.podeDesfazer || editor.projeto.id !== projetoInicial || editor.projeto.modules.length === 0) primeiroUso?.dispensar(); });
  let tema = $state(untrack(() => temaInicial));   // só o valor inicial: depois o tema é do App
  let aba = $state<"mod" | "cat" | "amb">("mod");
  let aviso = $state<string | null>(null);
  let timerAviso: ReturnType<typeof setTimeout> | undefined;

  let assinatura = $state<Assinatura | null>(null);
  // Conta que será apagada (R11a, F8.2) ou situação expirada (R9c): faixa fixa para todos os papéis; senão, o aviso de
  // cobrança (só vem para o dono). Na faixa da exclusão, só o dono tem botão (Assinar); os outros falam com o dono.
  const souDono = $derived(conta.estado !== "carregando" && !!conta.estado?.papeis?.includes("dono"));
  const exclusao = $derived(assinatura ? textoDaExclusao(assinatura, souDono) : null);
  const expirada = $derived(exclusao ?? (assinatura ? textoDaExpirada(assinatura, souDono) : null));
  const avisoPlano = $derived(expirada ?? (assinatura ? textoDoAviso(assinatura) : null));
  const botaoPlano = $derived(exclusao ? (souDono ? "Assinar" : null) : expirada && souDono ? "Assinar" : "Ver plano");

  // Casca do editor (SPEC-009 R8–R12). `area` é o que a faixa compacta mostra; `lado`, a aba do painel lateral da média. Na
  // ampla, as duas são ignoradas. Nada é desmontado: src/editor.css esconde o resto por data-area e data-lado, e assim a
  // câmera, a seleção e os textos digitados sobrevivem à mudança de faixa.
  let area = $state<"3d" | "montar" | "props" | "documentos">("3d");
  let lado = $state<"montar" | "props">("montar");
  let folhaAlta = $state(false);
  let painelMontar = $state<HTMLElement>();
  let painelProps = $state<HTMLElement>();

  async function abrirFolha(qual: "montar" | "props") {
    if (faixa.compacta && area === qual) return voltarAo3d();   // segundo toque no item da barra inferior fecha a folha
    if (area !== "montar" && area !== "props") folhaAlta = false;
    area = qual; lado = qual;
    await tick();
    (qual === "montar" ? painelMontar : painelProps)?.focus({ preventScroll: true });
  }
  /** Na compacta, o foco volta ao item da barra inferior que tinha sido aberto. */
  async function voltarAo3d() {
    const veio = area;
    area = "3d";
    await tick();
    if (faixa.compacta) document.getElementById(`area-${veio}`)?.focus();
  }
  function adicionarPrimeiro() { aba = "mod"; area = "3d"; return abrirFolha("montar"); }

  /** Os Documentos ficam abaixo do 3D (na compacta, no lugar dele): mostra, rola até lá e põe o foco. */
  async function abrirDocumentos() {
    if (!(await fecharPainel(false))) return;
    area = "documentos";
    await tick();
    irParaDocumentos(!faixa.compacta);
  }

  // Painéis da empresa (R13): um por vez, sobre o editor, que fica inerte (na compacta, a barra também; o aviso de exclusão da
  // conta, nunca). `alterado` vem do painel aberto: com ele, fechar ou trocar pede confirmação.
  type Painel = "producao" | "empresa" | "equipe" | "plano";
  let painelPedido = $state<Painel | null>(null);
  const painel = $derived(conta.autenticado ? painelPedido : null);
  let alterado = $state(false);
  let abridor: HTMLElement | null = null;
  let dlgDescartar = $state<HTMLDialogElement>();
  let descartar = false;
  let decidir: ((sair: boolean) => void) | null = null;

  function podeSairDoPainel(): boolean | Promise<boolean> {
    if (!painel || !alterado) return true;
    if (decidir) return false;                   // a pergunta já está na tela
    descartar = false;
    dlgDescartar?.showModal();
    return new Promise((ok) => (decidir = ok));
  }
  async function abrirPainel(qual: Painel) {
    if (painel !== qual) {
      const foco = document.activeElement as HTMLElement | null;
      const antes = foco === document.body ? null : foco;      // ninguém abriu (volta do pagamento): o foco volta ao menu
      if (!(await podeSairDoPainel())) return;
      if (!antes?.closest(".painel-lateral")) abridor = antes;
      painelPedido = qual; alterado = false;
      await tick();
    }
    document.getElementById(qual)?.focus({ preventScroll: true });
  }
  /** Devolve false se a pessoa preferiu continuar editando. O foco volta a quem abriu ou, se ele sumiu, ao menu. */
  async function fecharPainel(devolverFoco = true): Promise<boolean> {
    if (!(await podeSairDoPainel())) return false;
    if (!painel) return true;
    painelPedido = null; alterado = false;
    await tick();
    if (devolverFoco) (abridor?.checkVisibility?.() ? abridor : document.querySelector<HTMLElement>(".top .menu-barra, .top .gatilho"))?.focus();
    return true;
  }
  const abrirPlano = () => abrirPainel("plano");
  const aoAlterar = (v: boolean) => (alterado = v);

  // O aviso de exclusão da conta nunca é coberto: diálogos (inclusive os de tela cheia) começam abaixo dele (prototipo.css).
  let alturaLegal = $state(0);
  $effect(() => { document.documentElement.style.setProperty("--topo-legal", exclusao ? `${alturaLegal}px` : "0px"); });

  async function carregarAssinatura() { const r = await assinaturaApi.obter(); assinatura = r.ok ? r.assinatura : null; }
  // Volta do Checkout da InfinitePay (R10): confirma no servidor com os dados do retorno e limpa a barra de endereço.
  const retorno = lerRetornoPagamento(location.search);
  if (location.search.includes("retorno=pagamento")) history.replaceState(history.state, "", urlSemRetorno(location.href));
  async function confirmarRetorno() {
    if (!retorno) return;
    const r = await assinaturaApi.confirmar(retorno);
    avisar(r.ok ? MENSAGEM_CONFIRMACAO[r.resultado] : r.mensagem);
    await carregarAssinatura();
    if (r.ok && r.resultado === "creditada") abrirPlano();
  }
  // Empresa da sessão: lida ao entrar (o padrão comercial vale para projetos novos); descartada ao sair.
  $effect(() => {
    const e = conta.estado;
    if (e === "carregando") return;
    untrack(() => {
      if (e?.autenticado) { void empresa.carregar(); if (retorno) void confirmarRetorno(); else void carregarAssinatura(); }
      else if (e) { empresa.limpar(); painelPedido = null; alterado = false; dlgDescartar?.close(); assinatura = null; }
    });
  });
  function avisar(msg: string) { aviso = msg; clearTimeout(timerAviso); timerAviso = setTimeout(() => (aviso = null), 2600); }
  function trocarTema() { tema = tema === "dark" ? "light" : "dark"; aoTrocarTema(tema); }
  $effect(() => { document.documentElement.dataset.theme = tema; });
  $effect(() => { if (editor.ultimoErro) avisar(editor.ultimoErro); });
  // Catálogo da empresa (F2.4): cópia local primeiro (preços certos na hora), depois a nuvem. O mapa de compatibilidade
  // (F5.4) é pedido junto, em paralelo; sem login ou sem rede não há arestas (a revisão segue só com as regras de sempre).
  async function carregarCatalogo(e: EstadoSessao | null) {
    if (!catalogoNuvem) return;
    if (e === null) { editor.definirCompatibilidade([]); const c = await catalogoNuvem.ultimaCopia(); if (c) editor.definirCatalogoEmpresa(c); return; }   // offline
    if (!e.autenticado || !e.organizacao) { editor.definirCompatibilidade([]); editor.definirCatalogoEmpresa([]); return; }                             // demonstração
    const arestas = compatibilidadeApi?.listar();
    const cache = await catalogoNuvem.emCache(e.organizacao);
    if (cache) editor.definirCatalogoEmpresa(cache);
    const r = await catalogoNuvem.carregar(e.organizacao);
    if (Array.isArray(r)) editor.definirCatalogoEmpresa(r);
    const lista = await arestas;
    if (lista?.ok) editor.definirCompatibilidade(lista.arestas, lista.limite);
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
    // Esc já usado por um menu, ou diálogo aberto: o atalho não é para o projeto.
    if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
    const alvo = e.target as HTMLElement;
    // Com um painel da empresa aberto, o Esc é dele e nenhum outro atalho chega ao projeto.
    if (painel) { if (e.key === "Escape") { e.preventDefault(); void fecharPainel(); } return; }
    // Esc fecha a folha ou os documentos da faixa compacta antes de limpar a seleção (mesmo de dentro de um campo).
    if (e.key === "Escape" && faixa.compacta && area !== "3d") { e.preventDefault(); void voltarAo3d(); return; }
    if (alvo.closest("input, select, textarea")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) editor.refazer(); else editor.desfazer(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); editor.refazer(); }
    // Delete só apaga o módulo com o foco na montagem (ou em lugar nenhum): nunca num botão de menu, de navegação ou de documento.
    else if (e.key === "Delete" && editor.selecao.moduloId && !alvo.closest("header, nav, .paginas")) editor.removerModulo(editor.selecao.moduloId);
    else if (e.key === "Escape") editor.selecionar(null);
  }
</script>

<svelte:window onkeydown={atalhos} onbeforeunload={(e) => { if (alterado) e.preventDefault(); }} />

{#snippet faixaPlano()}
  <div class="faixa-plano" bind:offsetHeight={alturaLegal} class:expirada={!!expirada} class:exclusao={!!exclusao} role="status"><span>{avisoPlano}</span>{#if botaoPlano} <button class="btn sm" class:pri={!!expirada && souDono} type="button" onclick={abrirPlano}>{botaoPlano}</button>{/if}</div>
{/snippet}
{#snippet botoesFolha()}
  <div class="folha-botoes">
    <button class="btn ghost" type="button" aria-label={folhaAlta ? "Diminuir o painel" : "Aumentar o painel"} onclick={() => (folhaAlta = !folhaAlta)}><Icone nome={folhaAlta ? "seta" : "subir"} tamanho={22} /></button>
    <button class="btn ghost" type="button" aria-label="Fechar e voltar ao 3D" onclick={voltarAo3d}><Icone nome="fechar" tamanho={22} /></button>
  </div>
{/snippet}

<div class="casca" data-area={area} data-lado={lado} class:folha-alta={folhaAlta}>
  <!-- Aviso legal de exclusão da conta: acima da barra, onde nenhum menu, gaveta ou folha o cobre. -->
  {#if exclusao}{@render faixaPlano()}{/if}
  <div class="corpo">
  <div class="cima" inert={!!painel && faixa.compacta}>
    <BarraTopo bind:this={barra} {editor} {tema} aoTrocarTema={trocarTema} {avisar} {conta} {sync} aoAbrirDocumentos={abrirDocumentos} aoAbrirProducao={() => abrirPainel("producao")} aoAbrirEmpresa={() => abrirPainel("empresa")} aoAbrirEquipe={() => abrirPainel("equipe")} aoAbrirPlano={abrirPlano} {empresa} {assinaturaApi} />
    <AvisoDemonstracao {conta} />
    {#if avisoPlano && !exclusao}{@render faixaPlano()}{/if}
    <FaixaMedidasEstimadas {editor} {conta} {avisar} />
  </div>
  <div class="meio">
  <div class="conteudo" inert={!!painel}>
    <div class="rolagem">
      <main class="ws">
        <nav class="areas" aria-label="Áreas do editor">
          <button type="button" id="area-3d" class="so-compacta" aria-current={area === "3d" ? "true" : undefined} onclick={() => (area = "3d")}><Icone nome="cubo" tamanho={22} />3D</button>
          <button type="button" id="area-montar" aria-current={(faixa.compacta ? area : lado) === "montar" ? "true" : undefined} onclick={() => abrirFolha("montar")}><Icone nome="montar" tamanho={22} />Montar</button>
          <button type="button" id="area-props" aria-current={(faixa.compacta ? area : lado) === "props" ? "true" : undefined} onclick={() => abrirFolha("props")}><Icone nome="ajustes" tamanho={22} />Propriedades</button>
          <button type="button" id="area-documentos" class="so-compacta" aria-current={area === "documentos" ? "true" : undefined} onclick={abrirDocumentos}><Icone nome="documento" tamanho={22} />Documentos</button>
        </nav>
        <aside class="panel left" aria-label="Montagem do projeto" tabindex="-1" bind:this={painelMontar}>
          <div class="folha-cab">
            <div class="ptabs" role="tablist" aria-label="Painéis">
              {#each [["mod", "Módulos"], ["cat", "Catálogo"], ["amb", "Ambiente"]] as [id, r] (id)}
                <button type="button" role="tab" id="ptab-{id}" aria-controls="ppane-{id}" aria-selected={aba === id} onclick={() => (aba = id as typeof aba)}>{r}</button>
              {/each}
            </div>
            {@render botoesFolha()}
          </div>
          <div role="tabpanel" id="ppane-{aba}" aria-labelledby="ptab-{aba}">
            {#if aba === "mod"}<PainelModulos {editor} />{:else if aba === "cat"}<PainelCatalogo {editor} {conta} nuvem={catalogoNuvem} compatibilidade={compatibilidadeApi} {avisar} />{:else}<PainelAmbiente {editor} />{/if}
          </div>
        </aside>
        <Palco {editor} {tema} nomeEmpresa={empresa.atual?.perfil.nome ?? null} aoTocarModulo={() => (lado = "props")} aoEditar={() => abrirFolha("props")} aoMontar={adicionarPrimeiro} orientacao={primeiroUso?.mostrar ? { aoDispensar: primeiroUso.dispensar, aoNovo: () => { primeiroUso.dispensar(); barra?.abrirNovo(); } } : null} />
        <aside class="panel right" aria-label="Propriedades" tabindex="-1" bind:this={painelProps}>
          <div class="folha-cab"><h2>Propriedades</h2>{@render botoesFolha()}</div>
          <Inspetor {editor} />
        </aside>
      </main>
      <div class="paginas">
        <Documentos {editor} {conta} {sync} {avisar} {empresa} />
      </div>
    </div>
  </div>
  {#if painel}
    <!-- O toque fora é um atalho; pelo teclado, Esc e o botão Fechar. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="veu" onclick={() => fecharPainel()}></div>
    {#if painel === "producao"}<PainelProducao {conta} {avisar} aoFechar={() => fecharPainel()} />
    {:else if painel === "empresa"}<PainelEmpresa {conta} {empresa} {avisar} {aoAlterar} aoFechar={() => fecharPainel()} />
    {:else if painel === "equipe"}<PainelEquipe {conta} {avisar} {aoAlterar} aoFechar={() => fecharPainel()} />
    {:else}<PainelPlano {conta} api={assinaturaApi} aoFechar={() => fecharPainel()} aoCarregar={(a) => (assinatura = a)} />{/if}
  {/if}
  </div>
  </div>
  <dialog bind:this={dlgDescartar} aria-labelledby="tituloDescartar" onclose={() => { decidir?.(descartar); decidir = null; }}>
    <div class="dh"><h2 id="tituloDescartar">Sair sem salvar?</h2></div>
    <div class="db"><p>Você mudou dados deste painel e ainda não salvou. Se sair agora, essas mudanças se perdem.</p></div>
    <div class="df">
      <button class="btn danger" type="button" onclick={() => { descartar = true; dlgDescartar?.close(); }}>Descartar mudanças</button>
      <!-- svelte-ignore a11y_autofocus -->
      <button class="btn pri" type="button" autofocus onclick={() => dlgDescartar?.close()}>Continuar editando</button>
    </div>
  </dialog>
  <div class="toast" class:show={!!aviso} role="status" aria-live="polite">{aviso ?? ""}</div>
</div>

<style>
  .faixa-plano { flex: none; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 6px 12px; font-size: 13px; line-height: 1.35;
    background: var(--surface); border-bottom: 2px solid var(--pencil); color: var(--ink); }
  .faixa-plano .btn { flex: none; }
  .faixa-plano.expirada { border-bottom-color: var(--danger); font-weight: 600; }
  /* R11a: a faixa da exclusão fica presa no topo se a página rolar (telas muito baixas). */
  .faixa-plano.exclusao { position: sticky; top: 0; z-index: 30; border-bottom-width: 3px; }
</style>
