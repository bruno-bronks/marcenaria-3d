<script lang="ts">
  import { TIPOS_ITEM, precoChapa, type ItemCatalogo } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import type { Conta } from "../lib/conta.svelte";
  import { MENSAGEM_ERRO, type CatalogoNuvem, type Previa } from "../lib/catalogo-nuvem";
  import { brl } from "../lib/formato";

  let { editor, conta, nuvem, avisar = () => {} }: { editor: Editor; conta?: Conta; nuvem?: CatalogoNuvem; avisar?: (m: string) => void } = $props();

  let busca = $state("");
  let tipo = $state<string>("todos");
  let dlg: HTMLDialogElement | undefined = $state();
  let previa = $state<Previa | null>(null);
  let conteudo = $state("");
  let origemImportacao = $state<"planilha" | "navegador">("planilha");
  let ocupado = $state(false);
  let erro = $state<string | null>(null);

  const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const refsEmpresa = $derived(new Set(editor.catalogoEmpresa.map((i) => i.ref)));
  const refsLocais = $derived(new Set(editor.catalogoProprio.map((i) => i.ref)));
  const origem = (i: ItemCatalogo) => (refsEmpresa.has(i.ref) ? "empresa" : refsLocais.has(i.ref) ? "navegador" : "referencia");
  const ROTULO = { empresa: "da empresa", navegador: "deste navegador", referencia: "referência" } as const;
  const itens = $derived(editor.catalogo.filter((i) =>
    (tipo === "todos" || i.tipo === tipo) && (!busca || semAcento(`${i.ref} ${i.nome} ${i.fab}`).includes(semAcento(busca)))));
  const filtros: [string, string][] = [["todos", "Todos"], ...Object.entries(TIPOS_ITEM)];
  const preco = (i: ItemCatalogo) => (i.precos ? `${brl(precoChapa(i, 18) || precoChapa(i, 6))} / chapa` : `${brl(i.preco ?? 0)} / un.`);

  const papeis = $derived(conta?.estado && conta.estado !== "carregando" && conta.estado.autenticado ? conta.estado.papeis ?? [] : []);
  const podeEditar = $derived(!!nuvem && papeis.some((p) => p === "dono" || p === "projetista"));
  const locaisPendentes = $derived(editor.catalogoProprio.filter((i) => !refsEmpresa.has(i.ref)));

  async function recarregar() {
    const org = conta?.estado && conta.estado !== "carregando" ? conta.estado.organizacao : null;
    if (!nuvem || !org) return;
    const r = await nuvem.carregar(org);
    if (Array.isArray(r)) editor.definirCatalogoEmpresa(r);
  }

  async function prever(texto: string, de: "planilha" | "navegador") {
    erro = null; previa = null; conteudo = texto; origemImportacao = de; ocupado = true;
    try {
      const r = await nuvem!.previa(texto);
      if ("erro" in r) { erro = r.erro === "invalido" && r.detalhe ? `${MENSAGEM_ERRO.invalido} ${r.detalhe}.` : MENSAGEM_ERRO[r.erro]; return; }
      previa = r;
      dlg?.showModal();
    } finally { ocupado = false; }
  }

  async function arquivoEscolhido(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const arq = el.files?.[0]; el.value = "";
    if (!arq) return;
    if (arq.size > 2 * 1024 * 1024) { erro = "Arquivo maior que 2 MB."; return; }
    await prever(await arq.text(), "planilha");
  }

  async function confirmar() {
    ocupado = true;
    try {
      const r = await nuvem!.aplicar(conteudo);
      if ("erro" in r) { erro = MENSAGEM_ERRO[r.erro]; dlg?.close(); return; }
      if (origemImportacao === "navegador") await editor.limparCatalogoProprio();
      await recarregar();
      dlg?.close();
      avisar(`Catálogo atualizado: ${r.novos.length} novo(s), ${r.atualizados.length} atualizado(s).`);
    } finally { ocupado = false; previa = null; }
  }

  async function remover(i: ItemCatalogo) {
    const doBase = !refsLocais.has(i.ref) && editor.catalogo.some((x) => x.ref === i.ref);
    if (!confirm(`Remover "${i.nome}" do catálogo da empresa?${doBase ? " O item volta ao preço de referência." : ""}`)) return;
    const r = await nuvem!.remover(i.ref);
    if (r !== true) { erro = MENSAGEM_ERRO[r.erro]; return; }
    await recarregar();
    avisar("Item removido do catálogo da empresa.");
  }
</script>

<div class="sec">
  <h3>Buscar por referência</h3>
  <div class="search">
    <label class="sr" for="buscaCat">Referência, nome ou fabricante</label>
    <input id="buscaCat" class="inp" type="search" placeholder="Ex.: DTX-HAN, Freijó, Blum" bind:value={busca} />
  </div>
  <div class="chips" role="group" aria-label="Filtrar por tipo">
    {#each filtros as [k, rotulo] (k)}
      <button type="button" class="chip" aria-pressed={tipo === k} onclick={() => (tipo = k)}>{rotulo}</button>
    {/each}
  </div>
  <ul class="cat-list" aria-label="Itens do catálogo">
    {#each itens as i (i.ref)}
      {@const o = origem(i)}
      <li class="cat-item">
        <span class="sw" style:background={i.cor}></span>
        <div><b>{i.nome}</b><small>{i.fab} · {i.ref} · <span class="origem {o}">{ROTULO[o]}</span></small></div>
        <span class="preco">{preco(i)}</span>
        {#if o === "empresa" && podeEditar}
          <button class="btn ghost sm" type="button" aria-label={`Remover ${i.nome} do catálogo da empresa`} onclick={() => remover(i)}>✕</button>
        {/if}
      </li>
    {:else}
      <li class="hint">Nada encontrado.</li>
    {/each}
  </ul>
  <p class="hint">Itens "referência" vêm do catálogo de exemplo: preços ilustrativos. Importe a tabela da sua empresa para usar os seus preços.</p>
</div>

<div class="sec">
  <h3>Catálogo da empresa</h3>
  {#if podeEditar}
    <p class="hint">Planilha CSV (Excel → Salvar como CSV) ou JSON, com colunas de referência ou nome e de preço; opcionais: marca, tipo, espessura, cor, fita. Você confere tudo antes de gravar.</p>
    <label class="btn" class:disabled={ocupado} for="arqCatalogo">{ocupado ? "Lendo…" : "Importar planilha de preços"}
      <input id="arqCatalogo" class="sr" type="file" accept=".csv,.txt,.json,text/csv,application/json" disabled={ocupado} onchange={arquivoEscolhido} /></label>
    {#if locaisPendentes.length}
      <div class="local">
        <p>{locaisPendentes.length} item(ns) próprio(s) estão só neste navegador.</p>
        <button class="btn sm" type="button" disabled={ocupado} onclick={() => prever(nuvem!.conteudoDosItensLocais(locaisPendentes), "navegador")}>Enviar para o catálogo da empresa</button>
      </div>
    {/if}
  {:else if conta?.autenticado}
    <p class="hint">Seu papel pode consultar o catálogo da empresa. Dono e projetistas atualizam os preços.</p>
  {:else}
    <p class="hint">Entre na sua conta para importar a tabela de preços da sua empresa. Ela vale para todos os projetos e arquivos de produção.</p>
  {/if}
  {#if erro}<p class="erro" role="alert">{erro}</p>{/if}
</div>

<dialog bind:this={dlg} aria-labelledby="tituloPrevia" onclose={() => (previa = null)}>
  <div class="dh"><h2 id="tituloPrevia">Conferir importação</h2><button class="btn ghost" type="button" aria-label="Fechar" onclick={() => dlg?.close()}>✕</button></div>
  {#if previa}
    <div class="db stack">
      <p><b>{previa.novos.length}</b> novo(s) · <b>{previa.atualizados.length}</b> atualizado(s) · <b>{previa.rejeitadas.length}</b> linha(s) recusada(s)</p>
      {#if previa.rejeitadas.length}
        <details open={previa.rejeitadas.length <= 10}>
          <summary>Linhas recusadas (não serão importadas)</summary>
          <ul class="rej">{#each previa.rejeitadas.slice(0, 50) as r (r.linha)}<li>Linha {r.linha}: {r.motivo}</li>{/each}</ul>
          {#if previa.rejeitadas.length > 50}<p class="hint">… e mais {previa.rejeitadas.length - 50}.</p>{/if}
        </details>
      {/if}
      <ul class="cat-list curta" aria-label="Itens que serão gravados">
        {#each previa.itens.slice(0, 30) as i (i.ref)}
          <li class="cat-item"><span class="sw" style:background={i.cor}></span>
            <div><b>{i.nome}</b><small>{i.fab} · {i.ref} · {previa.novos.includes(i.ref) ? "novo" : "atualizado"}</small></div><span class="preco">{preco(i)}</span></li>
        {/each}
      </ul>
      {#if previa.itens.length > 30}<p class="hint">… e mais {previa.itens.length - 30} item(ns).</p>{/if}
    </div>
    <div class="df">
      <button class="btn" type="button" onclick={() => dlg?.close()}>Cancelar</button>
      <button class="btn pri" type="button" disabled={ocupado || !previa.itens.length} onclick={confirmar}>{ocupado ? "Gravando…" : `Importar ${previa.itens.length} item(ns)`}</button>
    </div>
  {/if}
</dialog>

<style>
  .cat-list { list-style: none; margin: 8px 0 0; padding: 0; max-height: 52vh; overflow: auto; }
  .cat-list.curta { max-height: 40vh; }
  .cat-item { display: grid; grid-template-columns: 18px 1fr auto auto; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .cat-item small { display: block; color: var(--muted); font-size: 12px; }
  .preco { font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .chip[aria-pressed="true"] { border-color: var(--pencil); background: var(--surface2); }
  .origem.empresa { color: var(--ok); font-weight: 600; }
  .origem.navegador { color: var(--ink); }
  .local { margin-top: 10px; padding: 8px 10px; border: 1px dashed var(--line); border-radius: 6px; display: grid; gap: 6px; }
  .local p { margin: 0; font-size: 14px; }
  .erro { color: var(--danger); margin: 8px 0 0; }
  .rej { margin: 6px 0; padding-left: 18px; font-size: 13px; }
  .disabled { opacity: 0.6; pointer-events: none; }
</style>
