<script lang="ts">
  import { untrack } from "svelte";
  import type { Conta } from "../lib/conta.svelte";
  import {
    ROTULO_AVANCO, ROTULO_STATUS, STATUS_ORDEM, contarPorStatus, criarOrdens, podeMudarStatus, podeVerOrdens, proximoAvanco, proximosStatus, urlArquivo,
    type ResumoOrdem, type StatusOrdem,
  } from "../lib/ordens";

  let { conta, avisar = () => {}, ordens = criarOrdens(), aoFechar }: {
    conta: Conta; avisar?: (m: string) => void; ordens?: ReturnType<typeof criarOrdens>; aoFechar?: () => void;
  } = $props();

  let itens = $state<ResumoOrdem[]>([]);
  let filtro = $state<StatusOrdem>("a_fazer");
  let carregando = $state(false);
  let carregou = $state(false);
  let erro = $state<string | null>(null);        // falha ao listar
  let erroAcao = $state<string | null>(null);    // falha ao mudar status ou baixar
  let ocupado = $state<string | null>(null);     // id da ordem em operação

  const papeis = $derived(conta.estado && conta.estado !== "carregando" && conta.estado.autenticado ? conta.estado.papeis ?? [] : []);
  const pode = $derived(podeVerOrdens(papeis));
  const edita = $derived(podeMudarStatus(papeis));
  const contagem = $derived(contarPorStatus(itens));
  const visiveis = $derived(itens.filter((o) => o.status === filtro));
  const data = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");

  async function carregar() {
    if (!pode || carregando) return;
    carregando = true;
    const r = await ordens.listar();
    carregando = false;
    if (r.ok) { itens = r.itens; erro = null; carregou = true; } else erro = r.mensagem;
  }
  $effect(() => { if (pode) untrack(() => void carregar()); });

  async function mudar(o: ResumoOrdem, para: StatusOrdem) {
    erroAcao = null; ocupado = o.id;
    try {
      const r = await ordens.mudarStatus(o.id, para);
      if (!r.ok) { erroAcao = r.mensagem; await carregar(); return; }   // o estado pode ter mudado em outro lugar: atualiza a fila
      itens = itens.map((x) => (x.id === o.id ? r.ordem : x));
      avisar(`${o.codigo}: ${ROTULO_STATUS[para].toLowerCase()}.`);
    } finally { ocupado = null; }
  }

  function cancelar(o: ResumoOrdem) {
    if (!confirm(`Cancelar a ordem ${o.codigo} (${o.projeto})? Ela sai da fila de produção.`)) return;
    void mudar(o, "cancelada");
  }

  async function baixar(tipo: "csv" | "dxf" | "dxf-pecas" | "cortecloud", o: ResumoOrdem) {
    erroAcao = null; ocupado = o.id;
    try {
      const r = await ordens.baixar(tipo, o);
      if (!r.ok) { erroAcao = r.mensagem; return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(r.blob); a.download = r.nome; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      avisar(`Arquivo ${r.nome} baixado.`);
    } finally { ocupado = null; }
  }
</script>

<svelte:window onfocus={() => { if (pode && carregou) void carregar(); }} />

<section class="docs prod" id="producao" tabindex="-1" aria-labelledby="producao-titulo">
  <div class="dpane">
    <div class="topo">
      <h2 class="tit" id="producao-titulo">Ordens de produção</h2>
      <span class="sp"></span>
      <button class="btn sm" type="button" disabled={carregando} onclick={carregar}>{carregando ? "Atualizando…" : "Atualizar"}</button>
      {#if aoFechar}<button class="btn sm ghost" type="button" onclick={aoFechar}>Fechar painel</button>{/if}
    </div>
    <div class="dtabs abas" role="tablist" aria-label="Status das ordens de produção">
      {#each STATUS_ORDEM as s (s)}
        <button type="button" role="tab" id="ordem-aba-{s}" aria-controls="ordem-painel" aria-selected={filtro === s} onclick={() => (filtro = s)}>
          {ROTULO_STATUS[s]} <span class="cont" aria-label="{contagem[s]} {contagem[s] === 1 ? 'ordem' : 'ordens'}">{contagem[s]}</span>
        </button>
      {/each}
    </div>
    <div role="tabpanel" id="ordem-painel" aria-labelledby="ordem-aba-{filtro}">
    {#if !pode}
      <p class="hint">As ordens de produção ficam com o dono, os projetistas e a produção.</p>
    {:else}
      {#if !edita}<p class="hint">Você pode acompanhar a fila. Quem muda o status é o dono ou a produção.</p>{/if}
      {#if erro}<p class="msg erro" role="alert">{erro}</p>{/if}
      {#if erroAcao}<p class="msg erro" role="alert">{erroAcao}</p>{/if}

      {#if carregando && !carregou}
        <p class="hint" role="status">Carregando ordens…</p>
      {:else if visiveis.length}
        <ul class="lista" aria-label="Ordens: {ROTULO_STATUS[filtro].toLowerCase()}">
          {#each visiveis as o (o.id)}
            {@const avanco = proximoAvanco(o.status)}
            <li class="cartao">
              <div class="info">
                <b>{o.codigo}</b> · {o.projeto || "Projeto sem nome"}
                <small>Proposta v{o.versao} · criada em {data(o.criadaEm)}{#if o.atualizadaEm !== o.criadaEm} · atualizada em {data(o.atualizadaEm)}{/if}</small>
              </div>
              <div class="acoes">
                {#if edita && avanco}
                  <button class="btn sm pri" type="button" disabled={ocupado === o.id} onclick={() => mudar(o, avanco)}>{ROTULO_AVANCO[avanco]}</button>
                {/if}
                {#if edita && proximosStatus(o.status).includes("cancelada")}
                  <button class="btn sm danger" type="button" disabled={ocupado === o.id} onclick={() => cancelar(o)}>Cancelar</button>
                {/if}
              </div>
              {#if o.status !== "cancelada"}
                <div class="arquivos" role="group" aria-label="Arquivos de {o.codigo}">
                  <button class="btn sm" type="button" disabled={ocupado === o.id} onclick={() => baixar("csv", o)}>Plano de corte (CSV)</button>
                  <button class="btn sm" type="button" disabled={ocupado === o.id} onclick={() => baixar("dxf", o)}>DXF</button>
                  <button class="btn sm" type="button" disabled={ocupado === o.id} onclick={() => baixar("dxf-pecas", o)}>DXF por peça (ZIP)</button>
                  <button class="btn sm" type="button" disabled={ocupado === o.id} onclick={() => baixar("cortecloud", o)}>CorteCloud (TXT)</button>
                  <a class="btn sm" href={urlArquivo("etiquetas", o.id)} target="_blank" rel="noopener noreferrer">Etiquetas</a>
                  <a class="btn sm" href={urlArquivo("book", o.id)} target="_blank" rel="noopener noreferrer">Book técnico</a>
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {:else if carregou}
        <p class="hint">Nenhuma ordem em “{ROTULO_STATUS[filtro]}”.{#if filtro === "a_fazer"} As ordens nascem quando o cliente aprova um orçamento.{/if}</p>
      {/if}
    {/if}
    </div>
  </div>
</section>

<style>
  .topo { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .abas { padding-left: 0; padding-right: 0; margin-bottom: 4px; }
  .tit { font-size: 20px; margin: 0; }
  .sp { flex: 1; }
  .cont { font-size: 11px; padding: 1px 7px; margin-left: 4px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
  .lista { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 8px; }
  .cartao { display: grid; grid-template-columns: 1fr auto; gap: 8px 12px; align-items: center; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
  .info small { display: block; color: var(--muted); font-size: 12px; }
  .acoes, .arquivos { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
  .arquivos { grid-column: 1 / -1; justify-content: flex-start; border-top: 1px solid var(--line); padding-top: 8px; }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 8px 0 0; }
  .erro { border-color: var(--danger); color: var(--danger); }
  a.btn { text-decoration: none; color: inherit; }
</style>
