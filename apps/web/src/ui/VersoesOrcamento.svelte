<script lang="ts">
  import type { Conta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";
  import { ROTULO_STATUS, criarOrcamentos, type ResumoOrcamento } from "../lib/orcamentos";
  import { brl } from "../lib/formato";
  import { MENSAGEM_MEDIDAS_ESTIMADAS } from "../lib/medidas-estimadas";

  let { projetoId, conta, sync, avisar = () => {}, orcamentos = criarOrcamentos(), bloqueado = false, medidasEstimadas = false }: {
    projetoId: string; conta: Conta; sync: Sincronizador; avisar?: (m: string) => void; orcamentos?: ReturnType<typeof criarOrcamentos>;
    /** Plano com peça maior que a chapa: o servidor recusaria (ORC_PLANO_COM_SOBRA). */
    bloqueado?: boolean;
    /** F5.7 (SPEC-003 R13, Z44): medidas estimadas por fotos e ainda não conferidas: o servidor recusaria (PROJETO_MEDIDAS_ESTIMADAS). */
    medidasEstimadas?: boolean;
  } = $props();

  let versoes = $state<ResumoOrcamento[]>([]);
  let carregando = $state(false);
  let emitindo = $state(false);
  let erro = $state<{ mensagem: string; refs?: string[] } | null>(null);
  let envio = $state<{ id: string; versao: number; url: string } | null>(null);
  const mensagemWhats = (v: number, url: string) => `Olá! Segue a sua proposta (versão ${v}). Veja o projeto em 3D e aprove por aqui: ${url}`;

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
    if (medidasEstimadas) { erro = { mensagem: MENSAGEM_MEDIDAS_ESTIMADAS }; return; }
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

  async function enviarAoCliente(o: ResumoOrcamento) {
    erro = null;
    if (o.status === "enviado" && !confirm("Gerar um link novo? O link enviado antes deixa de funcionar.")) return;
    const r = await orcamentos.gerarLink(o.id);
    if (!r.ok) { erro = r; return; }
    envio = { id: o.id, versao: o.versao, url: r.url };
    try { await navigator.clipboard.writeText(r.url); avisar("Link da proposta copiado."); } catch { /* o link fica visível para copiar */ }
    await carregar(projetoId);
  }

  /** Texto do WhatsApp = resumo da versão + link de aprovação (quando a versão ainda pode ser aprovada). */
  function textoWhatsapp(resumo: string, link: string | null) {
    return link ? `${resumo}\n\nVeja o projeto em 3D e aprove por aqui: ${link}` : resumo;
  }

  async function whatsapp(o: ResumoOrcamento) {
    erro = null;
    const aprovavel = o.status === "emitido" || o.status === "enviado";
    if (o.status === "enviado" && !confirm("Enviar de novo gera um link novo; o link enviado antes deixa de funcionar. Continuar?")) return;
    // A aba abre JÁ no clique (depois de um await o navegador bloqueia como pop-up); o endereço vem em seguida.
    const aba = window.open("", "_blank");
    const resumo = await orcamentos.whatsapp(o.id);
    if (!resumo.ok) { aba?.close(); erro = resumo; return; }
    let link: string | null = null;
    if (aprovavel) {
      const r = await orcamentos.gerarLink(o.id);
      if (!r.ok) { aba?.close(); erro = r; return; }
      link = r.url;
      envio = { id: o.id, versao: o.versao, url: r.url };
    }
    const texto = textoWhatsapp(resumo.texto, link);
    const destino = `https://wa.me/?text=${encodeURIComponent(texto)}`;
    if (aba) { aba.opener = null; aba.location.href = destino; } else location.assign(destino);
    try { await navigator.clipboard.writeText(texto); } catch { /* sem permissão de área de transferência: o WhatsApp já abriu */ }
    avisar(link ? `WhatsApp aberto com o resumo e o link de aprovação da v${o.versao}.` : `WhatsApp aberto com o resumo da v${o.versao}.`);
    if (aprovavel) await carregar(projetoId);
  }
</script>

<section class="versoes" aria-labelledby="tituloVersoes">
  <div class="topo">
    <h3 id="tituloVersoes" class="sub">Orçamentos emitidos</h3>
    {#if comercial}
      <button class="btn pri sm" type="button" disabled={emitindo || bloqueado || medidasEstimadas} title={bloqueado ? "Há peças maiores que a chapa" : undefined}
        aria-describedby={medidasEstimadas ? "orc-medidas-estimadas" : undefined} onclick={emitir}>{emitindo ? "Emitindo…" : "Emitir orçamento"}</button>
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
    {#if medidasEstimadas}<p class="aviso" role="note" id="orc-medidas-estimadas" data-testid="orc-medidas-estimadas">{MENSAGEM_MEDIDAS_ESTIMADAS}</p>{/if}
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
            {#if o.status === "emitido" || o.status === "enviado"}
              <button class="btn sm pri" type="button" title="Gera o link para o cliente ver em 3D e aprovar pelo celular" onclick={() => enviarAoCliente(o)}>Enviar ao cliente</button>
            {:else}<span></span>{/if}
            <button class="btn sm" type="button" onclick={() => abrirProposta(o)}>Abrir proposta</button>
            <button class="btn sm ghost" type="button" title={o.status === "emitido" || o.status === "enviado" ? "Resumo + link para o cliente ver em 3D e aprovar" : "Resumo da versão"} onclick={() => whatsapp(o)}>WhatsApp</button>
          </li>
        {/each}
      </ul>
      {#if envio}
        <div class="envio" role="region" aria-label="Link para o cliente">
          <label class="lab" for="linkCliente">Link da proposta v{envio.versao} para o cliente</label>
          <input id="linkCliente" class="inp" readonly value={envio.url} onfocus={(e) => e.currentTarget.select()} />
          <div class="acoes">
            <a class="btn sm pri" href={`https://wa.me/?text=${encodeURIComponent(mensagemWhats(envio.versao, envio.url))}`} target="_blank" rel="noopener noreferrer">Enviar pelo WhatsApp</a>
            <button class="btn sm" type="button" onclick={() => navigator.clipboard?.writeText(envio!.url).then(() => avisar("Link copiado."), () => {})}>Copiar link</button>
            <button class="btn sm ghost" type="button" onclick={() => (envio = null)}>Fechar</button>
          </div>
          <p class="hint">Quem tiver este link vê a proposta até a validade. Gerar outro link desativa este.</p>
        </div>
      {/if}
    {:else}
      <p class="hint">Nenhuma versão emitida ainda.</p>
    {/if}
  {/if}
</section>

<style>
  .versoes { margin-top: 18px; }
  .topo { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .lista { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; }
  .lista li { display: grid; grid-template-columns: 1fr auto auto auto; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .envio { margin-top: 12px; padding: 10px 12px; border: 1px solid var(--pencil); border-radius: 8px; display: grid; gap: 6px; }
  .envio .acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .lista small { display: block; color: var(--muted); font-size: 12px; }
  .apagada { opacity: 0.6; }
  .status { font-size: 11px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line); margin-left: 6px; }
  .status.aprovado { border-color: var(--ok); color: var(--ok); font-weight: 700; }
  .status.ajuste_pedido { border-color: var(--pencil); }
  .erro { color: var(--danger); }
  .aviso { margin: 6px 0 0; padding: 8px 12px; border: 1px solid var(--pencil); border-radius: 6px; }
</style>
