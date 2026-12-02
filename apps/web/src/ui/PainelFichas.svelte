<script lang="ts">
  // "Fichas técnicas da empresa" (F5.3, SPEC-006 R7 e R21): PDFs que o assistente usa como fonte. O texto é extraído AQUI, no
  // navegador; o servidor só recebe o texto de cada página. Depende só do projeto-svc: continua funcionando com a IA fora do ar (R12).
  import { onDestroy, tick, untrack } from "svelte";
  import type { Conta } from "../lib/conta.svelte";
  import { papeisDaConta, podeGerirFichas } from "../lib/ia";
  import { LIMITE_DOCUMENTOS, enviarDocumento, listarDocumentos, removerDocumento, type DocumentoConhecimento } from "../lib/conhecimento";
  import { MAX_CARACTERES_PDF, MAX_PAGINAS_PDF, MAX_TITULO, extrairFicha, type FichaExtraida } from "../lib/ficha-pdf";
  import { carregarLeitorPdfjs } from "../lib/pdfjs";

  let { conta, f, aoMudar }: {
    conta?: Conta;
    f?: typeof fetch;
    /** Chamado depois de guardar ou apagar uma ficha (ex.: para os testes e para o assistente saber que a base mudou). */
    aoMudar?: () => void;
  } = $props();

  const fmtData = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" });
  const data = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : fmtData.format(d); };
  const inteiro = (v: number) => new Intl.NumberFormat("pt-BR").format(v);

  let lista = $state<DocumentoConhecimento[] | null>(null);
  let limite = $state(LIMITE_DOCUMENTOS);
  let carregando = $state(false);
  let erroLista = $state<string | null>(null);
  let erro = $state<string | null>(null);
  let info = $state<string | null>(null);
  // Envio: lendo o PDF → conferindo o título → enviando.
  let lendo = $state<{ nome: string; pagina: number; total: number } | null>(null);
  let rascunho = $state<{ ficha: FichaExtraida; caracteres: number } | null>(null);
  let titulo = $state("");
  let enviando = $state(false);
  let confirmando = $state<string | null>(null);
  let removendo = $state<string | null>(null);
  let controle: AbortController | undefined;
  let entrada = $state<HTMLInputElement>();
  let botaoEnviar = $state<HTMLButtonElement>();
  let campoTitulo = $state<HTMLInputElement>();

  const autenticado = $derived(!!conta && conta.autenticado);
  const gestor = $derived(podeGerirFichas(papeisDaConta(conta?.estado ?? null)));
  const total = $derived(lista?.length ?? 0);
  const cheio = $derived(total >= limite);
  const ocupado = $derived(!!lendo || enviando || !!removendo);
  const tituloAjustado = $derived(titulo.replace(/\s+/g, " ").trim());

  async function carregar() {
    carregando = true; erroLista = null;
    const r = await listarDocumentos(f);
    carregando = false;
    if (r.ok) { lista = r.documentos; limite = r.limite; } else erroLista = r.mensagem;
  }
  // Carrega quando a conta passa a estar autenticada (a sessão pode chegar depois da montagem).
  $effect(() => { if (autenticado) untrack(() => void carregar()); });
  onDestroy(() => controle?.abort());

  function escolher() { entrada?.click(); }

  async function aoEscolher(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const arquivo = el.files?.[0];
    el.value = "";   // permite escolher o mesmo arquivo de novo
    if (!arquivo || ocupado) return;
    erro = null; info = null; rascunho = null;
    controle = new AbortController();
    lendo = { nome: arquivo.name, pagina: 0, total: 0 };
    // O pdf.js só é baixado aqui, depois que o arquivo passou nas checagens de tipo e tamanho.
    const r = await extrairFicha(arquivo, carregarLeitorPdfjs, {
      sinal: controle.signal,
      aoProgresso: (pagina, total) => { if (lendo) lendo = { nome: arquivo.name, pagina, total }; },
    });
    controle = undefined;
    lendo = null;
    if (r.ok) {
      rascunho = { ficha: r.ficha, caracteres: r.caracteres };
      titulo = r.ficha.titulo;
      await tick(); campoTitulo?.focus(); campoTitulo?.select();
    } else {
      if (r.cancelado) info = r.mensagem; else erro = r.mensagem;
      await tick(); botaoEnviar?.focus();
    }
  }

  function cancelarLeitura() { controle?.abort(); }

  async function descartarRascunho() {
    rascunho = null; info = "Envio cancelado. Nada foi guardado.";
    await tick(); botaoEnviar?.focus();
  }

  async function guardar() {
    if (!rascunho || enviando || !tituloAjustado) return;
    erro = null; info = null;
    enviando = true;
    const ficha: FichaExtraida = { ...rascunho.ficha, titulo: tituloAjustado.slice(0, MAX_TITULO) };
    const r = await enviarDocumento(ficha, f);
    enviando = false;
    if (r.ok) {
      lista = [r.documento, ...(lista ?? []).filter((d) => d.id !== r.documento.id)];
      rascunho = null;
      info = `Ficha "${r.documento.titulo}" guardada: ${inteiro(r.documento.paginas)} ${r.documento.paginas === 1 ? "página" : "páginas"} em ${inteiro(r.documento.trechos)} ${r.documento.trechos === 1 ? "trecho" : "trechos"}. O assistente já pode usá-la.`;
      aoMudar?.();
      await tick(); botaoEnviar?.focus();
    } else {
      erro = r.mensagem;
      if (r.status === 409) void carregar();   // a lista está desatualizada (outra pessoa enviou antes)
    }
  }

  async function apagar(d: DocumentoConhecimento) {
    removendo = d.id; erro = null; info = null;
    const r = await removerDocumento(d.id, f);
    removendo = null; confirmando = null;
    if (r.ok || r.status === 404) {
      lista = (lista ?? []).filter((x) => x.id !== d.id);
      if (r.ok) { info = `Ficha "${d.titulo}" apagada. Os trechos saíram da base.`; aoMudar?.(); } else erro = r.mensagem;
    } else {
      erro = r.mensagem;
    }
    await tick(); botaoEnviar?.focus();
  }
</script>

<section class="fichas" aria-labelledby="fichas-titulo" data-testid="fichas">
  <h3 id="fichas-titulo">Fichas técnicas da empresa</h3>

  {#if !conta || !autenticado}
    <p class="hint" data-testid="fichas-dica">Entre na sua conta para guardar e consultar as fichas técnicas da empresa. Elas só ficam disponíveis para o assistente com a conta.</p>
  {:else}
    <p class="hint">
      Envie o PDF de uma ficha técnica (dobradiça, corrediça, chapa…) para o assistente poder citá-la. O texto é lido <b>aqui no seu navegador</b>:
      o PDF não é enviado, só o texto de cada página. Limites: até {MAX_PAGINAS_PDF} páginas e {inteiro(MAX_CARACTERES_PDF)} caracteres por ficha, e {limite} fichas por empresa.
    </p>

    {#if lista}
      <p class="contador" data-testid="fichas-contador" aria-live="polite">{total} de {limite} fichas</p>
    {/if}

    {#if gestor}
      <div class="acoes">
        {#if lendo}
          <button class="btn" type="button" onclick={cancelarLeitura}>Cancelar leitura</button>
        {:else}
          <button class="btn pri" type="button" bind:this={botaoEnviar} disabled={ocupado || !!rascunho || cheio || !lista} onclick={escolher}>Enviar PDF</button>
        {/if}
        <input bind:this={entrada} type="file" accept="application/pdf,.pdf" hidden data-testid="fichas-arquivo" aria-label="Arquivo PDF da ficha técnica" onchange={aoEscolher} />
      </div>
      {#if cheio}<p class="hint" data-testid="fichas-cheio">A empresa chegou ao limite de {limite} fichas. Apague alguma para enviar outra.</p>{/if}
    {:else if lista}
      <p class="hint" data-testid="fichas-so-leitura">Só o dono e os projetistas enviam e apagam fichas técnicas. Você pode consultar a lista.</p>
    {/if}

    <p class="progresso" role="status" aria-live="polite" data-testid="fichas-progresso">
      {#if lendo}{lendo.total ? `Lendo "${lendo.nome}": página ${lendo.pagina} de ${lendo.total}…` : `Abrindo "${lendo.nome}"…`}{:else if enviando}Guardando a ficha…{/if}
    </p>

    {#if rascunho}
      {@const ficha = rascunho.ficha}
      <form class="novo" onsubmit={(e) => { e.preventDefault(); void guardar(); }} aria-label="Nova ficha técnica" data-testid="fichas-novo">
        <label class="lab" for="fichas-titulo-campo">Título da ficha</label>
        <input id="fichas-titulo-campo" class="inp" type="text" maxlength={MAX_TITULO} bind:this={campoTitulo} bind:value={titulo} disabled={enviando} autocomplete="off" />
        <p class="hint" data-testid="fichas-resumo-leitura">
          {ficha.nomeArquivo}: {ficha.paginas.length} {ficha.paginas.length === 1 ? "página com texto" : "páginas com texto"}, {inteiro(rascunho.caracteres)} caracteres.
          O título aparece nas citações do assistente.
        </p>
        <div class="acoes">
          <button class="btn pri" type="submit" disabled={enviando || !tituloAjustado}>Guardar na base</button>
          <button class="btn" type="button" disabled={enviando} onclick={descartarRascunho}>Cancelar</button>
        </div>
      </form>
    {/if}

    {#if carregando && !lista}
      <p class="hint">Carregando as fichas…</p>
    {:else if erroLista}
      <p class="msg erro" role="alert" data-testid="fichas-erro-lista">{erroLista}</p>
      <div class="acoes"><button class="btn" type="button" onclick={() => carregar()}>Tentar de novo</button></div>
    {:else if lista && lista.length === 0}
      <p class="hint" data-testid="fichas-vazio">Nenhuma ficha técnica ainda.{#if gestor} Envie o primeiro PDF para começar.{/if}</p>
    {:else if lista}
      <ul class="lista" aria-label="Fichas técnicas da empresa" data-testid="fichas-lista">
        {#each lista as d (d.id)}
          <li data-testid="ficha" class:apagando={removendo === d.id}>
            <div class="linha">
              <div class="dados">
                <b class="tit" data-testid="ficha-titulo">{d.titulo}</b>
                <span class="meta">{d.nomeArquivo} · {inteiro(d.paginas)} {d.paginas === 1 ? "página" : "páginas"} · {data(d.criadoEm)}</span>
              </div>
              {#if gestor && confirmando !== d.id}
                <button class="btn" type="button" disabled={ocupado} aria-label="Remover a ficha {d.titulo}" onclick={() => (confirmando = d.id)}>Remover</button>
              {/if}
            </div>
            {#if confirmando === d.id}
              <div class="confirma" role="group" aria-label="Confirmar a remoção de {d.titulo}" data-testid="ficha-confirma">
                <p>Apagar de vez? Os trechos saem da base e não há lixeira.</p>
                <div class="acoes">
                  <button class="btn perigo" type="button" disabled={removendo === d.id} onclick={() => apagar(d)}>Sim, apagar</button>
                  <button class="btn" type="button" disabled={removendo === d.id} onclick={() => (confirmando = null)}>Cancelar</button>
                </div>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  {#if erro}<p class="msg erro" role="alert" data-testid="fichas-erro">{erro}</p>{/if}
  {#if info}<p class="msg" role="status" data-testid="fichas-info">{info}</p>{/if}
</section>

<style>
  .fichas { display: grid; gap: 10px; max-width: 960px; padding-top: 14px; border-top: 1px solid var(--line); }
  h3 { font-size: 15px; margin: 0; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .contador { margin: 0; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .progresso { margin: 0; min-height: 1.4em; font-size: 14px; }
  .novo { display: grid; gap: 6px; padding: 14px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
  .novo .hint { margin: 0; }
  .lista { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .lista li { border: 1px solid var(--line); border-radius: 8px; background: var(--surface); padding: 8px 12px; display: grid; gap: 8px; }
  .lista li.apagando { opacity: 0.6; }
  .linha { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .dados { display: grid; gap: 2px; min-width: 0; }
  .tit { overflow-wrap: anywhere; }
  .meta { font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }
  .confirma { display: grid; gap: 6px; padding: 8px 10px; border: 1px solid var(--danger); border-radius: 6px; }
  .confirma p { margin: 0; }
  .perigo { border-color: var(--danger); color: var(--danger); }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 0; }
  .erro { border-color: var(--danger); color: var(--danger); }
  @media (max-width: 640px) { .acoes .btn { flex: 1 1 100%; justify-content: center; } }
</style>
