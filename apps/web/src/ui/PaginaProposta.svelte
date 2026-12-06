<script lang="ts">
  // Página pública da proposta (F3.2, ADR-0018): o cliente final abre o link no celular, sem login, vê o 3D em modo
  // leitura e os valores, e aprova ou pede ajuste. Só mostra o que a VisaoCliente traz (lista de permitidos).
  import { onMount, tick } from "svelte";
  import type { ItemCatalogo } from "@esquadro/core";
  import type { ProjetoEditor } from "@esquadro/editor-estado";
  import type { Cena } from "../viewer/cena";
  import { brl, medidas, n1 } from "../lib/formato";
  import { corDosMateriais, ROTULO_MOVEL_NA_FOTO, ROTULO_VER_NO_ESPACO } from "../lib/ver-no-espaco";
    import { temMedidasEstimadas } from "../lib/medidas-estimadas";
  import VerNoEspaco from "./VerNoEspaco.svelte";
  import type MovelNaFoto from "./MovelNaFoto.svelte";
  import {
    corDestaque, criarApiPropostaPublica, documentoNaProposta, ErroProposta, MENSAGENS, urlLogoProposta,
    type ApiPropostaPublica, type Decisao, type VisaoCliente,
  } from "../lib/proposta-publica";

  let { token, api = criarApiPropostaPublica(), carregarCena = () => import("../viewer/cena"), carregarVisualizador, carregarMovelNaFoto = () => import("./MovelNaFoto.svelte") }: {
    token: string;
    api?: ApiPropostaPublica;
    /** Injetável para os testes de componente (jsdom não tem WebGL). */
    carregarCena?: () => Promise<{ Cena: typeof Cena }>;
    /** Injetável para os testes: carrega o <model-viewer> do "Ver no meu espaço" (veja VerNoEspaco). */
    carregarVisualizador?: () => Promise<unknown>;
    /** Injetável para os testes: carrega o diálogo "Móvel na foto" (chunk à parte, só no clique — SPEC-008 R24). */
    carregarMovelNaFoto?: () => Promise<{ default: typeof MovelNaFoto }>;
  } = $props();

  let proposta = $state.raw<VisaoCliente | null>(null);
  let erroCarga = $state<string | null>(null);
  let carregando = $state(true);

  // decisão
  let dialogo = $state<HTMLDialogElement>();
  let campoNome = $state<HTMLInputElement>();
  let pedindo = $state<Decisao | null>(null);
  let nome = $state("");
  let comentario = $state("");
  let enviando = $state(false);
  let erroDecisao = $state<string | null>(null);
  let tituloResultado = $state<HTMLElement>();

  // 3D
  let canvas = $state<HTMLCanvasElement>();
  let cena = $state.raw<Cena | null>(null);
  let erro3d = $state<string | null>(null);
  // Ver no meu espaço (F7.2, SPEC-008 R12): usa a cena da versão emitida e as cores de cena.materiais.
  let verEspaco = $state(false);
  let botaoEspaco = $state<HTMLButtonElement>();
  const fecharVerNoEspaco = () => { verEspaco = false; botaoEspaco?.focus(); };
  // Móvel na foto (F7.3b, SPEC-008 R24): o diálogo vem de um chunk à parte, baixado só no clique.
  let Dialogo = $state.raw<typeof MovelNaFoto | null>(null);
  let botaoFoto = $state<HTMLButtonElement>();
  let falhaFoto = $state<string | null>(null);
  async function abrirMovelNaFoto() {
    falhaFoto = null;
    try { Dialogo = (await carregarMovelNaFoto()).default; }
    catch { falhaFoto = "Não foi possível abrir o “Móvel na foto” agora. Verifique a conexão e tente novamente."; }
  }
  const fecharMovelNaFoto = () => { Dialogo = null; botaoFoto?.focus(); };

  const reais = (centavos: number) => brl(centavos / 100);
  const data = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

  const AVISOS: Record<string, { titulo: string; texto: string; tom: "ok" | "info" | "alerta" }> = {
    aprovado: { titulo: "Proposta aprovada", texto: "Obrigado! A marcenaria foi avisada e vai entrar em contato para combinar os próximos passos.", tom: "ok" },
    ajuste_pedido: { titulo: "Ajuste solicitado", texto: "Recebemos o seu pedido. A marcenaria vai revisar e enviar uma nova versão da proposta.", tom: "info" },
    substituido: { titulo: "Proposta substituída", texto: "Esta versão foi substituída por uma mais recente. Peça o link atualizado a quem enviou a proposta.", tom: "alerta" },
    expirado: { titulo: "Proposta vencida", texto: "Esta proposta passou da validade. Fale com a marcenaria para receber uma nova.", tom: "alerta" },
    cancelado: { titulo: "Proposta cancelada", texto: "Esta proposta foi cancelada pela marcenaria e não pode mais ser respondida.", tom: "alerta" },
  };
  const aviso = $derived(proposta ? AVISOS[proposta.status] ?? null : null);
  // Identidade da empresa (SPEC-007 R26): logo, nome, contatos e cor de destaque; sem empresa, a aparência de sempre.
  const empresa = $derived(proposta?.empresa?.nome?.trim() ? proposta.empresa : null);
  const destaque = $derived(corDestaque(empresa));
  const documento = $derived(documentoNaProposta(empresa));
  let logoFalhou = $state(false);
  const mostraLogo = $derived(!!empresa?.logo && !logoFalhou);
  const podeDecidir = $derived(!!proposta && (proposta.status === "emitido" || proposta.status === "enviado"));

  async function carregar() {
    try {
      proposta = await api.obter(token);
      erroCarga = null;
    } catch (e) {
      erroCarga = e instanceof ErroProposta ? e.message : MENSAGENS.servidor;
    } finally {
      carregando = false;
    }
  }

  onMount(() => {
    document.title = "Proposta — Esquadro 3D";
    void carregar();
  });

  // A cena só existe quando há proposta (o canvas aparece junto); three.js num chunk próprio, como no Palco.
  // Depende só do canvas (que aparece com a proposta): mudar o status não recria a cena.
  $effect(() => {
    const alvo = canvas;
    if (!alvo) return;
    let destruida = false;
    let instancia: Cena | null = null;
    carregarCena().then(({ Cena }) => {
      if (destruida) return;
      try {
        instancia = new Cena(alvo, { aoSelecionar: (m) => instancia?.selecionar(m) });   // sem aoMover: arrastar desligado
        cena = instancia;
      } catch {
        erro3d = "Não foi possível mostrar o 3D neste aparelho. Os valores e a lista de módulos continuam abaixo.";
      }
    }, () => { if (!destruida) erro3d = "Não foi possível carregar o 3D agora. Os valores e a lista de módulos continuam abaixo."; });
    return () => { destruida = true; instancia?.destruir(); cena = null; };
  });

  // Só a parte da cena: trocar o status (depois da decisão) mantém a mesma referência e não redesenha.
  const dadosCena = $derived(proposta?.cena ?? null);
  $effect(() => {
    const c = cena, d = dadosCena;
    if (!c || !d) return;
    const projeto = { id: "proposta", name: "", room: d.ambiente, modules: d.modulos, client: {}, settings: {} } as unknown as ProjetoEditor;
    const catalogo: ItemCatalogo[] = Object.entries(d.materiais).map(([ref, m]) => ({ ref, nome: "", fab: "", tipo: "chapa", cor: m.cor, tex: m.tex }));
    try { c.atualizar(projeto, catalogo); }
    catch { erro3d = "Não foi possível desenhar o 3D desta proposta. Os valores e a lista de módulos continuam abaixo."; }
  });

  async function abrir(d: Decisao) {
    pedindo = d;
    erroDecisao = null;
    await tick();
    dialogo?.showModal();
    campoNome?.focus();
  }

  function encerrarDialogo() {
    dialogo?.close();
    pedindo = null;
  }

  function fechar() {
    if (!enviando) encerrarDialogo();
  }

  async function confirmar(e: SubmitEvent) {
    e.preventDefault();
    if (!pedindo || enviando || !proposta) return;
    enviando = true;
    erroDecisao = null;
    try {
      const status = await api.decidir(token, pedindo, { nome, comentario: pedindo === "ajuste" ? comentario : undefined });
      proposta = { ...proposta, status };
      enviando = false;
      encerrarDialogo();
      await tick();
      tituloResultado?.focus();
    } catch (err) {
      enviando = false;
      erroDecisao = err instanceof ErroProposta ? err.message : MENSAGENS.servidor;
      // Já decidida ou indisponível: a página passa a mostrar o estado atual (sem botões).
      if (err instanceof ErroProposta && err.status === 409) {
        encerrarDialogo();
        try { proposta = await api.obter(token); } catch { /* mantém o que já está na tela */ }
      }
    }
  }
</script>

<div class="pp" style:--pp-destaque={destaque}>
  <header class="pp-top">
    {#if empresa}
      <div class="pp-empresa">
        {#if mostraLogo}<img class="pp-logo" src={urlLogoProposta(token)} alt="" onerror={() => (logoFalhou = true)} />{/if}
        <span class="pp-empresa-nome">{empresa.nome}</span>
      </div>
      <span class="pp-sp"></span>
    {/if}
    <span class="pp-marca" aria-hidden="true">
      <svg viewBox="0 0 26 26" width="22" height="22"><path d="M3 3h6v14h14v6H3z" fill="var(--pencil)" stroke="var(--ink)" stroke-width="1.4" /></svg>
      Esquadro 3D
    </span>
  </header>

  <main class="pp-main" aria-busy={carregando}>
    {#if carregando}
      <p class="pp-carregando" role="status">Carregando a proposta…</p>
    {:else if erroCarga || !proposta}
      <section class="pp-vazio" aria-labelledby="pp-erro">
        <h1 id="pp-erro">Proposta indisponível</h1>
        <p role="alert">{erroCarga}</p>
      </section>
    {:else}
      {@const p = proposta}
      <section class="pp-cab" aria-labelledby="pp-titulo">
        <h1 id="pp-titulo">{p.projeto}</h1>
        <p class="pp-versao">Proposta v{p.versao}</p>
        {#if p.cliente}<p class="pp-para">Para {p.cliente}</p>{/if}
        <p class="pp-validade">Válida até {data.format(new Date(p.validoAteMs))}</p>
      </section>

      {#if aviso}
        <section class="pp-aviso {aviso.tom}" role="status" aria-labelledby="pp-resultado">
          <h2 id="pp-resultado" tabindex="-1" bind:this={tituloResultado}>{aviso.titulo}</h2>
          <p>{aviso.texto}</p>
        </section>
      {/if}
      {#if erroDecisao}<p class="pp-erro" role="alert">{erroDecisao}</p>{/if}

      <div class="pp-grade">
        <div class="pp-visual">
          <div class="pp-espacos">
            <button type="button" class="pp-btn pp-espaco" bind:this={botaoEspaco} onclick={() => (verEspaco = true)}
              disabled={!p.cena.modulos.length}>{ROTULO_VER_NO_ESPACO}</button>
            <button type="button" class="pp-btn pp-espaco" bind:this={botaoFoto} onclick={abrirMovelNaFoto}
              disabled={!p.cena.modulos.length}>{ROTULO_MOVEL_NA_FOTO}</button>
          </div>
          {#if falhaFoto}<p class="pp-erro" role="alert">{falhaFoto}</p>{/if}
          <section class="pp-3d" aria-label="Visualização 3D do projeto">
            <canvas bind:this={canvas} aria-label="Visualização 3D dos móveis da proposta. Arraste para girar e use dois dedos ou a roda do mouse para aproximar."></canvas>
            {#if erro3d}<p class="pp-aviso3d" role="status">{erro3d}</p>
            {:else}<p class="pp-dica">Arraste para girar · aproxime com dois dedos</p>{/if}
          </section>
        </div>

        <div class="pp-lado">
          <section class="pp-cartao pp-valores" aria-labelledby="pp-inv">
            <h2 id="pp-inv">Investimento</h2>
            <p class="pp-total" data-testid="total-proposta">{reais(p.total)}</p>
            <p>ou {p.parcelas}× de {reais(p.parcela)}</p>
            <p>à vista {reais(p.vista)} ({n1(p.descontoVista)}% de desconto)</p>
            <dl class="pp-condicoes">
              <div><dt>Prazo de entrega</dt><dd>{p.prazoDias} dias</dd></div>
              <div><dt>Garantia</dt><dd>{p.garantiaMeses} meses</dd></div>
            </dl>
          </section>

          {#if podeDecidir}
            <section class="pp-cartao pp-acoes" aria-labelledby="pp-decidir">
              <h2 id="pp-decidir">Sua resposta</h2>
              <div class="pp-botoes">
                <button type="button" class="pp-btn pri" onclick={() => abrir("aprovar")}>Aprovar proposta</button>
                <button type="button" class="pp-btn" onclick={() => abrir("ajuste")}>Pedir ajuste</button>
              </div>
            </section>
          {/if}

          <section class="pp-cartao" aria-labelledby="pp-mods">
            <h2 id="pp-mods">Módulos</h2>
            <ul class="pp-lista" aria-label="Módulos da proposta">
              {#each p.modulos as m (m.id)}
                <li>
                  <span class="pp-nome">{m.nome}</span>
                  <span class="pp-medidas">{medidas(m.w, m.h, m.d)} mm</span>
                  <span class="pp-valor">{reais(m.valor)}</span>
                </li>
              {/each}
            </ul>
            <p class="pp-nota">Medidas em largura × altura × profundidade.</p>
          </section>
        </div>
      </div>
    {/if}
  </main>

  {#if empresa && (documento || empresa.telefone || empresa.email)}
    <footer class="pp-rodape" aria-label="Contato da empresa">
      <strong>{empresa.nome}</strong>
      <dl class="pp-contato">
        {#if documento}<div><dt>CPF/CNPJ</dt><dd>{documento}</dd></div>{/if}
        {#if empresa.telefone}<div><dt>Telefone</dt><dd>{empresa.telefone}</dd></div>{/if}
        {#if empresa.email}<div><dt>E-mail</dt><dd>{empresa.email}</dd></div>{/if}
      </dl>
    </footer>
  {/if}
</div>

{#if verEspaco && proposta}
  <VerNoEspaco modulos={proposta.cena.modulos} cor={corDosMateriais(proposta.cena.materiais)}
    medidasEstimadas={temMedidasEstimadas(proposta.cena.ambiente)} aoFechar={fecharVerNoEspaco} {carregarVisualizador} />
{/if}

{#if Dialogo && proposta}
  <Dialogo modulos={proposta.cena.modulos} cor={corDosMateriais(proposta.cena.materiais)} nomeMarcenaria={empresa?.nome ?? null}
    medidasEstimadas={temMedidasEstimadas(proposta.cena.ambiente)} aoFechar={fecharMovelNaFoto} />
{/if}

<dialog bind:this={dialogo} class="pp-dialogo" aria-labelledby="pp-dlg-titulo" oncancel={(e) => { if (enviando) e.preventDefault(); }} onclose={() => { pedindo = null; }}>
  {#if pedindo}
    <form onsubmit={confirmar}>
      <h2 id="pp-dlg-titulo">{pedindo === "aprovar" ? "Aprovar esta proposta?" : "Pedir ajuste na proposta"}</h2>
      <p class="pp-dlg-texto">
        {pedindo === "aprovar"
          ? "Ao confirmar, a marcenaria é avisada de que você aprovou esta versão da proposta."
          : "Conte o que você quer mudar. A marcenaria vai revisar e enviar uma nova versão."}
      </p>
      <label class="pp-campo">Seu nome (opcional)
        <input bind:this={campoNome} bind:value={nome} maxlength="80" autocomplete="name" disabled={enviando} />
      </label>
      {#if pedindo === "ajuste"}
        <label class="pp-campo">O que você quer mudar? (opcional)
          <textarea bind:value={comentario} maxlength="1000" rows="4" disabled={enviando}></textarea>
        </label>
      {/if}
      {#if erroDecisao}<p class="pp-erro" role="alert">{erroDecisao}</p>{/if}
      <div class="pp-botoes">
        <button type="submit" class="pp-btn pri" disabled={enviando}>
          {enviando ? "Enviando…" : pedindo === "aprovar" ? "Confirmar aprovação" : "Enviar pedido de ajuste"}
        </button>
        <button type="button" class="pp-btn" onclick={fechar} disabled={enviando}>Cancelar</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  .pp { min-height: 100vh; background: var(--bg); color: var(--ink); }
  .pp-top { display: flex; align-items: center; gap: 12px; padding: 10px 16px; background: var(--surface); border-bottom: 4px solid var(--pp-destaque, var(--line)); }
  .pp-sp { flex: 1; }
  .pp-empresa { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .pp-logo { display: block; max-height: 48px; max-width: min(40vw, 220px); width: auto; height: auto; object-fit: contain; }
  .pp-empresa-nome { font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: 22px; line-height: 1.1; overflow-wrap: anywhere; }
  .pp-empresa ~ .pp-marca { font-size: 16px; color: var(--muted); }
  .pp-marca { display: inline-flex; align-items: center; gap: 8px; font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: 20px; }
  .pp-main { max-width: 1180px; margin: 0 auto; padding: 16px 14px 40px; }
  .pp-carregando { color: var(--muted); text-align: center; padding: 20vh 0; }
  .pp-vazio { text-align: center; padding: 18vh 12px; }
  .pp-vazio h1 { font-size: 28px; margin-bottom: 8px; }
  .pp-cab h1 { font-size: 30px; line-height: 1.1; }
  .pp-cab p { margin: 2px 0 0; }
  .pp-versao { font-weight: 600; }
  .pp-para, .pp-validade { color: var(--muted); }
  .pp-aviso { margin-top: 14px; padding: 12px 14px; border-radius: 6px; border: 1px solid var(--line); border-left: 5px solid var(--ink); background: var(--surface); }
  .pp-aviso.ok { border-left-color: var(--ok); }
  .pp-aviso.alerta { border-left-color: var(--danger); }
  .pp-aviso.info { border-left-color: var(--pencil); }
  .pp-aviso h2 { font-size: 22px; }
  .pp-aviso h2:focus { outline: none; }
  .pp-aviso h2:focus-visible { outline: 2px solid var(--pencil); outline-offset: 2px; }
  .pp-aviso p { margin: 4px 0 0; }
  .pp-erro { color: var(--danger); font-weight: 600; margin: 10px 0 0; }
  .pp-grade { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; margin-top: 14px; }
  .pp-visual { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .pp-espacos { display: flex; gap: 10px; }
  .pp-espaco { flex: 1; }
  .pp-3d { position: relative; height: 52vh; min-height: 280px; background: var(--stage); border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
  .pp-3d canvas { display: block; width: 100%; height: 100%; touch-action: none; }
  .pp-dica, .pp-aviso3d { position: absolute; left: 8px; right: 8px; bottom: 8px; margin: 0; padding: 4px 8px; font-size: 13px; border-radius: 4px; background: var(--surface); color: var(--ink); opacity: .92; text-align: center; }
  .pp-aviso3d { top: 50%; bottom: auto; transform: translateY(-50%); }
  .pp-lado { display: flex; flex-direction: column; gap: 14px; }
  .pp-cartao { background: var(--surface); border: 1px solid var(--line); border-radius: 6px; padding: 14px; }
  .pp-cartao h2 { font-size: 20px; margin-bottom: 6px; }
  .pp-valores p { margin: 2px 0; }
  .pp-total { font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: 38px; line-height: 1.1; color: var(--pp-destaque, inherit); }
  .pp-condicoes { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 12px 0 0; }
  .pp-condicoes div { border-top: 1px solid var(--line); padding-top: 6px; }
  .pp-condicoes dt { font-size: 13px; color: var(--muted); }
  .pp-condicoes dd { margin: 0; font-weight: 600; }
  .pp-botoes { display: flex; flex-direction: column; gap: 10px; }
  .pp-btn { min-height: 48px; padding: 10px 16px; border-radius: 6px; border: 1px solid var(--ink); background: var(--surface); color: var(--ink); font-weight: 600; font-size: 16px; cursor: pointer; }
  .pp-btn.pri { background: var(--pp-destaque, var(--ok)); border-color: var(--pp-destaque, var(--ok)); color: #fff; }
  .pp-btn:hover:not([disabled]) { filter: brightness(1.06); }
  .pp-btn[disabled] { opacity: .6; cursor: not-allowed; }
  .pp-lista { list-style: none; margin: 0; padding: 0; }
  .pp-lista li { display: grid; grid-template-columns: 1fr auto; gap: 0 10px; padding: 8px 0; border-top: 1px solid var(--line); }
  .pp-lista li:first-child { border-top: 0; }
  .pp-nome { font-weight: 600; }
  .pp-medidas { grid-column: 1; font-size: 13px; color: var(--muted); }
  .pp-valor { grid-column: 2; grid-row: 1 / span 2; align-self: center; font-weight: 600; white-space: nowrap; }
  .pp-nota { font-size: 13px; color: var(--muted); margin: 8px 0 0; }
  .pp-rodape { max-width: 1180px; margin: 0 auto; padding: 14px 14px 32px; border-top: 1px solid var(--line); color: var(--muted); font-size: 14px; }
  .pp-rodape strong { color: var(--ink); }
  .pp-contato { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 4px 0 0; }
  .pp-contato div { display: flex; gap: 6px; }
  .pp-contato dt { font-weight: 600; }
  .pp-contato dd { margin: 0; overflow-wrap: anywhere; }
  .pp-dialogo { width: min(520px, calc(100vw - 24px)); border: 1px solid var(--line); border-radius: 8px; padding: 18px; background: var(--surface); color: var(--ink); }
  .pp-dialogo::backdrop { background: rgba(28, 38, 40, .55); }
  .pp-dialogo h2 { font-size: 22px; }
  .pp-dlg-texto { color: var(--muted); margin: 6px 0 12px; }
  .pp-campo { display: flex; flex-direction: column; gap: 4px; font-weight: 500; margin-bottom: 12px; }
  .pp-campo input, .pp-campo textarea { width: 100%; padding: 10px; border: 1px solid var(--muted); border-radius: 6px; background: var(--surface); font-size: 16px; }
  .pp-campo textarea { resize: vertical; }

  @media (min-width: 900px) {
    .pp-main { padding: 24px 24px 48px; }
    .pp-grade { grid-template-columns: minmax(0, 1.5fr) minmax(320px, 1fr); align-items: start; }
    .pp-visual { position: sticky; top: 16px; }
    .pp-3d { height: min(70vh, 640px); }
    .pp-botoes { flex-direction: row; }
    .pp-botoes .pp-btn { flex: 1; }
  }
</style>
