<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { TIPOS_ITEM, precoChapa, type ItemCatalogo, type TipoItem } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import type { Conta } from "../lib/conta.svelte";
  import { MENSAGEM_ERRO, mensagemErroItem, type CatalogoNuvem, type Previa } from "../lib/catalogo-nuvem";
  import { brl } from "../lib/formato";
  import { consultas, dataRenovacao, dicaIndisponivel, estadoIa, papeisDaConta, podeGerirFichas, type EstadoIa } from "../lib/ia";
  import { ROTULO_TIPO_FONTE, fontesOrdenadas, localDaFonte, type FonteCitada } from "../lib/perguntar";
  import {
    CUSTO_SUGESTAO, DESCRICAO_ITEM_MAX, ROTULO_CONFIANCA, ROTULO_ETAPA_SUGESTAO, campoDaIa, espessuraDaIa, formularioDaSugestao, formularioVazio,
    normalizarRef, precoDaIa, refValida, sugerirItem, usaEspessuras, validarFormulario,
    type ErrosFormulario, type FormularioItem, type PrecoForm, type ProgressoSugestao, type SugestaoItem,
  } from "../lib/sugerir-item";
  import type { CompatibilidadeApi } from "../lib/compatibilidade";
  import CompatibilidadeItem from "./CompatibilidadeItem.svelte";

  let { editor, conta, nuvem, compatibilidade, avisar = () => {}, f }: {
    editor: Editor; conta?: Conta; nuvem?: CatalogoNuvem; avisar?: (m: string) => void;
    /** Cliente do mapa de compatibilidade (F5.4); sem ele (sem login) o painel só mostra o que é derivado do catálogo. */
    compatibilidade?: CompatibilidadeApi;
    /** fetch das chamadas de IA (estado e sugestão; F5.6). */
    f?: typeof fetch;
  } = $props();

  let busca = $state("");
  let tipo = $state<string>("todos");
  let dlg: HTMLDialogElement | undefined = $state();
  let previa = $state<Previa | null>(null);
  let conteudo = $state("");
  let origemImportacao = $state<"planilha" | "navegador">("planilha");
  let ocupado = $state(false);
  let erro = $state<string | null>(null);
  let compatAberta = $state<string | null>(null);   // referência do item com a seção Compatibilidade aberta (uma por vez)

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
  const gestorCompat = $derived(!!compatibilidade && podeGerirFichas(papeisDaConta(conta?.estado ?? null)));
  const regrasPorItem = $derived.by(() => {
    const n = new Map<string, number>();
    for (const a of editor.compatibilidade) for (const r of new Set([a.de, a.para])) if (r) n.set(r, (n.get(r) ?? 0) + 1);
    return n;
  });
  const temOrfas = $derived(editor.compatibilidade.some((a) => !editor.catalogo.some((i) => i.ref === a.de) && !(a.para && editor.catalogo.some((i) => i.ref === a.para))));
  const locaisPendentes = $derived(editor.catalogoProprio.filter((i) => !refsEmpresa.has(i.ref)));

  async function recarregar(): Promise<boolean> {
    const org = conta?.estado && conta.estado !== "carregando" ? conta.estado.organizacao : null;
    if (!nuvem || !org) return false;
    const r = await nuvem.carregar(org);
    if (Array.isArray(r)) editor.definirCatalogoEmpresa(r);
    return Array.isArray(r);
  }

  // ---------- F5.6 (SPEC-006 R26; ADR-0027): sugerir item pela IA quando a busca não acha a referência ----------
  const SELO_IA = "Conferido por você, mas sugerido pela IA. Importe a tabela do fornecedor para confirmar o preço.";
  let estadoIaCat = $state<EstadoIa | null | "carregando" | undefined>(undefined);   // undefined = ainda não lido
  let descricaoItem = $state("");
  let sugerindo = $state(false);
  let progressoSug = $state<ProgressoSugestao | null>(null);
  let erroSug = $state<string | null>(null);
  let infoSug = $state<string | null>(null);
  let sugestao = $state.raw<SugestaoItem | null>(null);
  let form = $state<FormularioItem | null>(null);
  let refDlg = $state("");   // referência do diálogo de conferência (também quando a IA não reconheceu e ainda não há formulário)
  let errosForm = $state<ErrosFormulario>({});
  let erroGravar = $state<string | null>(null);
  let gravando = $state(false);
  let dlgItem: HTMLDialogElement | undefined = $state();
  let tituloItem = $state<HTMLElement>();
  let controleSug: AbortController | undefined;
  onDestroy(() => controleSug?.abort());

  const refBusca = $derived(normalizarRef(busca));
  const refNoCatalogo = $derived(editor.catalogo.some((i) => i.ref === refBusca));
  // Só dono e projetista (podeEditar), e só quando a busca não acha nada e a referência exata não existe (senão seria 409).
  const mostrarSugerir = $derived(podeEditar && itens.length === 0 && busca.trim().length >= 2 && !refNoCatalogo);
  const refOk = $derived(refValida(busca));
  const iaPronta = $derived(estadoIaCat !== undefined && estadoIaCat !== "carregando");
  const iaDisponivel = $derived(iaPronta && !!estadoIaCat && (estadoIaCat as EstadoIa).disponivel);
  const creditosIa = $derived(iaPronta && estadoIaCat ? (estadoIaCat as EstadoIa).creditos : null);
  const semCreditosIa = $derived(!!creditosIa && creditosIa.restantes + 1e-9 < CUSTO_SUGESTAO);
  const podeSugerir = $derived(mostrarSugerir && refOk && iaDisponivel && !semCreditosIa && !sugerindo && descricaoItem.length <= DESCRICAO_ITEM_MAX);
  const formDaBusca = $derived(!!form && refDlg === refBusca);
  const num = (v: number) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(v);

  async function lerEstadoIa() { estadoIaCat = await estadoIa(f); }
  $effect(() => { if (mostrarSugerir && untrack(() => estadoIaCat === undefined)) untrack(() => { estadoIaCat = "carregando"; void lerEstadoIa(); }); });

  async function abrirFormulario(novo: FormularioItem | null, s: SugestaoItem | null, ref: string) {
    sugestao = s; form = novo; refDlg = ref; errosForm = {}; erroGravar = null;
    if (!dlgItem?.open) dlgItem?.showModal();
    await tick(); tituloItem?.focus();
  }

  async function sugerir() {
    if (!podeSugerir) return;
    const ref = refBusca;
    erroSug = null; infoSug = null; progressoSug = null;
    controleSug = new AbortController();
    sugerindo = true;
    const r = await sugerirItem(ref, descricaoItem, { signal: controleSug.signal, renovaEm: creditosIa?.renovaEm, f, onProgresso: (p) => (progressoSug = p) });
    controleSug = undefined;
    sugerindo = false;
    void lerEstadoIa();   // o saldo mudou (débito ou estorno) e a disponibilidade pode ter mudado
    if (!r.ok) { if (r.cancelado) infoSug = r.mensagem; else erroSug = r.mensagem; return; }
    // Não reconhecida: o diálogo mostra o aviso e oferece o cadastro manual (o formulário só nasce nesse clique).
    await abrirFormulario(r.sugestao.identificado ? formularioDaSugestao(r.sugestao, ref) : null, r.sugestao, ref);
  }

  const cadastrarManual = () => {
    const ref = dlgItem?.open ? refDlg : refBusca;
    return abrirFormulario(formularioVazio(ref), null, ref);
  };

  const fonteDe = (p: PrecoForm): FonteCitada | undefined =>
    precoDaIa(p) && p.fonte ? sugestao?.citacoes.find((c) => c.n === p.fonte) : undefined;
  const fontesSug = $derived(sugestao ? fontesOrdenadas(sugestao.citacoes) : []);
  const tipos = Object.entries(TIPOS_ITEM) as [TipoItem, string][];

  function adicionarEspessura() { form?.linhas.push({ esp: "", preco: { valor: "" } }); }
  function removerEspessura(k: number) { form?.linhas.splice(k, 1); }

  async function gravarItemForm() {
    if (!form || !nuvem || gravando) return;
    const v = validarFormulario(form);
    erroGravar = null;
    if (!v.ok) {
      errosForm = v.erros;
      erroGravar = "Corrija os campos marcados antes de gravar.";
      await tick();
      dlgItem?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
      return;
    }
    errosForm = {};
    gravando = true;
    try {
      const r = await nuvem.gravarItem(v.item);
      if ("erro" in r) { erroGravar = mensagemErroItem(r); return; }
      // Sem conseguir reler (rede caiu logo depois), mostra o item gravado mesmo assim.
      if (!(await recarregar())) editor.definirCatalogoEmpresa([...editor.catalogoEmpresa.filter((i) => i.ref !== r.item.ref), r.item]);
      const ia = v.item.source === "ia-nao-verificado";
      form = null; sugestao = null; descricaoItem = "";
      dlgItem?.close();
      avisar(`Item ${v.item.ref} ${r.criado ? "gravado" : "atualizado"} no catálogo da empresa${ia ? ", com o selo “sugerido pela IA”" : ""}.`);
    } finally { gravando = false; }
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
      // Só tira os itens deste navegador depois que o catálogo da nuvem chegou: sem rede, o orçamento não perde os preços.
      if (await recarregar() && origemImportacao === "navegador") await editor.limparCatalogoProprio();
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
        <div><b>{i.nome}</b><small>{i.fab} · {i.ref} · <span class="origem {o}">{ROTULO[o]}</span>{#if i.source === "ia-nao-verificado"}{" "}· <span class="selo-ia" title={SELO_IA} data-testid="selo-ia">sugerido pela IA<span class="sr">. {SELO_IA}</span></span>{/if}</small>
          <button type="button" class="link" aria-expanded={compatAberta === i.ref} aria-label="Compatibilidade de {i.nome}" data-testid="compat-abrir" onclick={() => (compatAberta = compatAberta === i.ref ? null : i.ref)}>Compatibilidade{regrasPorItem.get(i.ref) ? ` (${regrasPorItem.get(i.ref)})` : ""}</button></div>
        <span class="preco">{preco(i)}</span>
        {#if o === "empresa" && podeEditar}
          <button class="btn ghost sm" type="button" aria-label={`Remover ${i.nome} do catálogo da empresa`} onclick={() => remover(i)}>✕</button>
        {/if}
        {#if compatAberta === i.ref}
          <div class="compat-linha"><CompatibilidadeItem {editor} item={i} api={compatibilidade} gestor={gestorCompat} {avisar} /></div>
        {/if}
      </li>
    {:else}
      <li class="hint"><span>Nada encontrado.</span> Confira a referência ou escolha “Todos” no filtro.</li>
    {/each}
  </ul>
  {#if mostrarSugerir}
    <div class="sugerir" data-testid="sugerir" aria-busy={sugerindo}>
      {#if !refOk}
        <p class="hint" data-testid="sugerir-dica">Para sugerir ou cadastrar um item, busque pela referência exata: de 2 a 40 letras sem acento, números, ponto, hífen ou sublinhado.</p>
      {:else}
        <p class="sug-tit">A referência <b>{refBusca}</b> não está no catálogo.</p>
        {#if formDaBusca && !sugerindo}
          <button class="btn sm" type="button" onclick={() => { dlgItem?.showModal(); void tick().then(() => tituloItem?.focus()); }}>Rever o item em conferência</button>
        {/if}
        <label class="lab" for="sugDescricao">O que você sabe do item (opcional)</label>
        <textarea id="sugDescricao" class="inp" rows="2" maxlength={DESCRICAO_ITEM_MAX} bind:value={descricaoItem} disabled={sugerindo}
          aria-describedby="sugContador" placeholder="Ex.: corrediça telescópica 450 da FGV"></textarea>
        <p class="hint contador" id="sugContador">{descricaoItem.length} / {DESCRICAO_ITEM_MAX}</p>
        <div class="acoes">
          {#if sugerindo}
            <button class="btn" type="button" onclick={() => controleSug?.abort()}>Cancelar sugestão</button>
          {:else}
            <button class="btn pri" type="button" disabled={!podeSugerir} aria-describedby="sugDica" onclick={sugerir}>Sugerir com IA ({consultas(CUSTO_SUGESTAO)})</button>
          {/if}
          <button class="btn" type="button" disabled={sugerindo} onclick={cadastrarManual}>Cadastrar à mão</button>
        </div>
        <p class="hint" id="sugDica" data-testid="sugerir-dica">
          {#if !iaPronta}Verificando o assistente de IA…
          {:else if !iaDisponivel}{estadoIaCat ? dicaIndisponivel(estadoIaCat as EstadoIa) : "Assistente indisponível no momento. O restante do editor segue funcionando normalmente."} Você ainda pode cadastrar o item à mão.
          {:else if semCreditosIa}{#if creditosIa?.plano === null}Sem plano ativo: assine um plano para usar a IA.{:else}Sem consultas de IA neste mês.{#if dataRenovacao(creditosIa?.renovaEm)}{" "}Elas renovam em {dataRenovacao(creditosIa?.renovaEm)}.{/if}{/if} Você ainda pode cadastrar o item à mão.
          {:else}A IA procura o item nas suas fichas e tabelas e preenche o que achar; preço só vem com fonte. Nada é gravado sem você conferir.{#if creditosIa}{" "}Restam {consultas(creditosIa.restantes)} neste mês; se falhar, a consulta volta.{/if}
          {/if}
        </p>
        <p class="progresso" role="status" aria-live="polite" data-testid="sugerir-progresso">
          {#if sugerindo}{progressoSug ? `${ROTULO_ETAPA_SUGESTAO[progressoSug.etapa]}…` : "Enviando o pedido…"}{/if}
        </p>
        {#if erroSug}<p class="erro" role="alert" data-testid="sugerir-erro">{erroSug}</p>{/if}
        {#if infoSug}<p class="hint" role="status">{infoSug}</p>{/if}
      {/if}
    </div>
  {/if}
  <p class="hint">Itens "referência" vêm do catálogo de exemplo: preços ilustrativos. Importe a tabela da sua empresa para usar os seus preços.</p>
</div>

{#if temOrfas}
  <div class="sec"><CompatibilidadeItem {editor} api={compatibilidade} gestor={gestorCompat} {avisar} /></div>
{/if}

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

<dialog bind:this={dlgItem} class="dlg-item" aria-labelledby="tituloItem">
  <div class="dh">
    <h2 id="tituloItem" tabindex="-1" bind:this={tituloItem}>{form?.source === "tabela" ? "Cadastrar item" : "Conferir item sugerido"} {refDlg}</h2>
    <button class="btn ghost" type="button" aria-label="Fechar" onclick={() => dlgItem?.close()}>✕</button>
  </div>
  {#if !form && sugestao && !sugestao.identificado}
    <div class="db stack" data-testid="sug-nao-identificado">
      <p class="aviso" role="status"><b>A IA não reconheceu essa referência.</b></p>
      {#if sugestao.justificativa}<p class="hint">{sugestao.justificativa}</p>{/if}
      <p class="hint">A consulta desta sugestão foi usada. Você pode cadastrar o item à mão, com os dados da nota ou da tabela do fornecedor.</p>
    </div>
    <div class="df">
      <button class="btn" type="button" onclick={() => dlgItem?.close()}>Fechar</button>
      <button class="btn pri" type="button" onclick={cadastrarManual}>Cadastrar manualmente</button>
    </div>
  {:else if form}
    {@const fm = form}
    <form class="db stack" novalidate onsubmit={(e) => { e.preventDefault(); void gravarItemForm(); }} id="formItem" data-testid="sug-form">
      {#if sugestao?.identificado && fm.source === "ia-nao-verificado"}
        <div class="resumo-ia" data-testid="sug-resumo">
          <p>Confiança da IA: <b data-testid="sug-confianca">{ROTULO_CONFIANCA[sugestao.confianca]}</b>{#if sugestao.justificativa}. {sugestao.justificativa}{/if}</p>
          {#if sugestao.precosDescartados > 0}
            <p class="aviso" data-testid="sug-descartados">A IA citou {sugestao.precosDescartados} preço(s) que não estavam nas fontes; eles foram descartados.</p>
          {/if}
          <p class="hint">Confira cada campo. Os marcados com <span class="marca-ia">sugerido pela IA</span> vieram do assistente; o item é gravado com essa origem.</p>
        </div>
      {:else}
        <p class="hint">Cadastro manual: o item é gravado como tabela da empresa.</p>
      {/if}

      <div class="grade">
        <div>
          <label class="lab" for="itFab">Fabricante{#if campoDaIa(fm, "fab")} <span class="marca-ia" data-testid="marca-ia">sugerido pela IA</span>{/if}</label>
          <input id="itFab" class="inp" maxlength="60" bind:value={fm.fab} aria-invalid={errosForm.fab ? "true" : undefined} aria-describedby={errosForm.fab ? "itFabErro" : undefined} />
          {#if errosForm.fab}<small class="erro-campo" id="itFabErro">{errosForm.fab}</small>{/if}
        </div>
        <div>
          <label class="lab" for="itNome">Nome{#if campoDaIa(fm, "nome")} <span class="marca-ia" data-testid="marca-ia">sugerido pela IA</span>{/if}</label>
          <input id="itNome" class="inp" maxlength="120" bind:value={fm.nome} aria-invalid={errosForm.nome ? "true" : undefined} aria-describedby={errosForm.nome ? "itNomeErro" : undefined} />
          {#if errosForm.nome}<small class="erro-campo" id="itNomeErro">{errosForm.nome}</small>{/if}
        </div>
        <div>
          <label class="lab" for="itTipo">Tipo{#if campoDaIa(fm, "tipo")} <span class="marca-ia" data-testid="marca-ia">sugerido pela IA</span>{/if}</label>
          <select id="itTipo" class="inp" bind:value={fm.tipo}>{#each tipos as [k, rotulo] (k)}<option value={k}>{rotulo}</option>{/each}</select>
        </div>
        <div>
          <label class="lab" for="itCor">Cor{#if campoDaIa(fm, "cor")} <span class="marca-ia" data-testid="marca-ia">sugerido pela IA</span>{/if}</label>
          <input id="itCor" class="inp cor" type="color" bind:value={fm.cor} aria-invalid={errosForm.cor ? "true" : undefined} aria-describedby={errosForm.cor ? "itCorErro" : undefined} />
          {#if errosForm.cor}<small class="erro-campo" id="itCorErro">{errosForm.cor}</small>{/if}
        </div>
        <div>
          <label class="lab" for="itTex">Textura{#if campoDaIa(fm, "tex")} <span class="marca-ia" data-testid="marca-ia">sugerido pela IA</span>{/if}</label>
          <select id="itTex" class="inp" bind:value={fm.tex}><option value="liso">Liso</option><option value="madeira">Madeira</option></select>
        </div>
      </div>

      {#if usaEspessuras(fm.tipo)}
        <fieldset class="precos">
          <legend>Preço por espessura (R$ por chapa)</legend>
          {#if errosForm.linhas}<p class="erro-campo">{errosForm.linhas}</p>{/if}
          {#each fm.linhas as l, k (k)}
            {@const fonte = fonteDe(l.preco)}
            <div class="linha-esp" data-testid="sug-linha">
              <div>
                <label class="lab" for="itEsp{k}">Espessura (mm){#if espessuraDaIa(l)} <span class="marca-ia" data-testid="marca-ia">sugerido pela IA</span>{/if}</label>
                <input id="itEsp{k}" class="inp" inputmode="numeric" bind:value={l.esp} aria-invalid={errosForm[`esp-${k}`] ? "true" : undefined} aria-describedby={errosForm[`esp-${k}`] ? `itEsp${k}Erro` : undefined} />
                {#if errosForm[`esp-${k}`]}<small class="erro-campo" id="itEsp{k}Erro">{errosForm[`esp-${k}`]}</small>{/if}
              </div>
              <div>
                <label class="lab" for="itPreco{k}">Preço {l.esp.trim() ? `${l.esp.trim()} mm` : ""} (R$){#if precoDaIa(l.preco)} <span class="marca-ia" data-testid="marca-ia">sugerido pela IA</span>{/if}</label>
                <input id="itPreco{k}" class="inp" inputmode="decimal" placeholder="0,00" bind:value={l.preco.valor}
                  aria-invalid={errosForm[`preco-${k}`] ? "true" : undefined} aria-describedby="itPreco{k}Info" />
                <small class="info-preco" id="itPreco{k}Info">
                  {#if errosForm[`preco-${k}`]}<span class="erro-campo">{errosForm[`preco-${k}`]}</span>
                  {:else if !l.preco.valor.trim()}<span class="falta" data-testid="sug-preencha">preencha o preço</span>
                  {:else if fonte}<span data-testid="sug-fonte-preco">da fonte [{fonte.n}]: {fonte.titulo}</span>{/if}
                </small>
                {#if fonte}<q class="trecho-preco">{fonte.trecho}</q>{/if}
              </div>
              <button class="btn ghost sm" type="button" aria-label="Remover a espessura {l.esp || k + 1}" disabled={fm.linhas.length <= 1} onclick={() => removerEspessura(k)}>✕</button>
            </div>
          {/each}
          <button class="btn sm" type="button" onclick={adicionarEspessura} disabled={fm.linhas.length >= 8}>Adicionar espessura</button>
        </fieldset>
        {#if fm.tipo === "chapa"}
          {@const fonte = fonteDe(fm.fita)}
          <div>
            <label class="lab" for="itFita">Fita de borda (R$ por metro, opcional){#if precoDaIa(fm.fita)} <span class="marca-ia" data-testid="marca-ia">sugerido pela IA</span>{/if}</label>
            <input id="itFita" class="inp" inputmode="decimal" placeholder="0,00" bind:value={fm.fita.valor} aria-invalid={errosForm.fita ? "true" : undefined} aria-describedby="itFitaInfo" />
            <small class="info-preco" id="itFitaInfo">
              {#if errosForm.fita}<span class="erro-campo">{errosForm.fita}</span>{:else if fonte}<span data-testid="sug-fonte-preco">da fonte [{fonte.n}]: {fonte.titulo}</span>{/if}
            </small>
            {#if fonte}<q class="trecho-preco">{fonte.trecho}</q>{/if}
          </div>
        {/if}
      {:else}
        {@const fonte = fonteDe(fm.preco)}
        <div>
          <label class="lab" for="itPreco">Preço unitário (R$){#if precoDaIa(fm.preco)} <span class="marca-ia" data-testid="marca-ia">sugerido pela IA</span>{/if}</label>
          <input id="itPreco" class="inp" inputmode="decimal" placeholder="0,00" bind:value={fm.preco.valor} aria-invalid={errosForm.preco ? "true" : undefined} aria-describedby="itPrecoInfo" />
          <small class="info-preco" id="itPrecoInfo">
            {#if errosForm.preco}<span class="erro-campo">{errosForm.preco}</span>
            {:else if !fm.preco.valor.trim()}<span class="falta" data-testid="sug-preencha">preencha o preço</span>
            {:else if fonte}<span data-testid="sug-fonte-preco">da fonte [{fonte.n}]: {fonte.titulo}</span>{/if}
          </small>
          {#if fonte}<q class="trecho-preco">{fonte.trecho}</q>{/if}
        </div>
      {/if}

      {#if fm.source === "ia-nao-verificado" && fontesSug.length}
        <h3 id="sugFontesTit" class="fontes-tit">Fontes citadas</h3>
        <ol class="fontes" aria-labelledby="sugFontesTit" data-testid="sug-fontes">
          {#each fontesSug as c (c.n)}
            <li data-testid="sug-fonte">
              <p class="topo"><span class="num">[{c.n}]</span> <span class="tipo">{ROTULO_TIPO_FONTE[c.tipo]}</span> <b>{c.titulo}</b>{#if localDaFonte(c)} <span class="hint">· {localDaFonte(c)}</span>{/if}</p>
              <p class="trecho">{c.trecho}</p>
            </li>
          {/each}
        </ol>
      {:else if fm.source === "ia-nao-verificado"}
        <p class="hint">Nenhuma fonte da empresa citou este item; por isso os preços vêm vazios.</p>
      {/if}
      {#if erroGravar}<p class="erro" role="alert" data-testid="sug-erro-gravar">{erroGravar}</p>{/if}
    </form>
    <div class="df">
      <button class="btn" type="button" onclick={() => dlgItem?.close()}>Cancelar</button>
      <button class="btn pri" type="submit" form="formItem" disabled={gravando}>{gravando ? "Gravando…" : "Gravar no catálogo"}</button>
    </div>
  {/if}
</dialog>

<style>
  .cat-list { list-style: none; margin: 8px 0 0; padding: 0; }
  /* Rolagem dentro da rolagem só na faixa ampla: na folha e no painel lateral ela prenderia o dedo. */
  @media (min-width: 1200px) { .cat-list { max-height: 52vh; overflow: auto; } }
  .cat-list.curta { max-height: 40vh; overflow: auto; }
  .cat-item { display: grid; grid-template-columns: 18px 1fr auto auto; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .cat-item small { display: block; color: var(--muted); font-size: 12px; }
  .preco { font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .compat-linha { grid-column: 1 / -1; }
  .link { background: none; border: 0; padding: 0; margin-top: 2px; font: inherit; font-size: 12px; color: var(--ink); text-decoration: underline; cursor: pointer; }
  .link:focus-visible { outline: 2px solid var(--pencil); outline-offset: 2px; }
  .origem.empresa { color: var(--ok); font-weight: 600; }
  .origem.navegador { color: var(--ink); }
  .local { margin-top: 10px; padding: 8px 10px; border: 1px dashed var(--line); border-radius: 6px; display: grid; gap: 6px; }
  .local p { margin: 0; font-size: 14px; }
  .erro { color: var(--danger); margin: 8px 0 0; }
  .rej { margin: 6px 0; padding-left: 18px; font-size: 13px; }
  .disabled { opacity: 0.6; pointer-events: none; }
  .selo-ia, .marca-ia { display: inline-block; padding: 0 5px; border: 1px solid var(--pencil); border-radius: 4px; font-size: 11px; font-weight: 600; color: var(--ink); background: var(--surface2); cursor: help; }
  .marca-ia { cursor: default; margin-left: 4px; }
  .sugerir { margin-top: 10px; padding: 10px; border: 1px dashed var(--line); border-radius: 6px; display: grid; gap: 6px; }
  .sugerir p { margin: 0; }
  .sugerir textarea { width: 100%; box-sizing: border-box; resize: vertical; font: inherit; }
  .sug-tit { font-size: 14px; }
  .contador { font-size: 12px; }
  .acoes { display: flex; flex-wrap: wrap; gap: 8px; }
  .progresso { min-height: 1.2em; font-size: 14px; }
  .dlg-item { width: min(680px, 94vw); }
  .dlg-item h2:focus { outline: none; }
  .grade { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
  .grade .inp, .linha-esp .inp, .dlg-item .inp { width: 100%; box-sizing: border-box; }
  .inp.cor { padding: 2px; min-height: 34px; }
  .precos { border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; display: grid; gap: 8px; }
  .precos legend { font-size: 13px; padding: 0 4px; }
  .linha-esp { display: grid; grid-template-columns: 110px 1fr auto; gap: 8px; align-items: start; }
  .linha-esp > .btn { margin-top: 18px; }
  .info-preco { display: block; font-size: 12px; min-height: 1.2em; color: var(--muted); }
  .falta { color: var(--danger); font-weight: 600; }
  .erro-campo { display: block; color: var(--danger); font-size: 12px; }
  .trecho-preco { display: block; font-size: 12px; color: var(--muted); border-left: 3px solid var(--line); padding-left: 6px; margin-top: 2px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .resumo-ia { display: grid; gap: 4px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface2); font-size: 14px; }
  .resumo-ia p { margin: 0; }
  .aviso { margin: 0; color: var(--danger); }
  .fontes-tit { font-size: 14px; margin: 6px 0 0; }
  .fontes { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .fontes li { border-left: 4px solid var(--line); background: var(--surface2); padding: 6px 10px; font-size: 13px; }
  .fontes p { margin: 2px 0; }
  .fontes .num { font-weight: 700; }
  .fontes .tipo { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
  .fontes .trecho { color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
