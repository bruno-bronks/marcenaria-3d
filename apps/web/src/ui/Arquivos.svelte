<script lang="ts">
  import { exportar, type OpcoesExportacao, type TipoExportacao } from "../lib/exportacoes";
  import { MENSAGEM_MEDIDAS_ESTIMADAS } from "../lib/medidas-estimadas";
  import type { Conta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";

  let { conta, sync, f, medidasEstimadas = false }: {
    conta: Conta; sync: Sincronizador; f?: typeof fetch;
    /** F5.7 (SPEC-005 R1 v1.7, Z44): medidas estimadas por fotos e ainda não conferidas: todos os arquivos a partir do projeto ficam desabilitados. */
    medidasEstimadas?: boolean;
  } = $props();

  let ocupado = $state<TipoExportacao | null>(null);
  let erro = $state<{ mensagem: string; pecas?: string[] } | null>(null);
  let feito = $state<string | null>(null);
  let agrupar = $state(false);
  let formato = $state<"a4" | "termica">("a4");
  let whatsapp = $state<string | null>(null);
  let cortecloud = $state<string | null>(null);

  const papeis = $derived(conta.estado && conta.estado !== "carregando" && conta.estado.autenticado ? conta.estado.papeis ?? [] : []);
  const comercial = $derived(papeis.some((p) => p === "dono" || p === "projetista"));
  const producao = $derived(comercial || papeis.includes("producao"));

  async function gerar(tipo: TipoExportacao, o: OpcoesExportacao = {}) {
    // SPEC-005 R1 v1.7 (Z44): o servidor recusa toda exportação a partir do projeto com a marca (produção, proposta e WhatsApp).
    if (medidasEstimadas) { erro = { mensagem: MENSAGEM_MEDIDAS_ESTIMADAS }; return; }
    erro = null; feito = null; whatsapp = null; cortecloud = null;
    // Páginas para imprimir: a aba abre JÁ no clique (senão o navegador bloqueia como pop-up).
    const aba = tipo === "etiquetas" || tipo === "book" || tipo === "proposta" ? window.open("", "_blank") : null;
    ocupado = tipo;
    try {
      const r = await exportar(tipo, o, { preparar: () => sync.prepararExportacao(), f });
      if (!r.ok) { aba?.close(); erro = { mensagem: r.mensagem, pecas: r.pecas }; return; }
      if (r.tipo === "pagina") {
        if (aba) { aba.opener = null; aba.location.href = r.url; } else location.assign(r.url);
        feito = tipo === "etiquetas" ? "Etiquetas abertas em outra aba. Use Imprimir (Ctrl+P)."
          : tipo === "book" ? "Book técnico aberto em outra aba. Para PDF: Imprimir → Salvar como PDF."
          : "Proposta aberta em outra aba. Para PDF: Imprimir → Salvar como PDF.";
      } else if (r.tipo === "texto") {
        const cc = tipo === "cortecloud";
        if (cc) cortecloud = r.texto; else whatsapp = r.texto;
        try {
          await navigator.clipboard.writeText(r.texto);
          feito = cc ? "Peças copiadas. No CorteCloud: abra o serviço → Importar peças → Colar dados da planilha ou Excel → Ctrl+V." : "Resumo copiado. Cole no WhatsApp.";
        } catch { feito = cc ? "Peças prontas abaixo: selecione tudo, copie e cole no CorteCloud." : "Resumo pronto abaixo."; }
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(r.blob); a.download = r.nome; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        feito = `Arquivo ${r.nome} baixado.`;
      }
    } finally {
      ocupado = null;
    }
  }
</script>

<div class="arquivos">
  {#if conta.estado === "carregando"}
    <p class="hint">Verificando sua conta…</p>
  {:else if conta.estado === null}
    <p class="vazio">Sem conexão com o servidor. Os arquivos de produção e a proposta são gerados nele: espere a conexão voltar e tente de novo.</p>
  {:else if !conta.autenticado}
    <p class="hint">Os arquivos de produção (lista de corte, DXF para CNC, etiquetas e book técnico) e a proposta são gerados no servidor, sempre a partir do projeto salvo na nuvem.</p>
    <button class="btn pri entrar" type="button" onclick={() => conta.entrar()}>Entrar para gerar arquivos</button>
  {:else}
    <div class="grade">
      <section aria-labelledby="t-producao">
        <h3 id="t-producao">Produção</h3>
        {#if producao}
          {#if medidasEstimadas}<p class="msg aviso" role="note" id="arquivos-estimadas" data-testid="arquivos-medidas-estimadas">{MENSAGEM_MEDIDAS_ESTIMADAS}</p>{/if}
          <div class="item">
            <div><b>Lista de corte</b><small>CSV para planilha ou otimizador de corte</small>
              <label class="op"><input type="checkbox" bind:checked={agrupar} /> agrupar peças iguais</label></div>
            <button class="btn" type="button" disabled={!!ocupado || medidasEstimadas} aria-describedby={medidasEstimadas ? "arquivos-estimadas" : undefined} onclick={() => gerar("csv", { agrupar })}>{ocupado === "csv" ? "Gerando…" : "Baixar CSV"}</button>
          </div>
          <div class="item">
            <div><b>Plano de corte</b><small>DXF para CNC, em milímetros</small></div>
            <button class="btn" type="button" disabled={!!ocupado || medidasEstimadas} aria-describedby={medidasEstimadas ? "arquivos-estimadas" : undefined} onclick={() => gerar("dxf")}>{ocupado === "dxf" ? "Gerando…" : "Baixar DXF"}</button>
          </div>
          <div class="item">
            <div><b>Peças para CNC</b><small>Um DXF por peça, com camadas por ferramenta e profundidade e os furos de topo (ZIP)</small></div>
            <button class="btn" type="button" disabled={!!ocupado || medidasEstimadas} aria-describedby={medidasEstimadas ? "arquivos-estimadas" : undefined} onclick={() => gerar("dxf-pecas")}>{ocupado === "dxf-pecas" ? "Gerando…" : "Baixar ZIP"}</button>
          </div>
          <div class="item">
            <div><b>Etiquetas</b><small>Com QR code para cada peça</small>
              <label class="op">Papel <select bind:value={formato}><option value="a4">A4 (3 × 8)</option><option value="termica">Térmica 100 × 50 mm</option></select></label></div>
            <button class="btn" type="button" disabled={!!ocupado || medidasEstimadas} aria-describedby={medidasEstimadas ? "arquivos-estimadas" : undefined} onclick={() => gerar("etiquetas", { formato })}>{ocupado === "etiquetas" ? "Gerando…" : "Abrir para imprimir"}</button>
          </div>
          <div class="item">
            <div><b>CorteCloud</b><small>Copia as peças no formato do modelo de importação do CorteCloud, para colar em "Importar peças"</small></div>
            <button class="btn" type="button" disabled={!!ocupado || medidasEstimadas} aria-describedby={medidasEstimadas ? "arquivos-estimadas" : undefined} onclick={() => gerar("cortecloud")}>{ocupado === "cortecloud" ? "Gerando…" : "Copiar peças"}</button>
          </div>
          <div class="item">
            <div><b>Book técnico</b><small>Croqui com cotas de cada módulo, peças, ferragens e planos de corte, para a fábrica</small></div>
            <button class="btn" type="button" disabled={!!ocupado || medidasEstimadas} aria-describedby={medidasEstimadas ? "arquivos-estimadas" : undefined} onclick={() => gerar("book")}>{ocupado === "book" ? "Gerando…" : "Abrir para imprimir"}</button>
          </div>
        {:else}<p class="vazio">Seu papel não inclui arquivos de produção. Peça ao dono, aos projetistas ou à produção.</p>{/if}
      </section>
      <section aria-labelledby="t-comercial">
        <h3 id="t-comercial">Cliente</h3>
        {#if comercial}
          {#if medidasEstimadas}<p class="msg aviso" role="note" id="arquivos-estimadas-cliente" data-testid="arquivos-medidas-estimadas-cliente">{MENSAGEM_MEDIDAS_ESTIMADAS}</p>{/if}
          <div class="item">
            <div><b>Proposta comercial</b><small>Para imprimir ou salvar como PDF</small></div>
            <button class="btn" type="button" disabled={!!ocupado || medidasEstimadas} aria-describedby={medidasEstimadas ? "arquivos-estimadas-cliente" : undefined} onclick={() => gerar("proposta")}>{ocupado === "proposta" ? "Gerando…" : "Abrir proposta"}</button>
          </div>
          <div class="item">
            <div><b>Resumo para WhatsApp</b><small>Módulos, total e condições</small></div>
            <button class="btn" type="button" disabled={!!ocupado || medidasEstimadas} aria-describedby={medidasEstimadas ? "arquivos-estimadas-cliente" : undefined} onclick={() => gerar("whatsapp")}>{ocupado === "whatsapp" ? "Gerando…" : "Copiar resumo"}</button>
          </div>
        {:else}<p class="vazio">A proposta tem dados do cliente e fica com o dono e os projetistas.</p>{/if}
      </section>
    </div>
  {/if}

  {#if erro}
    <div class="msg erro" role="alert">{erro.mensagem}{#if erro.pecas?.length}<br><small>Peças: {erro.pecas.join(", ")}</small>{/if}</div>
  {/if}
  {#if feito}<div class="msg ok" role="status">{feito}</div>{/if}
  {#if whatsapp}
    <label class="lab" for="resumoWhats">Resumo para WhatsApp</label>
    <textarea id="resumoWhats" class="inp" rows="8" readonly value={whatsapp}></textarea>
    <a class="btn sm" href={`https://wa.me/?text=${encodeURIComponent(whatsapp)}`} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp</a>
  {/if}
  {#if cortecloud}
    <label class="lab" for="pecasCortecloud">Peças para o CorteCloud ({cortecloud.trim().split("\n").length})</label>
    <textarea id="pecasCortecloud" class="inp" rows="8" readonly value={cortecloud}></textarea>
    <p class="hint">No CorteCloud, vincule uma vez cada material e cada fita ("Fita …") ao material correspondente. A coluna Complemento traz o código da peça, o mesmo das etiquetas.</p>
  {/if}
</div>

<style>
  .arquivos { display: grid; gap: 12px; }
  .entrar { justify-self: start; }
  .grade { display: grid; gap: 28px; }
  @media (min-width: 768px) { .grade { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 40px; } }
  .item { display: flex; align-items: center; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; padding: 14px 0; border-bottom: 1px solid var(--line); }
  .item > div { flex: 1 1 150px; display: grid; gap: 2px; min-width: 0; }
  .item > .btn { flex: none; justify-content: center; min-width: 112px; }
  @media (min-width: 768px) { .item > .btn { min-width: 150px; } }
  .item small { color: var(--muted); font-size: 13px; }
  .op { font-size: 13px; display: flex; align-items: center; gap: 6px; margin-top: 4px; justify-self: start; }
  @media (max-width: 767.98px), (pointer: coarse) { .op { min-height: 44px; } }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); }
  .erro { border-color: var(--danger); color: var(--danger); }
  .ok { border-color: var(--ok); }
  .aviso { border-color: var(--pencil); margin: 0 0 4px; }
</style>
