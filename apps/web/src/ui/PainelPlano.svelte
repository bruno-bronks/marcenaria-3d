<script lang="ts">
  import { untrack } from "svelte";
  import type { Conta } from "../lib/conta.svelte";
  import {
    ROTULO_SITUACAO, criarAssinaturaApi, data, limite, nomePlano, preco, resumoDaSituacao, textoDaExpirada, textoDoAviso, usoDe,
    type Assinatura, type PlanoId,
  } from "../lib/assinatura";

  import PainelLateral from "./PainelLateral.svelte";

  let { conta, api = criarAssinaturaApi(), aoFechar, aoCarregar }: {
    conta: Conta; api?: ReturnType<typeof criarAssinaturaApi>; aoFechar?: () => void;
    /** Avisa o App (faixa de aviso) quando a assinatura é relida aqui. */
    aoCarregar?: (a: Assinatura) => void;
  } = $props();

  let a = $state<Assinatura | null>(null);
  let erro = $state<string | null>(null);
  let carregando = $state(false);
  let indo = $state<string | null>(null);

  const logado = $derived(conta.estado !== "carregando" && !!conta.estado?.autenticado);

  async function carregar() {
    if (!logado || carregando) return;
    carregando = true;
    const r = await api.obter();
    carregando = false;
    if (r.ok) { a = r.assinatura; erro = null; aoCarregar?.(r.assinatura); } else erro = r.mensagem;
  }
  $effect(() => { if (logado) untrack(() => void carregar()); });

  /** Vai para o Checkout da InfinitePay (a confirmação acontece na volta e pelo webhook, sempre no servidor). */
  async function assinar(plano: PlanoId, ciclo: "mensal" | "anual") {
    erro = null; indo = `${plano}-${ciclo}`;
    const r = await api.pedirCobranca(plano, ciclo);
    if (!r.ok) { indo = null; erro = r.mensagem; return; }
    location.assign(r.cobranca.url);
  }
  const cheio = $derived(!!a && a.plano !== null && a.limites.projetosNoMes !== null && a.uso.projetosNoMes >= a.limites.projetosNoMes);
  const dono = $derived(conta.estado !== "carregando" && !!conta.estado?.papeis?.includes("dono"));
</script>

<PainelLateral id="plano" titulo="Plano" atualizar={carregar} atualizando={carregando} {aoFechar}>
    {#if erro}<div class="falha"><p class="msg erro" role="alert">{erro}</p>{#if !a}<button class="btn" type="button" disabled={carregando} onclick={carregar}>Tentar de novo</button>{/if}</div>{/if}
    {#if !a && carregando}<p class="hint" role="status">Carregando o plano…</p>{/if}
    {#if a}
      {@const aviso = textoDaExpirada(a, dono) ?? textoDoAviso(a)}
      <div class="atual">
        <p class="nome">{a.plano ? nomePlano(a.plano) : "Sem plano"} <span class="selo {a.situacao}">{ROTULO_SITUACAO[a.situacao]}</span></p>
        <p class="hint">{resumoDaSituacao(a)}</p>
        {#if aviso}<p class="msg atencao" class:erro={a.situacao === "expirada"} role="status">{aviso}</p>{/if}
        <dl class="uso">
          <div><dt>Projetos novos neste mês</dt><dd>{usoDe(a.uso.projetosNoMes, a.limites.projetosNoMes)}</dd></div>
          <div><dt>Consultas de IA neste mês</dt><dd>{a.uso.consultasIa === null ? a.limites.consultasIa : usoDe(a.uso.consultasIa, a.limites.consultasIa)}</dd></div>
          <div><dt>Pessoas na equipe</dt><dd>{limite(a.limites.usuarios, "pessoa", "pessoas")}</dd></div>
        </dl>
        <p class="hint">Projetos novos e consultas de IA zeram em {data(a.uso.renovaEm)}. Arquivar um projeto não devolve a vaga do mês.</p>
        {#if cheio}<p class="hint">Os projetos novos deste mês no plano {nomePlano(a.plano)} já foram usados. Os projetos que já existem continuam abertos para editar, orçar e exportar.</p>{/if}
      </div>

      {#if a.planos}
        <div class="bloco">
          <h3 class="sub">Planos</h3>
          {#if a.cobrancaHabilitada && a.cobrancaPendente}
            <p class="msg atencao pendente"><span>Há um link de pagamento aberto ({nomePlano(a.cobrancaPendente.plano)}, {a.cobrancaPendente.ciclo}, {preco(a.cobrancaPendente.valor)}).</span>
              <a class="btn" href={a.cobrancaPendente.url} rel="noopener">Continuar o pagamento</a></p>
          {/if}
          <!-- Cada plano é um cartão; continua sendo uma tabela para o leitor de tela (os papéis são ditos porque o CSS muda o display). -->
          <div role="group" aria-label={a.cobrancaHabilitada ? "Assinar um plano" : "Planos"}>
          <!-- svelte-ignore a11y_no_redundant_roles -->
          <table class="tabela" role="table">
            <caption class="vh">Planos, preços e limites</caption>
            <thead class="vh" role="rowgroup"><tr role="row">{#each ["Plano", "Mensal", "Anual", "Pessoas", "Consultas de IA por mês", "Projetos novos por mês", ...(a.cobrancaHabilitada ? ["Assinar"] : [])] as c (c)}<th scope="col" role="columnheader">{c}</th>{/each}</tr></thead>
            <tbody role="rowgroup">
              {#each a.planos as p (p.id)}
                {@const id = p.id}
                <tr role="row" class:atual={p.id === a.plano}>
                  <th scope="row" role="rowheader">{p.nome}{#if p.id === a.plano}{" "}<span class="selo">plano atual</span>{/if}</th>
                  <td role="cell" class="mensal"><b>{preco(p.mensal)}</b></td>
                  <td role="cell" class:anual={p.anual !== null}>{p.anual === null ? "—" : preco(p.anual)}</td>
                  <td role="cell" data-rotulo="Pessoas">{p.usuarios ?? "sem limite"}</td>
                  <td role="cell" data-rotulo="Consultas de IA por mês">{p.creditosIa}</td>
                  <td role="cell" data-rotulo="Projetos novos por mês">{p.projetosNoMes ?? "sem limite"}</td>
                  {#if a.cobrancaHabilitada}
                    <td role="cell" class="assinar">
                      <button class="btn pri" type="button" disabled={!!indo} onclick={() => assinar(id, "mensal")}>{indo === `${id}-mensal` ? "Abrindo…" : `${p.nome} mensal · ${preco(p.mensal)}`}</button>
                      {#if p.anual !== null}<button class="btn" type="button" disabled={!!indo} onclick={() => assinar(id, "anual")}>{indo === `${id}-anual` ? "Abrindo…" : `${p.nome} anual · ${preco(p.anual)}`}</button>{/if}
                    </td>
                  {/if}
                </tr>
              {/each}
            </tbody>
          </table>
          </div>
          <p class="hint">O anual vale 12 meses e custa 10 mensalidades; no cartão, pode ser parcelado em até 12x.</p>
          {#if !a.cobrancaHabilitada}
            <p class="msg">A assinatura pelo app abre em breve.</p>
          {:else}
            <p class="hint">O pagamento é feito na página da InfinitePay (Pix ou cartão). Ao voltar, o Esquadro confere o pagamento e o plano passa a valer.</p>
          {/if}
        </div>
      {/if}
    {/if}
</PainelLateral>

<style>
  .nome { font-size: 20px; font-weight: 700; margin: 0; }
  .selo { font-size: 12px; font-weight: 400; padding: 1px 8px; margin-left: 6px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
  .selo.carencia { border-color: var(--danger); color: var(--danger); }
  .selo.teste { border-color: var(--pencil); color: var(--ink); }
  .uso { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr)); gap: 8px; margin: 14px 0 8px; }
  .uso div { padding: 10px 12px; border-radius: 6px; background: var(--surface2); }
  .uso dt { font-size: 12px; color: var(--muted); }
  .uso dd { margin: 0; font-size: 18px; font-weight: 600; }
  .bloco { margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--line); }
  .sub { margin: 0 0 10px; font-size: 20px; }
  .tabela, .tabela tbody { display: block; position: relative; }
  .tabela tbody { display: grid; gap: 12px; }
  .tabela tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px 12px; padding: 14px; border: 1px solid var(--line); border-radius: 8px; }
  .tabela tr.atual { border-color: var(--pencil); box-shadow: inset 4px 0 var(--pencil); }
  .tabela :is(th, td) { display: block; padding: 0; border: 0; background: none; white-space: normal; text-align: left; }
  .tabela th { grid-column: 1 / -1; color: var(--ink); font: 600 20px/1.2 "Barlow Condensed", sans-serif; }
  .tabela th .selo { font-family: "Barlow", sans-serif; vertical-align: middle; }
  .tabela .mensal, .tabela .anual { grid-column: 1 / -1; }
  .tabela .mensal b { font-size: 20px; font-variant-numeric: tabular-nums; }
  .tabela .mensal::after { content: " por mês"; }
  .tabela .anual { color: var(--muted); }
  .tabela .anual::before { content: "ou "; }
  .tabela .anual::after { content: " por ano"; }
  .tabela td[data-rotulo] { display: flex; flex-direction: column; justify-content: space-between; margin-top: 6px; font-weight: 600; }
  .tabela td[data-rotulo]::before { content: attr(data-rotulo); display: block; font-size: 12px; font-weight: 400; color: var(--muted); }
  .tabela .assinar { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .tabela .assinar .btn { flex: 1 1 200px; justify-content: center; }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 10px 0 0; }
  .erro { border-color: var(--danger); color: var(--danger); }
  .atencao { border-color: var(--pencil); }
  .pendente { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 0 0 12px; }
  .pendente .btn { color: inherit; text-decoration: none; }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
