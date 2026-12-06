<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import type { ResumoProjeto } from "../lib/persistencia";
  import { slug } from "../lib/formato";
  import Conta from "./Conta.svelte";
  import AvisoDemonstracao from "./AvisoDemonstracao.svelte";
  import type { Conta as EstadoConta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";
  import type { ResumoRemoto } from "../lib/nuvem";
  import StatusNuvem from "./StatusNuvem.svelte";

  import { podeVerOrdens } from "../lib/ordens";
  import { podeGerirEquipe } from "../lib/equipe";
  import { criarAssinaturaApi, type ResumoArquivado } from "../lib/assinatura";

  import type { EmpresaSessao } from "../lib/empresa-sessao.svelte";

  let { editor, tema, aoTrocarTema, avisar, conta, sync, aoAbrirProducao, aoAbrirEmpresa, aoAbrirEquipe, aoAbrirPlano, empresa, assinaturaApi = criarAssinaturaApi() }: {
    editor: Editor; tema: "light" | "dark"; aoTrocarTema: () => void; avisar: (msg: string) => void; conta: EstadoConta; sync?: Sincronizador;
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
  /** R9c: arquivar libera a vaga do plano; o projeto continua na nuvem e neste navegador. */
  async function arquivar(p: ResumoProjeto) {
    if (!confirm(`Arquivar "${p.nome}"? Ele sai da lista de projetos ativos e libera uma vaga do plano, mas continua guardado e pode ser desarquivado.`)) return;
    ocupado = p.id;
    try {
      const r = await assinaturaApi.arquivar(p.id);
      if (!r.ok) { avisar(r.mensagem); return; }
      avisar(`"${p.nome}" arquivado.`);
      sync?.agendar(0);   // um projeto que esperava vaga pode ir para a nuvem agora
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
  async function abrirNovo() { novoNome = `Projeto ${(await editor.listarProjetos()).length + 1}`; dlgNovo.showModal(); }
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
  /** A seção fica abaixo do 3D, que ocupa a tela: o botão leva até ela e põe o foco lá (teclado e leitor de tela). */
  function irParaDocumentos() {
    const alvo = document.getElementById("documentos");
    if (!alvo) return;
    const suave = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    alvo.scrollIntoView({ behavior: suave ? "smooth" : "auto", block: "start" });
    alvo.focus({ preventScroll: true });
  }
  const data = (t: number) => new Date(t).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
</script>

<header class="top">
  <div class="brand" aria-label="Esquadro 3D">
    <svg viewBox="0 0 26 26" aria-hidden="true"><path d="M3 3h6v14h14v6H3z" fill="var(--pencil)"/><path d="M3 3h6v14h14v6H3z" fill="none" stroke="var(--ink)" stroke-width="1.4"/><path d="M5 7h2M5 10h2M5 13h2M12 19v2M15 19v2M18 19v2" stroke="var(--ink)" stroke-width="1.2"/></svg>
    Esquadro
  </div>
  <label class="sr" for="nomeProjeto">Nome do projeto</label>
  <input id="nomeProjeto" class="projname" value={editor.projeto.name} onchange={(e) => editor.renomear(e.currentTarget.value)} />
  {#if sync}<StatusNuvem {conta} {sync} />{/if}
  <button class="btn ghost" type="button" disabled={!editor.podeDesfazer} onclick={() => editor.desfazer()} title="Desfazer (Ctrl+Z)" aria-label="Desfazer">↶</button>
  <button class="btn ghost" type="button" disabled={!editor.podeRefazer} onclick={() => editor.refazer()} title="Refazer (Ctrl+Shift+Z)" aria-label="Refazer">↷</button>
  <span class="sp"></span>
  <button class="btn" type="button" onclick={irParaDocumentos} title="Orçamento, lista de material, plano de corte, arquivos e etiquetas">Documentos</button>
  {#if veProducao}<button class="btn" type="button" onclick={aoAbrirProducao} title="Fila de ordens de produção das propostas aprovadas">Produção</button>{/if}
  {#if veEmpresa}<button class="btn" type="button" onclick={aoAbrirEmpresa} title="Perfil, logo e padrão comercial da empresa">Empresa</button>{/if}
  {#if veEquipe}<button class="btn" type="button" onclick={aoAbrirEquipe} title="Convidar pessoas e definir os papéis da equipe">Equipe</button>{/if}
  {#if aoAbrirPlano && conta.autenticado}<button class="btn" type="button" onclick={aoAbrirPlano} title="Plano da empresa, limites e uso">Plano</button>{/if}
  <button class="btn" type="button" onclick={abrirNovo}>Novo</button>
  <button class="btn" type="button" onclick={abrirLista}>Projetos</button>
  <button class="btn" type="button" onclick={exportar}>Exportar projeto</button>
  <label class="btn" for="importarArquivo">Importar projeto<input id="importarArquivo" class="sr" type="file" accept=".json,application/json" onchange={importar} /></label>
  <a class="btn ghost" href="/ajuda" target="_blank" rel="noopener" title="Guias passo a passo do Esquadro (abre em nova aba)">Ajuda<span class="sr"> (abre em nova aba)</span></a>
  <button class="btn ghost" type="button" onclick={aoTrocarTema} aria-label="Alternar tema claro ou escuro" aria-pressed={tema === "dark"}>◐</button>
  <Conta {conta} {avisar} />
  <AvisoDemonstracao {conta} />
</header>

<dialog bind:this={dlgEntrar} aria-labelledby="tituloEntrar">
  <div class="dh"><h2 id="tituloEntrar">Entre para exportar</h2><button class="btn ghost" type="button" aria-label="Fechar" onclick={() => dlgEntrar.close()}>✕</button></div>
  <div class="db"><p>Exportar o projeto é para quem tem conta no Esquadro. Entre para exportar e guardar seus projetos na nuvem. O que você fez até agora continua salvo neste navegador. Ainda não tem conta? <a href="/cadastro">Criar conta da marcenaria</a>.</p></div>
  <div class="df">
    <button class="btn" type="button" onclick={() => dlgEntrar.close()}>Agora não</button>
    <button class="btn pri" type="button" onclick={() => conta.entrar()}>Entrar</button>
  </div>
</dialog>

<dialog bind:this={dlgNovo} aria-labelledby="tituloNovo">
  <div class="dh"><h2 id="tituloNovo">Novo projeto</h2><button class="btn ghost" type="button" aria-label="Fechar" onclick={() => dlgNovo.close()}>✕</button></div>
  <div class="db stack">
    <div><label class="lab" for="npNome">Nome</label><input id="npNome" class="inp" bind:value={novoNome} /></div>
    <div><label class="lab" for="npBase">Começar com</label>
      <select id="npBase" bind:value={novoBase}><option value="vazio">Ambiente vazio</option><option value="exemplo">Cozinha de exemplo</option></select></div>
  </div>
  <div class="df"><button class="btn pri" type="button" onclick={criar}>Criar projeto</button></div>
</dialog>

<dialog bind:this={dlgProjetos} aria-labelledby="tituloProjetos">
  <div class="dh"><h2 id="tituloProjetos">Projetos</h2><button class="btn ghost" type="button" aria-label="Fechar" onclick={() => dlgProjetos.close()}>✕</button></div>
  <div class="db">
    <h3 class="sec">Neste navegador</h3>
    <ul class="lista" aria-label="Projetos neste navegador">
      {#each projetos as p (p.id)}
        <li>
          <div><b>{p.nome}</b><small>{p.qtdModulos} módulos · alterado em {data(p.atualizado)} · {p.naNuvem ? "na nuvem" : "só neste navegador"}</small></div>
          <button class="btn sm" type="button" disabled={p.id === editor.projeto.id} onclick={async () => { await editor.abrir(p.id); dlgProjetos.close(); }}>Abrir</button>
          {#if p.naNuvem && escreve && !arquivados.some((x) => x.id === p.id)}
            <button class="btn sm" type="button" disabled={ocupado === p.id} onclick={() => arquivar(p)} title="Libera uma vaga do plano; o projeto continua guardado">Arquivar</button>
          {/if}
          <button class="btn sm danger" type="button" onclick={() => excluir(p)}>{p.naNuvem ? "Remover daqui" : "Excluir"}</button>
        </li>
      {/each}
    </ul>
    {#if conta.autenticado}
      <h3 class="sec">Na nuvem, ainda não neste navegador</h3>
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
        <h3 class="sec">Arquivados</h3>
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
  a.btn { color: inherit; text-decoration: none; }
  .sec { font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); margin: 4px 0 8px; }
  .sec + .lista { margin-bottom: 14px; }
  .vazio { color: var(--muted); font-size: 14px; margin: 0 0 8px; }
  .lista { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .lista li { display: grid; grid-template-columns: 1fr auto auto; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .lista small { display: block; color: var(--muted); font-size: 12px; }
  dialog { border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--ink); padding: 0; width: min(560px, 94vw); }
  dialog::backdrop { background: rgba(0, 0, 0, .35); }
  .dh, .df { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; }
  .db { padding: 6px 14px 12px; max-height: 60vh; overflow: auto; }
  .df { justify-content: flex-end; border-top: 1px solid var(--line); }
</style>
