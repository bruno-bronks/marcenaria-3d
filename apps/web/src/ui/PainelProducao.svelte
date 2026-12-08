<script lang="ts">
  import { untrack } from "svelte";
  import type { Conta } from "../lib/conta.svelte";
  import {
    ROTULO_AVANCO, ROTULO_STATUS, STATUS_ORDEM, contarPorStatus, criarOrdens, podeMudarStatus, podeVerOrdens, proximoAvanco, proximosStatus, urlArquivo,
    type ResumoOrdem, type StatusOrdem,
  } from "../lib/ordens";

  import Icone from "./Icone.svelte";
  import Abas from "./Abas.svelte";
  import PainelLateral from "./PainelLateral.svelte";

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

<PainelLateral id="producao" titulo="Ordens de produção" atualizar={carregar} atualizando={carregando} podeAtualizar={pode} {aoFechar}>
  {#if !pode}
    <p class="vazio">As ordens de produção ficam com o dono, os projetistas e a produção. Se precisar delas, peça ao dono para mudar o seu papel em Equipe.</p>
  {:else}
    <div class="faixa-abas"><Abas abas={STATUS_ORDEM.map((s) => ({ id: s, rotulo: ROTULO_STATUS[s], idAba: `ordem-aba-${s}`, idPainel: "ordem-painel", conta: contagem[s] }))} atual={filtro} rotulo="Status das ordens de produção" aoEscolher={(s) => (filtro = s as StatusOrdem)} /></div>
    <div role="tabpanel" id="ordem-painel" aria-labelledby="ordem-aba-{filtro}">
      {#if !edita}<p class="hint">Você pode acompanhar a fila. Quem muda o status é o dono ou a produção.</p>{/if}
      {#if erro}<div class="falha"><p class="msg erro" role="alert">{erro}</p><button class="btn" type="button" disabled={carregando} onclick={carregar}>Tentar de novo</button></div>{/if}
      {#if erroAcao}<p class="msg erro" role="alert">{erroAcao}</p>{/if}

      {#if carregando && !carregou}
        <p class="hint" role="status">Carregando ordens…</p>
      {:else if visiveis.length}
        <ul class="lista" aria-label="Ordens: {ROTULO_STATUS[filtro].toLowerCase()}">
          {#each visiveis as o (o.id)}
            {@const avanco = proximoAvanco(o.status)}
            <li class="cartao">
              <div class="info">
                <span class="cod">{o.codigo}</span>
                <b>{o.projeto || "Projeto sem nome"}</b>
                <small>Proposta v{o.versao} · criada em {data(o.criadaEm)}{#if o.atualizadaEm !== o.criadaEm}{" "}· atualizada em {data(o.atualizadaEm)}{/if}</small>
              </div>
              <div class="acoes">
                {#if edita && avanco}
                  <button class="btn pri" type="button" disabled={ocupado === o.id} onclick={() => mudar(o, avanco)}>{ROTULO_AVANCO[avanco]}</button>
                {/if}
                {#if edita && proximosStatus(o.status).includes("cancelada")}
                  <button class="btn ghost danger" type="button" disabled={ocupado === o.id} onclick={() => cancelar(o)}>Cancelar</button>
                {/if}
              </div>
              {#if o.status !== "cancelada"}
                <!-- Agrupados pelo que a oficina vai fazer. -->
                <div class="arquivos" role="group" aria-label="Arquivos de {o.codigo}">
                  <div class="tarefa"><span class="lab">Imprimir</span>
                    <a class="btn" href={urlArquivo("etiquetas", o.id)} target="_blank" rel="noopener noreferrer"><Icone nome="documento" />Etiquetas</a>
                    <a class="btn" href={urlArquivo("book", o.id)} target="_blank" rel="noopener noreferrer"><Icone nome="documento" />Book técnico</a>
                  </div>
                  <div class="tarefa"><span class="lab">Cortar</span>
                    <button class="btn" type="button" disabled={ocupado === o.id} onclick={() => baixar("csv", o)}><Icone nome="exportar" />Plano de corte (CSV)</button>
                    <button class="btn" type="button" disabled={ocupado === o.id} onclick={() => baixar("cortecloud", o)}><Icone nome="exportar" />CorteCloud (TXT)</button>
                  </div>
                  <div class="tarefa"><span class="lab">Usinar na CNC</span>
                    <button class="btn" type="button" disabled={ocupado === o.id} onclick={() => baixar("dxf", o)}><Icone nome="exportar" />DXF das chapas</button>
                    <button class="btn" type="button" disabled={ocupado === o.id} onclick={() => baixar("dxf-pecas", o)}><Icone nome="exportar" />DXF por peça (ZIP)</button>
                  </div>
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {:else if carregou}
        <p class="vazio">Nenhuma ordem em “{ROTULO_STATUS[filtro]}”.{#if filtro === "a_fazer"} Uma ordem nasce sozinha quando o cliente aprova a proposta: envie o orçamento em Documentos, na aba Orçamento.{:else if itens.length} Veja as outras abas.{/if}</p>
      {/if}
    </div>
  {/if}
</PainelLateral>

<style>
  .faixa-abas { margin: -16px -16px 14px; }
  @container (min-width: 520px) { .faixa-abas { margin: -20px -24px 16px; } }
  .lista { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 12px; }
  .cartao { display: grid; gap: 12px; padding: 14px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
  .info { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
  .info b { font-size: 16px; line-height: 1.3; }
  .info small, .cod { color: var(--muted); font-size: 13px; }
  .cod { font-weight: 600; font-variant-numeric: tabular-nums; }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .acoes:empty { display: none; }
  .acoes .btn { justify-content: center; }
  .acoes .pri { flex: 1 1 auto; }
  .arquivos { display: grid; gap: 10px; border-top: 1px solid var(--line); padding-top: 10px; }
  .tarefa { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 8px; }
  .tarefa .lab { grid-column: 1 / -1; margin: 0; }
  .tarefa .btn { padding: 4px 8px; font-size: 13px; line-height: 1.2; white-space: normal; text-align: left; min-height: 34px; justify-content: flex-start; }
  .tarefa .btn :global(.icone) { flex: none; color: var(--muted); }
  @container (min-width: 520px) { .arquivos { grid-template-columns: repeat(3, minmax(0, 1fr)); } .tarefa { grid-template-columns: minmax(0, 1fr); align-content: start; } }
  @container (min-width: 520px) { .cartao { grid-template-columns: minmax(0, 1fr) auto; align-items: center; } .arquivos { grid-column: 1 / -1; } }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 8px 0 0; }
  .erro { border-color: var(--danger); color: var(--danger); }
  a.btn { text-decoration: none; color: inherit; }
</style>
