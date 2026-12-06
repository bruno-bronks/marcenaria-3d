<script lang="ts">
  // "Perguntar" (F5.3, SPEC-006 R20; Z40): a resposta só vale com fontes. Cada marcador [n] do texto vira um chip que leva à fonte
  // na lista abaixo. O texto do modelo é SEMPRE escrito como texto (nunca {@html}); o painel não altera o projeto.
  import { onDestroy, tick } from "svelte";
  import type { Conta } from "../lib/conta.svelte";
  import { consultas, dataRenovacao, dicaIndisponivel, papeisDaConta, podePerguntarComIa, type CreditosIa, type EstadoIa } from "../lib/ia";
  import {
    CUSTO_PERGUNTA, NAO_ENCONTREI, PERGUNTA_MAX, PERGUNTA_MIN, ROTULO_ETAPA_PERGUNTA, ROTULO_TIPO_FONTE, dividirMarcadores, fontesOrdenadas,
    localDaFonte, perguntar, type ProgressoPergunta, type RespostaIa,
  } from "../lib/perguntar";

  let { conta, estado, aoTerminar, f }: {
    conta?: Conta;
    /** Estado da IA lido por quem monta o painel (PainelIa): `null` = sem resposta do servidor de IA. */
    estado: EstadoIa | null | "carregando";
    /** Chamado ao fim de cada pergunta (com sucesso, erro ou cancelamento): o saldo pode ter mudado. */
    aoTerminar?: () => void;
    f?: typeof fetch;
  } = $props();

  let texto = $state("");
  let perguntando = $state(false);
  let progresso = $state<ProgressoPergunta | null>(null);
  let resposta = $state.raw<RespostaIa | null>(null);
  let erro = $state<string | null>(null);
  let info = $state<string | null>(null);
  let destacada = $state<number | null>(null);
  let controle: AbortController | undefined;
  let campo = $state<HTMLTextAreaElement>();
  let titulo = $state<HTMLElement>();

  const papeis = $derived(papeisDaConta(conta?.estado ?? null));
  const autenticado = $derived(!!conta && conta.autenticado);
  const permitido = $derived(podePerguntarComIa(papeis));
  const pronto = $derived(estado !== "carregando");
  const disponivel = $derived(estado !== "carregando" && !!estado?.disponivel);
  const creditos = $derived<CreditosIa | null>(estado !== "carregando" && estado ? estado.creditos : null);
  const semCreditos = $derived(!!creditos && creditos.restantes + 1e-9 < CUSTO_PERGUNTA);
  const tamanho = $derived(texto.trim().length);
  const podePerguntar = $derived(disponivel && !perguntando && !semCreditos && tamanho >= PERGUNTA_MIN && texto.length <= PERGUNTA_MAX);
  const num = (v: number) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(v);

  onDestroy(() => controle?.abort());

  async function enviar() {
    if (!podePerguntar) return;
    erro = null; info = null; resposta = null; progresso = null; destacada = null;
    controle = new AbortController();
    perguntando = true;
    const r = await perguntar(texto, { signal: controle.signal, renovaEm: creditos?.renovaEm, f, onProgresso: (p) => (progresso = p) });
    controle = undefined;
    perguntando = false;
    if (r.ok) {
      resposta = r.resposta;
      await tick(); titulo?.focus();
    } else {
      if (r.cancelado) info = r.mensagem; else erro = r.mensagem;
      await tick(); campo?.focus();
    }
    aoTerminar?.();
  }

  function cancelar() { controle?.abort(); }

  async function irParaFonte(n: number) {
    destacada = n;
    await tick();
    const li = document.getElementById(`perg-fonte-${n}`);
    li?.focus();
    li?.scrollIntoView?.({ block: "nearest" });
  }

  const fontes = $derived(resposta ? fontesOrdenadas(resposta.citacoes) : []);
  const segmentos = $derived(resposta?.encontrou ? dividirMarcadores(resposta.texto, resposta.citacoes) : []);
  const tituloDe = (n: number) => resposta?.citacoes.find((c) => c.n === n)?.titulo ?? "";
</script>

<section class="perg" aria-labelledby="perg-titulo" data-testid="perguntar">
  <h3 id="perg-titulo">Perguntar</h3>

  {#if !conta || !autenticado}
    <p class="hint" data-testid="perg-dica">Entre na sua conta para perguntar ao assistente. Ele responde só com as fichas técnicas da empresa, as boas práticas e o catálogo.</p>
  {:else if !permitido}
    <p class="hint" data-testid="perg-dica">Perguntar ao assistente é do dono, dos projetistas e da produção.</p>
  {:else if !pronto}
    <p class="hint">Verificando o assistente de IA…</p>
  {:else}
    <p class="hint">
      O assistente responde <b>só com as fontes</b>: as fichas técnicas da empresa, as boas práticas do Esquadro e o catálogo.
      Cada afirmação traz um marcador <b>[n]</b> que leva à fonte. Se não achar nada, ele diz que não encontrou.
    </p>
    {#if creditos}
      <p class="creditos" data-testid="perg-creditos">
        Cada pergunta usa <b>{consultas(CUSTO_PERGUNTA)}</b>; se falhar, a consulta volta. Restam <b>{num(creditos.restantes)}</b> de {num(creditos.limite)} neste mês.{#if dataRenovacao(creditos.renovaEm)} Renovam em {dataRenovacao(creditos.renovaEm)}.{/if}
      </p>
    {/if}

    <form class="form" onsubmit={(e) => { e.preventDefault(); void enviar(); }} aria-busy={perguntando}>
      <label class="lab" for="perg-campo">Sua pergunta</label>
      <textarea id="perg-campo" class="inp" rows="3" maxlength={PERGUNTA_MAX} bind:this={campo} bind:value={texto} disabled={perguntando || !disponivel}
        aria-describedby="perg-contador" placeholder="Ex.: qual a carga máxima da corrediça telescópica de 450 mm?"></textarea>
      <p class="contador hint" id="perg-contador">{texto.length.toLocaleString("pt-BR")} / {PERGUNTA_MAX.toLocaleString("pt-BR")}{#if tamanho < PERGUNTA_MIN} · escreva pelo menos {PERGUNTA_MIN} caracteres{/if}</p>
      <div class="acoes">
        {#if perguntando}
          <button class="btn" type="button" onclick={cancelar}>Cancelar pergunta</button>
        {:else}
          <button class="btn pri" type="submit" disabled={!podePerguntar}>Perguntar ({consultas(CUSTO_PERGUNTA)})</button>
        {/if}
      </div>
    </form>
    {#if !disponivel}
      <p class="hint" data-testid="perg-dica">{estado && estado !== "carregando" ? dicaIndisponivel(estado) : "Assistente indisponível no momento. O restante do editor segue funcionando normalmente."}</p>
    {:else if semCreditos}
      <p class="hint" data-testid="perg-dica">{creditos?.plano === null ? "Sem plano ativo: assine um plano para usar a IA." : "Sem consultas de IA neste mês."}</p>
    {/if}

    <p class="progresso" role="status" aria-live="polite" data-testid="perg-progresso">
      {#if perguntando}{progresso ? `${ROTULO_ETAPA_PERGUNTA[progresso.etapa]}…` : "Enviando a pergunta…"}{/if}
    </p>

    {#if resposta}
      {@const r = resposta}
      <div class="resposta" data-testid="perg-resposta">
        <h4 id="perg-resposta-titulo" tabindex="-1" bind:this={titulo}>Resposta</h4>
        {#if r.encontrou}
          <p class="texto" data-testid="perg-texto">{#each segmentos as s, i (i)}{#if s.tipo === "marcador"}<button type="button" class="chip" class:ativo={destacada === s.n} data-testid="perg-chip"
              aria-label="{s.texto} ver a fonte: {tituloDe(s.n)}" aria-pressed={destacada === s.n} onclick={() => irParaFonte(s.n)}>{s.texto}</button>{:else}{s.texto}{/if}{/each}</p>
          <h5 id="perg-fontes-titulo">Fontes</h5>
          <ol class="fontes" aria-labelledby="perg-fontes-titulo" data-testid="perg-fontes">
            {#each fontes as c (c.n)}
              <li id="perg-fonte-{c.n}" tabindex="-1" class:destacada={destacada === c.n} data-testid="perg-fonte" aria-current={destacada === c.n ? "true" : undefined}>
                <p class="topo">
                  <span class="num">[{c.n}]</span>
                  <span class="tipo tipo-{c.tipo}" data-testid="perg-fonte-tipo">{ROTULO_TIPO_FONTE[c.tipo]}</span>
                  <b class="tit">{c.titulo}</b>
                  {#if localDaFonte(c)}<span class="local">· {localDaFonte(c)}</span>{/if}
                </p>
                <p class="trecho">{c.trecho}</p>
              </li>
            {/each}
          </ol>
          <p class="hint" data-testid="perg-rodape">
            {#if r.execucaoId}Usou {consultas(CUSTO_PERGUNTA)}.{/if}{#if r.modelo} Respondido pelo modelo {r.modelo}, só com as fontes acima.{/if}
          </p>
        {:else}
          <p class="nao-achou" data-testid="perg-nao-encontrei">{NAO_ENCONTREI}</p>
          <p class="hint" data-testid="perg-rodape">
            {#if r.execucaoId === null}Nenhuma consulta usada.{:else}O assistente leu as fontes e elas não bastam para responder; a consulta desta pergunta foi usada.{/if}
            Tente perguntar de outro jeito ou envie a ficha técnica que tem a resposta.
          </p>
        {/if}
      </div>
    {/if}
  {/if}

  {#if erro}<p class="msg erro" role="alert" data-testid="perg-erro">{erro}</p>{/if}
  {#if info}<p class="msg" role="status" data-testid="perg-info">{info}</p>{/if}
</section>

<style>
  .perg { display: grid; gap: 10px; max-width: 960px; padding-top: 14px; border-top: 1px solid var(--line); }
  h3 { font-size: 15px; margin: 0; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  h4 { margin: 0; font-size: 17px; }
  h4:focus { outline: none; }
  h5 { margin: 4px 0 0; font-size: 14px; }
  .form { display: grid; gap: 6px; }
  textarea { width: 100%; min-height: 72px; resize: vertical; box-sizing: border-box; font: inherit; }
  .contador { margin: 0; }
  .creditos { margin: 0; font-size: 13px; color: var(--muted); }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .progresso { margin: 0; min-height: 1.4em; font-size: 14px; }
  .resposta { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
  .texto { margin: 0; white-space: pre-wrap; line-height: 1.6; }
  .chip { display: inline-block; margin: 0 1px; padding: 0 5px; min-width: 24px; min-height: 24px; border: 1px solid var(--line); border-radius: 4px; background: var(--surface2); color: inherit; font: inherit; font-size: 12px; font-weight: 700; cursor: pointer; vertical-align: baseline; }
  .chip:hover, .chip.ativo { border-color: var(--pencil); }
  .chip:focus-visible { outline: 2px solid var(--pencil); outline-offset: 2px; }
  .fontes { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .fontes li { border-left: 4px solid var(--line); background: var(--surface2); padding: 6px 10px; font-size: 13px; }
  .fontes li:focus { outline: none; }
  .fontes li:focus-visible, .fontes li.destacada { border-left-color: var(--pencil); outline: 2px solid var(--pencil); outline-offset: 0; }
  .fontes p { margin: 2px 0; }
  .topo { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .num { font-weight: 700; font-variant-numeric: tabular-nums; }
  .tipo { font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--line); }
  .local { color: var(--muted); }
  .trecho { color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; }
  .nao-achou { margin: 0; font-weight: 600; }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 0; }
  .erro { border-color: var(--danger); color: var(--danger); }
  @media (max-width: 640px) { .acoes .btn { flex: 1 1 100%; justify-content: center; } }
</style>
