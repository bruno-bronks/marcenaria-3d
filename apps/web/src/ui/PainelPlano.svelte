<script lang="ts">
  import { untrack } from "svelte";
  import type { Conta } from "../lib/conta.svelte";
  import {
    ROTULO_SITUACAO, criarAssinaturaApi, data, limite, nomePlano, preco, resumoDaSituacao, textoDaExpirada, textoDoAviso, usoDe,
    type Assinatura, type PlanoId,
  } from "../lib/assinatura";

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

<section class="docs plano" id="plano" tabindex="-1" aria-labelledby="plano-titulo">
  <div class="dpane">
    <div class="topo">
      <h2 class="tit" id="plano-titulo">Plano</h2>
      <span class="sp"></span>
      <button class="btn sm" type="button" disabled={carregando} onclick={carregar}>{carregando ? "Atualizando…" : "Atualizar"}</button>
      {#if aoFechar}<button class="btn sm ghost" type="button" onclick={aoFechar}>Fechar painel</button>{/if}
    </div>
    {#if erro}<p class="msg erro" role="alert">{erro}</p>{/if}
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
          <table class="tabela">
            <caption class="vh">Planos, preços e limites</caption>
            <thead><tr><th scope="col">Plano</th><th scope="col">Mensal</th><th scope="col">Anual</th><th scope="col">Pessoas</th><th scope="col">Consultas de IA por mês</th><th scope="col">Projetos novos por mês</th></tr></thead>
            <tbody>
              {#each a.planos as p (p.id)}
                <tr class:atual={p.id === a.plano}>
                  <th scope="row">{p.nome}{#if p.id === a.plano} <span class="vh">(plano atual)</span>{/if}</th>
                  <td>{preco(p.mensal)}</td>
                  <td>{p.anual === null ? "—" : preco(p.anual)}</td>
                  <td>{p.usuarios ?? "sem limite"}</td>
                  <td>{p.creditosIa}</td>
                  <td>{p.projetosNoMes ?? "sem limite"}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          <p class="hint">O anual vale 12 meses e custa 10 mensalidades; no cartão, pode ser parcelado em até 12x.</p>
          {#if !a.cobrancaHabilitada}
            <p class="msg">A assinatura pelo app abre em breve.</p>
          {:else}
            {#if a.cobrancaPendente}
              <p class="msg atencao">Há um link de pagamento aberto ({nomePlano(a.cobrancaPendente.plano)}, {a.cobrancaPendente.ciclo}, {preco(a.cobrancaPendente.valor)}).
                <a class="btn sm pri" href={a.cobrancaPendente.url} rel="noopener">Continuar o pagamento</a></p>
            {/if}
            <div class="assinar" role="group" aria-label="Assinar um plano">
              {#each a.planos as p (p.id)}
                {@const id = p.id}
                <button class="btn pri" type="button" disabled={!!indo} onclick={() => assinar(id, "mensal")}>{indo === `${id}-mensal` ? "Abrindo…" : `${p.nome} mensal · ${preco(p.mensal)}`}</button>
                {#if p.anual !== null}<button class="btn" type="button" disabled={!!indo} onclick={() => assinar(id, "anual")}>{indo === `${id}-anual` ? "Abrindo…" : `${p.nome} anual · ${preco(p.anual)}`}</button>{/if}
              {/each}
            </div>
            <p class="hint">O pagamento é feito na página da InfinitePay (Pix ou cartão). Ao voltar, o Esquadro confere o pagamento e o plano passa a valer.</p>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</section>

<style>
  .topo { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .tit { font-size: 20px; margin: 0; }
  .sp { flex: 1; }
  .nome { font-size: 18px; font-weight: 700; margin: 0; }
  .selo { font-size: 12px; font-weight: 400; padding: 1px 8px; margin-left: 6px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
  .selo.carencia { border-color: var(--danger); color: var(--danger); }
  .selo.teste { border-color: var(--pencil); color: var(--ink); }
  .uso { display: flex; flex-wrap: wrap; gap: 8px 32px; margin: 10px 0 0; }
  .uso dt { font-size: 12px; color: var(--muted); }
  .uso dd { margin: 0; font-weight: 600; }
  .bloco { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line); max-width: 960px; }
  .sub { margin: 0 0 8px; font-size: 17px; }
  .tabela { border-collapse: collapse; width: 100%; max-width: 720px; font-size: 14px; }
  .tabela th, .tabela td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--line); }
  .tabela thead th { font-size: 12px; color: var(--muted); font-weight: 600; }
  .tabela tr.atual { background: var(--surface2); }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 10px 0 0; }
  .erro { border-color: var(--danger); color: var(--danger); }
  .atencao { border-color: var(--pencil); }
  .assinar { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  @media (max-width: 640px) { .tabela { font-size: 13px; } .tabela th, .tabela td { padding: 6px 4px; } }
</style>
