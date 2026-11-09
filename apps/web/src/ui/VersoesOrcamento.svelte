<script lang="ts">
  import type { Conta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";
  import { ROTULO_STATUS, criarOrcamentos, type ResumoOrcamento } from "../lib/orcamentos";
  import { brl } from "../lib/formato";

  let { projetoId, conta, sync, avisar = () => {}, orcamentos = criarOrcamentos(), bloqueado = false }: {
    projetoId: string; conta: Conta; sync: Sincronizador; avisar?: (m: string) => void; orcamentos?: ReturnType<typeof criarOrcamentos>;
    /** Plano com peça maior que a chapa: o servidor recusaria (ORC_PLANO_COM_SOBRA). */
    bloqueado?: boolean;
  } = $props();

  let versoes = $state<ResumoOrcamento[]>([]);
  let carregando = $state(false);
  let emitindo = $state(false);
  let erro = $state<{ mensagem: string; refs?: string[] } | null>(null);

  const papeis = $derived(conta.estado && conta.estado !== "carregando" && conta.estado.autenticado ? conta.estado.papeis ?? [] : []);
  const comercial = $derived(papeis.some((p) => p === "dono" || p === "projetista"));
  const data = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");

  async function carregar(id: string) {
    if (!comercial) return;
    carregando = true;
    const r = await orcamentos.listar(id);
    carregando = false;
    if (r.ok) versoes = r.itens; else erro = r;
  }
  $effect(() => { const id = projetoId; if (comercial) void carregar(id); else versoes = []; });

  async function emitir() {
    erro = null; emitindo = true;
    try {
      const r = await orcamentos.emitir(() => sync.prepararExportacao());
      if (!r.ok) { erro = r; return; }
      avisar(`Orçamento v${r.orcamento.versao} emitido: ${brl(r.orcamento.total / 100)}.`);
      await carregar(projetoId);
    } finally { emitindo = false; }
  }

  function abrirProposta(o: ResumoOrcamento) {
    const aba = window.open(orcamentos.urlProposta(o.id), "_blank");
    if (aba) aba.opener = null;
  }

  async function whatsapp(o: ResumoOrcamento) {
    const r = await orcamentos.whatsapp(o.id);
    if (!r.ok) { erro = r; return; }
    try { await navigator.clipboard.writeText(r.texto); avisar(`Resumo do orçamento v${o.versao} copiado. Cole no WhatsApp.`); }
    catch { window.open(`https://wa.me/?text=${encodeURIComponent(r.texto)}`, "_blank", "noopener"); }
  }
</script>

<section class="versoes" aria-labelledby="tituloVersoes">
  <div class="topo">
    <h3 id="tituloVersoes" class="sub">Orçamentos emitidos</h3>
    {#if comercial}
      <button class="btn pri sm" type="button" disabled={emitindo || bloqueado} title={bloqueado ? "Há peças maiores que a chapa" : undefined} onclick={emitir}>{emitindo ? "Emitindo…" : "Emitir orçamento"}</button>
    {/if}
  </div>
  {#if conta.estado === "carregando"}
    <p class="hint">Verificando sua conta…</p>
  {:else if !conta.autenticado}
    <p class="hint">Entre na sua conta para emitir orçamentos. Cada emissão congela preços e condições numa versão (v1, v2…), que não muda depois.</p>
  {:else if !comercial}
    <p class="hint">Orçamentos ficam com o dono e os projetistas.</p>
  {:else}
    <p class="hint">Emitir congela os preços e as condições de agora numa versão que não muda mais. Alterou o projeto? Emita uma nova versão.</p>
    {#if erro}<p class="erro" role="alert">{erro.mensagem}{#if erro.refs?.length}<br><small>{erro.refs.join(", ")}</small>{/if}</p>{/if}
    {#if carregando && !versoes.length}
      <p class="hint">Carregando versões…</p>
    {:else if versoes.length}
      <ul class="lista" aria-label="Versões do orçamento">
        {#each versoes as o (o.id)}
          <li class:apagada={o.status === "substituido" || o.status === "expirado" || o.status === "cancelado"}>
            <div>
              <b>v{o.versao}</b> · {brl(o.total / 100)}
              <span class="status {o.status}">{ROTULO_STATUS[o.status]}</span>
              <small>emitido em {data(o.emitidoEm)} · válido até {data(o.validoAte)} · revisão {o.projetoRev}</small>
            </div>
            <button class="btn sm" type="button" onclick={() => abrirProposta(o)}>Abrir proposta</button>
            <button class="btn sm ghost" type="button" onclick={() => whatsapp(o)}>WhatsApp</button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="hint">Nenhuma versão emitida ainda.</p>
    {/if}
  {/if}
</section>

<style>
  .versoes { margin-top: 18px; }
  .topo { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .lista { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; }
  .lista li { display: grid; grid-template-columns: 1fr auto auto; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .lista small { display: block; color: var(--muted); font-size: 12px; }
  .apagada { opacity: 0.6; }
  .status { font-size: 11px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line); margin-left: 6px; }
  .status.aprovado { border-color: var(--ok); color: var(--ok); font-weight: 700; }
  .status.ajuste_pedido { border-color: var(--pencil); }
  .erro { color: var(--danger); }
</style>
