<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import type { ResumoProjeto } from "../lib/persistencia";
  import { slug } from "../lib/formato";
  import Conta from "./Conta.svelte";
  import Icone from "./Icone.svelte";
  import ItensConta from "./ItensConta.svelte";
  import Suspenso from "./Suspenso.svelte";
  import { irParaDocumentos } from "../lib/ir-para-documentos";
  import { faixa } from "../lib/faixa.svelte";
  import { infoNuvem } from "../lib/status-nuvem";
  import type { Conta as EstadoConta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";
  import type { ResumoRemoto } from "../lib/nuvem";
  import StatusNuvem from "./StatusNuvem.svelte";

  import { podeVerOrdens } from "../lib/ordens";
  import { podeGerirEquipe } from "../lib/equipe";
  import { criarAssinaturaApi, type ResumoArquivado } from "../lib/assinatura";

  import type { EmpresaSessao } from "../lib/empresa-sessao.svelte";

  let { editor, tema, aoTrocarTema, avisar, conta, sync, aoAbrirDocumentos = irParaDocumentos, aoAbrirProducao, aoAbrirEmpresa, aoAbrirEquipe, aoAbrirPlano, empresa, assinaturaApi = criarAssinaturaApi() }: {
    editor: Editor; tema: "light" | "dark"; aoTrocarTema: () => void; avisar: (msg: string) => void; conta: EstadoConta; sync?: Sincronizador;
    /** Leva aos Documentos, abaixo do 3D (o App fecha antes o painel da empresa, se houver). */
    aoAbrirDocumentos?: () => void;
    aoAbrirProducao?: () => void;
    aoAbrirEmpresa?: () => void;
    /** Equipe (F3.4d): só o dono. */
    aoAbrirEquipe?: () => void;
    /** Plano (F3.5a): todos os papéis com login. */
    aoAbrirPlano?: () => void;
    /** Arquivar e desarquivar projetos (R9c). */
    assinaturaApi?: ReturnType<typeof criarAssinaturaApi>;
    /** Empresa da sessão: o padrão comercial dela vale para os projetos novos. */
    empresa?: EmpresaSessao;
  } = $props();
  /** Ordens de produção: só com login (não na demonstração) e para quem tem papel de ver a fila. */
  const veProducao = $derived(!!aoAbrirProducao && conta.estado !== "carregando" && !!conta.estado?.autenticado && podeVerOrdens(conta.estado.papeis));
  /** Empresa (perfil, logo e padrão comercial): só com login; todos os papéis veem, só o dono edita. */
  const veEmpresa = $derived(!!aoAbrirEmpresa && conta.autenticado);
  const veEquipe = $derived(!!aoAbrirEquipe && conta.estado !== "carregando" && !!conta.estado?.autenticado && podeGerirEquipe(conta.estado.papeis));
  let soNaNuvem = $state<ResumoRemoto[]>([]);
  let arquivados = $state<ResumoArquivado[]>([]);
  let ocupado = $state<string | null>(null);
  /** Arquivar mexe na nuvem: só quem escreve projetos (dono e projetista, R5). */
  const escreve = $derived(conta.estado !== "carregando" && !!conta.estado?.autenticado && !!conta.estado.papeis?.some((p) => p === "dono" || p === "projetista"));
  let carregandoNuvem = $state(false);
  let dlgEntrar: HTMLDialogElement;

  let dlgNovo: HTMLDialogElement;
  let dlgProjetos: HTMLDialogElement;
  let projetos = $state<ResumoProjeto[]>([]);
  let novoNome = $state("");
  let novoBase = $state<"vazio" | "exemplo">("vazio");

  async function abrirLista() {
    projetos = await editor.listarProjetos();
    soNaNuvem = [];
    arquivados = [];
    dlgProjetos.showModal();
    if (sync && conta.autenticado) {
      carregandoNuvem = true;
      try { soNaNuvem = await sync.listarSoNaNuvem(projetos.map((p) => p.id)); }
      catch { avisar("Não foi possível listar os projetos da nuvem agora."); }
      finally { carregandoNuvem = false; }
      const r = await assinaturaApi.arquivados();
      if (r.ok) arquivados = r.itens;
    }
  }
  /** Arquivar só organiza a lista: não devolve a vaga do mês (Z48); o projeto continua na nuvem e neste navegador. */
  async function arquivar(p: ResumoProjeto) {
    if (!confirm(`Arquivar "${p.nome}"? Ele sai da lista de projetos ativos, mas continua guardado e pode ser desarquivado. Arquivar não devolve a vaga de projetos novos do mês.`)) return;
    ocupado = p.id;
    try {
      const r = await assinaturaApi.arquivar(p.id);
      if (!r.ok) { avisar(r.mensagem); return; }
      avisar(`"${p.nome}" arquivado.`);
      sync?.agendar(0);
      const a = await assinaturaApi.arquivados();
      if (a.ok) arquivados = a.itens;
    } finally { ocupado = null; }
  }
  async function desarquivar(p: ResumoArquivado) {
    ocupado = p.id;
    try {
      const r = await assinaturaApi.desarquivar(p.id);
      if (!r.ok) { avisar(r.mensagem); return; }
      arquivados = arquivados.filter((x) => x.id !== p.id);
      avisar(`"${p.nome}" voltou para os projetos ativos.`);
    } finally { ocupado = null; }
  }
  async function abrirDaNuvem(id: string) {
    try { await sync!.abrirDaNuvem(id); dlgProjetos.close(); avisar("Projeto baixado da nuvem"); }
    catch { avisar("Não foi possível baixar o projeto agora."); }
  }
  async function excluir(p: ResumoProjeto) {
    const msg = p.naNuvem
      ? `Remover "${p.nome}" deste navegador? Ele continua guardado na nuvem e pode ser baixado de novo.`
      : `Excluir "${p.nome}"? Ele só existe neste navegador: não é possível desfazer.`;
    if (!confirm(msg)) return;
    await editor.excluir(p.id);
    projetos = await editor.listarProjetos();
  }
  export async function abrirNovo() { novoNome = `Projeto ${(await editor.listarProjetos()).length + 1}`; dlgNovo.showModal(); }
  function criar() {
    // Padrão da empresa só com login e com a empresa já carregada; sem rede ou na demonstração vale o padrão do sistema.
    const config = conta.autenticado ? empresa?.configPadrao ?? null : null;
    editor.novoProjeto({ nome: novoNome.trim() || "Projeto", base: novoBase, config });
    dlgNovo.close();
    avisar(config ? "Projeto criado com o padrão da empresa" : "Projeto criado");
  }

  function exportar() {
    if (conta.demonstracao) { dlgEntrar.showModal(); return; }   // meio-termo: exportar pede login (offline segue liberado)
    const blob = new Blob([editor.exportar()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${slug(editor.projeto.name)}.esquadro.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function importar(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const f = el.files?.[0]; el.value = "";
    if (!f) return;
    const r = await editor.importarArquivo(await f.text());
    avisar(r.ok ? "Projeto importado" : r.erro);
  }

  // Menus (SPEC-009 R4–R7): na faixa ampla, menus suspensos; nas outras, uma gaveta modal com os mesmos grupos. A gaveta abre
  // ABAIXO da barra, para não cobrir a faixa legal da exclusão da conta, que fica acima dela.
  let cabecalho = $state<HTMLElement>();
  let gaveta = $state<HTMLDialogElement>();
  let gavetaAberta = $state(false);
  let gavetaTopo = $state(0);
  let importarEl: HTMLInputElement;
  const temGrupoEmpresa = $derived(veProducao || veEmpresa || veEquipe || (!!aoAbrirPlano && conta.autenticado));
  const nuvem = $derived(sync ? infoNuvem(conta, sync) : null);
  const medirBarra = () => { gavetaTopo = Math.max(0, Math.round(cabecalho?.getBoundingClientRect().bottom ?? 0)); };
  function abrirGaveta() { medirBarra(); gaveta?.showModal(); gavetaAberta = true; }
  /** Fecha antes de agir: o foco volta ao botão Menu, e um diálogo aberto pela ação também o devolve para lá. */
  function escolherNaGaveta(acao?: () => unknown) { gaveta?.close(); acao?.(); }
  /**
   * Toque fora da gaveta. O aviso de exclusão da conta continua à vista acima dela, mas um diálogo modal deixa o resto da página
   * sem ação: se o toque caiu no botão Assinar do aviso, a gaveta fecha e o botão age, sem pedir um segundo toque.
   */
  function tocarFora(e: MouseEvent) {
    gaveta?.close();
    document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".faixa-plano.exclusao button")?.click();
  }
  $effect(() => { if (faixa.ampla) gavetaAberta = false; });

  const data = (t: number) => new Date(t).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
</script>

<svelte:window onresize={() => { if (gavetaAberta) medirBarra(); }} />

{#snippet itensProjeto(escolher: (acao?: () => unknown) => void)}
  <button class="item-menu" type="button" onclick={() => escolher(abrirNovo)}><Icone nome="novo" />Novo projeto</button>
  <button class="item-menu" type="button" onclick={() => escolher(abrirLista)}><Icone nome="pasta" />Projetos</button>
  <button class="item-menu" type="button" onclick={() => escolher(exportar)}><Icone nome="exportar" />Exportar projeto</button>
  <button class="item-menu" type="button" onclick={() => escolher(() => importarEl.click())}><Icone nome="importar" />Importar projeto</button>
{/snippet}
{#snippet itensEmpresa(escolher: (acao?: () => unknown) => void)}
  {#if veProducao}<button class="item-menu" type="button" onclick={() => escolher(aoAbrirProducao)}><Icone nome="producao" />Produção</button>{/if}
  {#if veEmpresa}<button class="item-menu" type="button" onclick={() => escolher(aoAbrirEmpresa)}><Icone nome="empresa" />Dados da empresa</button>{/if}
  {#if veEquipe}<button class="item-menu" type="button" onclick={() => escolher(aoAbrirEquipe)}><Icone nome="equipe" />Equipe</button>{/if}
  {#if aoAbrirPlano && conta.autenticado}<button class="item-menu" type="button" onclick={() => escolher(aoAbrirPlano)}><Icone nome="plano" />Plano</button>{/if}
{/snippet}

<header class="top" bind:this={cabecalho}>
  <div class="brand" role="img" aria-label="Esquadro 3D">
    <svg viewBox="0 0 26 26" aria-hidden="true"><path d="M3 3h6v14h14v6H3z" fill="var(--pencil)"/><path d="M3 3h6v14h14v6H3z" fill="none" stroke="var(--ink)" stroke-width="1.4"/><path d="M5 7h2M5 10h2M5 13h2M12 19v2M15 19v2M18 19v2" stroke="var(--ink)" stroke-width="1.2"/></svg>
    <span class="marca" aria-hidden="true">Esquadro</span>
  </div>
  <div class="titulo">
    <label class="sr" for="nomeProjeto">Nome do projeto</label>
    <input id="nomeProjeto" class="projname" value={editor.projeto.name} onchange={(e) => editor.renomear(e.currentTarget.value)} />
    {#if sync}<StatusNuvem {conta} {sync} />{/if}
  </div>
  <div class="historico">
    <button class="btn ghost so-icone" type="button" disabled={!editor.podeDesfazer} onclick={() => editor.desfazer()} title="Desfazer (Ctrl+Z)" aria-label="Desfazer"><Icone nome="desfazer" tamanho={20} /></button>
    <button class="btn ghost so-icone" type="button" disabled={!editor.podeRefazer} onclick={() => editor.refazer()} title="Refazer (Ctrl+Shift+Z)" aria-label="Refazer"><Icone nome="refazer" tamanho={20} /></button>
  </div>
  <span class="sp"></span>
  <button class="btn docs-barra" type="button" onclick={() => aoAbrirDocumentos()} title="Orçamento, lista de material, plano de corte, arquivos e etiquetas"><Icone nome="documento" />Documentos</button>
  {#if faixa.ampla}
    <Suspenso id="menu-projeto" rotulo="Projeto" itens={itensProjeto} />
    {#if temGrupoEmpresa}<Suspenso id="menu-empresa" rotulo="Empresa" itens={itensEmpresa} />{/if}
  {/if}
  <Conta {conta} {avisar} {tema} {aoTrocarTema} sessaoExpirada={conta.autenticado && sync?.situacao === "sessao-expirada"} />
  {#if !faixa.ampla}
    <button class="btn ghost menu-barra" type="button" aria-label="Menu" aria-haspopup="dialog" aria-expanded={gavetaAberta} onclick={abrirGaveta}><Icone nome="menu" tamanho={24} /></button>
  {/if}
</header>
<input bind:this={importarEl} id="importarArquivo" type="file" hidden aria-label="Arquivo do projeto" accept=".json,application/json" onchange={importar} />

{#if !faixa.ampla}
  <!-- Toque no fundo: o alvo do evento é o próprio <dialog>. Esc e foco preso são do navegador. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <dialog class="gaveta" bind:this={gaveta} aria-labelledby="tituloGaveta" style:--gaveta-topo="{gavetaTopo}px" onclose={() => (gavetaAberta = false)} onclick={(e) => { if (e.target === gaveta) tocarFora(e); }}>
    <div class="gaveta-corpo">
      <div class="gaveta-cab"><h2 id="tituloGaveta">Menu</h2><button class="btn ghost so-icone" type="button" aria-label="Fechar menu" onclick={() => gaveta?.close()}><Icone nome="fechar" tamanho={20} /></button></div>
      {#if nuvem}<p class="gaveta-nuvem"><b>{nuvem.texto}.</b> {nuvem.dica}</p>{/if}
      <section aria-labelledby="gav-projeto"><h3 id="gav-projeto">Projeto</h3>{@render itensProjeto(escolherNaGaveta)}</section>
      {#if temGrupoEmpresa}<section aria-labelledby="gav-empresa"><h3 id="gav-empresa">Empresa</h3>{@render itensEmpresa(escolherNaGaveta)}</section>{/if}
      <section aria-labelledby="gav-conta"><h3 id="gav-conta">{conta.autenticado ? "Conta" : "Conta e ajuda"}</h3><ItensConta {conta} {tema} {aoTrocarTema} escolher={escolherNaGaveta} /></section>
    </div>
  </dialog>
{/if}

<dialog bind:this={dlgEntrar} aria-labelledby="tituloEntrar">
  <div class="dh"><h2 id="tituloEntrar">Entre para exportar</h2><button class="btn ghost so-icone" type="button" aria-label="Fechar" onclick={() => dlgEntrar.close()}><Icone nome="fechar" tamanho={20} /></button></div>
  <div class="db"><p>Exportar o projeto é para quem tem conta no Esquadro. Entre para exportar e guardar seus projetos na nuvem. O que você fez até agora continua salvo neste navegador. Ainda não tem conta? <a href="/cadastro">Criar conta da marcenaria</a>.</p></div>
  <div class="df">
    <button class="btn" type="button" onclick={() => dlgEntrar.close()}>Agora não</button>
    <button class="btn pri" type="button" onclick={() => conta.entrar()}>Entrar</button>
  </div>
</dialog>

<dialog bind:this={dlgNovo} aria-labelledby="tituloNovo">
  <div class="dh"><h2 id="tituloNovo">Novo projeto</h2><button class="btn ghost so-icone" type="button" aria-label="Fechar" onclick={() => dlgNovo.close()}><Icone nome="fechar" tamanho={20} /></button></div>
  <div class="db stack">
    <div><label class="lab" for="npNome">Nome</label><input id="npNome" class="inp" bind:value={novoNome} /></div>
    <div><label class="lab" for="npBase">Começar com</label>
      <select id="npBase" bind:value={novoBase}><option value="vazio">Ambiente vazio</option><option value="exemplo">Cozinha de exemplo</option></select></div>
  </div>
  <div class="df"><button class="btn pri" type="button" onclick={criar}>Criar projeto</button></div>
</dialog>

<dialog bind:this={dlgProjetos} aria-labelledby="tituloProjetos">
  <div class="dh"><h2 id="tituloProjetos">Projetos</h2><button class="btn ghost so-icone" type="button" aria-label="Fechar" onclick={() => dlgProjetos.close()}><Icone nome="fechar" tamanho={20} /></button></div>
  <div class="db">
    <h3 class="sub-lista">Neste navegador</h3>
    <ul class="lista" aria-label="Projetos neste navegador">
      {#each projetos as p (p.id)}
        <li>
          <div><b>{p.nome}</b><small>{p.qtdModulos} módulos · alterado em {data(p.atualizado)} · {p.naNuvem ? "na nuvem" : "só neste navegador"}</small></div>
          <button class="btn sm" type="button" disabled={p.id === editor.projeto.id} onclick={async () => { await editor.abrir(p.id); dlgProjetos.close(); }}>Abrir</button>
          {#if p.naNuvem && escreve && !arquivados.some((x) => x.id === p.id)}
            <button class="btn sm" type="button" disabled={ocupado === p.id} onclick={() => arquivar(p)} title="Sai da lista de ativos; o projeto continua guardado">Arquivar</button>
          {/if}
          <button class="btn sm danger" type="button" onclick={() => excluir(p)}>{p.naNuvem ? "Remover daqui" : "Excluir"}</button>
        </li>
      {/each}
    </ul>
    {#if conta.autenticado}
      <h3 class="sub-lista">Na nuvem, ainda não neste navegador</h3>
      {#if carregandoNuvem}
        <p class="vazio">Consultando a nuvem…</p>
      {:else if soNaNuvem.length}
        <ul class="lista" aria-label="Projetos só na nuvem">
          {#each soNaNuvem as p (p.id)}
            <li>
              <div><b>{p.nome}</b><small>{p.qtdModulos} módulos · alterado em {new Date(p.atualizadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</small></div>
              <button class="btn sm" type="button" onclick={() => abrirDaNuvem(p.id)}>Baixar e abrir</button>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="vazio">Todos os seus projetos da nuvem já estão neste navegador.</p>
      {/if}
      {#if arquivados.length}
        <h3 class="sub-lista">Arquivados</h3>
        <ul class="lista" aria-label="Projetos arquivados">
          {#each arquivados as p (p.id)}
            <li>
              <div><b>{p.nome}</b><small>{p.qtdModulos} módulos · alterado em {new Date(p.atualizadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</small></div>
              {#if escreve}<button class="btn sm" type="button" disabled={ocupado === p.id} onclick={() => desarquivar(p)}>Desarquivar</button>{/if}
            </li>
          {/each}
        </ul>
      {/if}
    {:else if conta.demonstracao}
      <p class="vazio">Entre na sua conta para ver e guardar projetos na nuvem.</p>
    {/if}
  </div>
  <div class="df"><button class="btn" type="button" onclick={async () => { await editor.duplicar(); dlgProjetos.close(); avisar("Cópia criada"); }}>Duplicar o projeto aberto</button></div>
</dialog>

<style>
  .sub-lista { font-size: 15px; color: var(--muted); margin: 8px 0; }
  .sub-lista + .lista { margin-bottom: 14px; }
  .vazio { color: var(--muted); font-size: 14px; margin: 0 0 8px; }
  .lista { list-style: none; margin: 0; padding: 0; }
  .lista li { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--line); }
  .lista li > div { flex: 1 1 100%; min-width: 0; overflow-wrap: anywhere; }
  .lista small { display: block; color: var(--muted); font-size: 12px; }
  @media (min-width: 768px) { .lista li > div { flex: 1 1 0; } }

  .so-icone { justify-content: center; min-width: 38px; min-height: 38px; padding: 0; }
  .historico { display: flex; flex: none; }
  .docs-barra, .marca { display: none; }
  .titulo { position: relative; flex: 1 1 0; min-width: 0; display: flex; }
  .menu-barra { flex: none; justify-content: center; min-width: 44px; min-height: 44px; padding: 0; }
  @media (min-width: 768px) {
    .marca { display: inline; }
    .docs-barra { display: inline-flex; flex: none; min-height: 38px; }
    .titulo { flex: 0 1 auto; gap: 10px; align-items: center; }
  }

  .gaveta { position: fixed; inset: var(--gaveta-topo) 0 0 auto; margin: 0; width: min(320px, 88vw); max-width: none; height: auto; max-height: none; overflow: auto;
    border: 0; border-left: 1px solid var(--line); border-radius: 0; box-shadow: 0 0 0 100vmax rgba(10, 15, 16, .45); clip-path: inset(0 0 0 -100vw); }
  .gaveta::backdrop { top: 0; background: transparent; }
  .gaveta[open] { animation: gaveta .16s ease-out; }
  @keyframes gaveta { from { translate: 24px 0; opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .gaveta[open] { animation: none; } }
  .gaveta-corpo { min-height: 100%; padding: 0 8px calc(16px + env(safe-area-inset-bottom, 0px)); }
  .gaveta-cab { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; padding: 6px 0 6px 10px; background: var(--surface); }
  .gaveta-cab h2 { font-size: 20px; }
  .gaveta-nuvem { margin: 0 2px 4px; padding: 8px 10px; border-radius: 6px; background: var(--surface2); font-size: 13px; color: var(--muted); }
  .gaveta-nuvem b { color: var(--ink); }
  .gaveta section { padding: 8px 0; border-top: 1px solid var(--line); }
  .gaveta-nuvem + section { margin-top: 8px; }
  .gaveta h3 { padding: 2px 10px 4px; font-size: 14px; color: var(--muted); }
</style>
