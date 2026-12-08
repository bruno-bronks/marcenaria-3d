<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { TIPOS_MODULO } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import type { Conta } from "../lib/conta.svelte";
  import {
    DESCRICAO_MAX, DESCRICAO_MIN, ROTULO_ETAPA, ambienteMudou, dataRenovacao, dicaIndisponivel, estadoIa, gerarLayout,
    papeisDaConta, podeGerarComIa, podePerguntarComIa, sobreposicoes, type EstadoIa, type ProgressoIa, type PropostaLayout,
  } from "../lib/ia";
  import { rolavel } from "../lib/rolavel";
  import { brl, medidas, n1 } from "../lib/formato";
  import PainelRevisaoIa from "./PainelRevisaoIa.svelte";
  import PainelPerguntar from "./PainelPerguntar.svelte";
  import PainelFichas from "./PainelFichas.svelte";
  import PainelRascunhoFotos from "./PainelRascunhoFotos.svelte";

  let { editor, conta, avisar, f }: { editor: Editor; conta?: Conta; avisar?: (m: string) => void; f?: typeof fetch } = $props();

  type Fase = "form" | "gerando" | "proposta" | "aplicada";
  let fase = $state<Fase>("form");
  let estado = $state<EstadoIa | null | "carregando">("carregando");
  let descricao = $state("");
  let progresso = $state<ProgressoIa | null>(null);
  let proposta = $state.raw<PropostaLayout | null>(null);
  let erro = $state<string | null>(null);
  let info = $state<string | null>(null);
  let aplicados = $state({ n: 0, passos: 0 });
  let controle: AbortController | undefined;
  let campo = $state<HTMLTextAreaElement>();
  let titulo = $state<HTMLElement>();
  let revisando = $state(false);   // revisão pela IA em andamento (PainelRevisaoIa): não gera ao mesmo tempo
  let rascunhando = $state(false); // rascunho por fotos (F5.7) preparando imagens ou em andamento: idem

  const estadoConta = $derived(conta?.estado ?? null);
  const papeis = $derived(papeisDaConta(estadoConta));
  const podeUsar = $derived(!!conta && conta.autenticado && podeGerarComIa(papeis));
  // Perguntar (F5.3) também é da produção; o estado da IA vale para as duas ações.
  const podePerguntar = $derived(!!conta && conta.autenticado && podePerguntarComIa(papeis));
  const creditos = $derived(estado !== "carregando" && estado ? estado.creditos : null);
  const tamanho = $derived(descricao.trim().length);
  const podeGerar = $derived(fase === "form" && !revisando && !rascunhando && tamanho >= DESCRICAO_MIN && descricao.length <= DESCRICAO_MAX);
  const ambienteIgual = $derived(!proposta || !ambienteMudou(proposta.ambiente, editor.projeto.room));
  const colisoes = $derived(proposta ? sobreposicoes(proposta.modulos, editor.projeto.modules) : []);
  const colisoesExistentes = $derived(colisoes.filter((c) => c.existente));
  const colisoesInternas = $derived(colisoes.filter((c) => !c.existente));
  const valida = $derived(!proposta || proposta.validacao.valido);
  // "Desfazer tudo" só vale enquanto nada mais mudou no projeto depois de aplicar a proposta.
  const podeDesfazerTudo = $derived(fase === "aplicada" && editor.historico.passado.length === aplicados.passos);

  async function carregarEstado() {
    estado = await estadoIa(f);   // sem voltar a "carregando": a proposta na tela não pode sumir quando o saldo é relido
  }
  $effect(() => { if (podeUsar || podePerguntar) untrack(() => void carregarEstado()); });
  onDestroy(() => controle?.abort());

  const num = (v: number) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(v);

  async function gerar() {
    if (!podeGerar) return;
    erro = null; info = null; proposta = null; progresso = null;
    controle = new AbortController();
    fase = "gerando";
    const r = await gerarLayout(
      { descricao, ambiente: $state.snapshot(editor.projeto.room), modulosAtuais: $state.snapshot(editor.projeto.modules) },
      { signal: controle.signal, renovaEm: creditos?.renovaEm, f, onProgresso: (p) => (progresso = p) },
    );
    controle = undefined;
    if (r.ok) {
      proposta = r.proposta; fase = "proposta";
      await tick(); titulo?.focus();
    } else {
      fase = "form";
      if (r.cancelado) info = r.mensagem; else erro = r.mensagem;
      await tick(); campo?.focus();
    }
    void carregarEstado();   // o saldo mudou (débito ou estorno) e a disponibilidade pode ter mudado
  }

  function cancelar() { controle?.abort(); }

  async function descartar() {
    proposta = null; fase = "form"; erro = null; info = "Proposta descartada. Nada foi alterado no projeto.";
    await tick(); campo?.focus();
  }

  function aplicar() {
    if (!proposta || !valida) return;
    const r = editor.aplicarPropostos(proposta.modulos);
    if (!r.ok) { erro = r.erro; return; }
    aplicados = { n: r.adicionados, passos: editor.historico.passado.length };
    const msg = `${r.adicionados} ${r.adicionados === 1 ? "módulo adicionado" : "módulos adicionados"} pela IA. Ctrl+Z desfaz um por vez.`;
    avisar?.(msg);
    info = msg; erro = null; proposta = null; fase = "aplicada";
  }

  function desfazerTudo() {
    editor.desfazerUltimos(aplicados.n);
    info = "A proposta da IA foi desfeita. O projeto voltou ao que era antes."; fase = "form";
  }

  async function outra() {
    info = null; fase = "form"; descricao = "";
    await tick(); campo?.focus();
  }

  /** Atalhos das faixas compacta e média, onde os cinco recursos ficam um embaixo do outro. */
  function irAte(id: string) {
    const alvo = document.getElementById(id);
    if (!alvo) return;
    alvo.tabIndex = -1;
    alvo.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    alvo.focus({ preventScroll: true });
  }

  const posicao = (m: PropostaLayout["modulos"][number]) => `x ${m.x} · z ${m.z}${m.y != null ? ` · y ${m.y}` : ""} mm${m.rot ? ` · ${m.rot}°` : ""}`;
</script>

<nav class="atalhos" aria-label="Recursos do assistente">
  {#each [["ia-titulo", "Gerar"], ["rf-titulo", "Fotos"], ["rev-titulo", "Revisar"], ["perg-titulo", "Perguntar"], ["fichas-titulo", "Fichas"]] as [id, r] (id)}
    {#if (id !== "rf-titulo" && id !== "rev-titulo") || (podeUsar && estado !== "carregando" && (id === "rf-titulo" || estado?.disponivel))}<button class="chip" type="button" onclick={() => irAte(id!)}>{r}</button>{/if}
  {/each}
</nav>
<div class="ia-grade">
<div class="coluna">
<section class="ia" aria-labelledby="ia-titulo">
  <h3 id="ia-titulo">Gerar com IA</h3>

  {#if !conta}
    <p class="hint">Entre na sua conta para usar o assistente de IA.</p>
  {:else if estadoConta === "carregando"}
    <p class="hint">Verificando sua conta…</p>
  {:else if estadoConta === null}
    <p class="hint" data-testid="ia-dica">Assistente de IA indisponível sem conexão com o servidor. O restante do editor segue funcionando.</p>
  {:else if !conta.autenticado}
    <p class="hint" data-testid="ia-dica">O assistente de IA gera uma proposta de layout a partir da sua descrição. Entre na sua conta para usar.</p>
    <button class="btn pri" type="button" onclick={() => conta.entrar()}>Entrar</button>
  {:else if !podeUsar}
    <p class="hint">Gerar e revisar projetos com IA é do dono e dos projetistas da empresa.</p>
  {:else if estado === "carregando"}
    <p class="hint">Verificando o assistente de IA…</p>
  {:else if (estado === null || !estado.disponivel) && fase === "form" && !proposta}
    <p class="hint" data-testid="ia-dica">{estado ? dicaIndisponivel(estado) : "Assistente indisponível no momento. O restante do editor segue funcionando normalmente."}</p>
  {:else}
    <p class="hint">
      Descreva o ambiente e os móveis. O assistente <b>propõe</b> um layout, que passa pela validação de engenharia antes de aparecer aqui.
      Nada muda no projeto até você clicar em "Aplicar".
    </p>
    {#if creditos}
      <p class="creditos" data-testid="ia-creditos">
        Consultas de IA neste mês: <b>{num(creditos.restantes)}</b> restantes de {num(creditos.limite)}.
        Cada geração usa 1 consulta; se falhar, a consulta volta.{#if dataRenovacao(creditos.renovaEm)}{" "}Renovam em {dataRenovacao(creditos.renovaEm)}.{/if}
      </p>
    {/if}

    {#if fase === "form" || fase === "gerando"}
      <form class="form" onsubmit={(e) => { e.preventDefault(); void gerar(); }} aria-busy={fase === "gerando"}>
        <label class="lab" for="ia-descricao">Descrição do ambiente</label>
        <textarea id="ia-descricao" class="inp" rows="5" maxlength={DESCRICAO_MAX} bind:this={campo} bind:value={descricao} disabled={fase === "gerando"}
          aria-describedby="ia-contador" placeholder="Ex.: cozinha em L, pia de 1,20 m embaixo da janela, torre quente com forno e aéreos em cima"></textarea>
        <p class="contador hint" id="ia-contador">{descricao.length.toLocaleString("pt-BR")} / {DESCRICAO_MAX.toLocaleString("pt-BR")}{#if tamanho < DESCRICAO_MIN}{" "}· escreva pelo menos {DESCRICAO_MIN} caracteres{/if}</p>
        <div class="acoes">
          {#if fase === "form"}
            <button class="btn pri" type="submit" disabled={!podeGerar}>Gerar proposta</button>
          {:else}
            <button class="btn" type="button" onclick={cancelar}>Cancelar</button>
          {/if}
        </div>
      </form>
      <p class="progresso" role="status" aria-live="polite" data-testid="ia-progresso">
        {#if fase === "gerando"}{progresso ? `${ROTULO_ETAPA[progresso.etapa]}${progresso.tentativa > 1 ? ` (tentativa ${progresso.tentativa})` : ""}…` : "Enviando o pedido…"}{/if}
      </p>
    {/if}

    {#if proposta}
      {@const p = proposta}
      <div class="proposta" data-testid="ia-proposta">
        <h4 id="ia-proposta-titulo" tabindex="-1" bind:this={titulo}>Proposta do assistente</h4>
        {#if p.observacoes}<p class="obs">{p.observacoes}</p>{/if}

        <dl class="resumo" aria-label="Resumo da proposta">
          <div><dt>Módulos</dt><dd>{p.validacao.resumo.modulos}</dd></div>
          <div><dt>Peças</dt><dd>{p.validacao.resumo.pecas}</dd></div>
          <div><dt>Chapas</dt><dd>{p.validacao.resumo.chapas}</dd></div>
          <div><dt>Valor estimado</dt><dd data-testid="ia-valor">{brl(p.validacao.resumo.totalCentavos / 100)}</dd></div>
        </dl>
        <p class="hint">O valor é só desta proposta, com os materiais e as ferragens padrão. Ao aplicar, o orçamento do projeto é recalculado com o catálogo da empresa.</p>

        {#if p.avisos.length}
          <div class="msg aviso" role="note" aria-label="Avisos do assistente">
            <b>Avisos</b>
            <ul>{#each p.avisos as a (a)}<li>{a}</li>{/each}</ul>
          </div>
        {/if}
        {#if !valida}
          <div class="msg erro" role="alert">
            <b>A proposta tem problemas de engenharia e não pode ser aplicada.</b>
            <ul>{#each p.validacao.violacoes as v (v.codigo + v.mensagem + v.modulo)}<li>{v.mensagem}</li>{/each}</ul>
          </div>
        {/if}

        <h4 class="diff-titulo">O que muda no projeto</h4>
        <p class="hint" data-testid="ia-diff-resumo">
          Serão <b>adicionados {p.modulos.length} {p.modulos.length === 1 ? "módulo" : "módulos"}</b> aos {editor.projeto.modules.length} que o projeto já tem.
          Nenhum módulo existente é alterado ou removido.
        </p>
        {#if !ambienteIgual}
          <p class="msg aviso" role="note">A proposta considerou um ambiente de {p.ambiente.w}×{p.ambiente.d}×{p.ambiente.h} mm; o do projeto é {editor.projeto.room.w}×{editor.projeto.room.d}×{editor.projeto.room.h} mm e <b>não será alterado</b>. Confira a posição dos módulos.</p>
        {/if}
        {#if colisoesExistentes.length}
          <div class="msg aviso" role="alert" data-testid="ia-sobreposicao">
            <b>Atenção: há sobreposição com módulos que já estão no projeto.</b>
            <ul>{#each colisoesExistentes as c (c.proposto + c.com)}<li>"{c.proposto}" ocupa o mesmo espaço de "{c.com}".</li>{/each}</ul>
          </div>
        {/if}
        {#if colisoesInternas.length}
          <div class="msg aviso" role="note">
            <b>Módulos da proposta que se encostam no mesmo espaço:</b>
            <ul>{#each colisoesInternas as c (c.proposto + c.com)}<li>"{c.proposto}" e "{c.com}".</li>{/each}</ul>
          </div>
        {/if}

        <div class="rolavel" use:rolavel={"Módulos propostos"}>
          <table aria-label="Módulos propostos">
            <thead><tr><th scope="col">Tipo</th><th scope="col">Nome</th><th scope="col">Medidas (L×A×P, mm)</th><th scope="col">Posição</th></tr></thead>
            <tbody>
              {#each p.modulos as m, i (i)}
                <tr data-testid="ia-modulo">
                  <td><span class="mais" aria-hidden="true">+</span> {TIPOS_MODULO[m.type].nome}</td>
                  <td>{m.nome}</td>
                  <td class="num">{medidas(m.w, m.h, m.d)}</td>
                  <td>{posicao(m)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <p class="hint">Gerada pelo modelo {p.modelo}.</p>

        <div class="acoes">
          <button class="btn pri" type="button" disabled={!valida} onclick={aplicar}>Aplicar</button>
          <button class="btn" type="button" onclick={descartar}>Descartar</button>
        </div>
      </div>
    {/if}

    {#if fase === "aplicada"}
      <div class="acoes">
        {#if podeDesfazerTudo}<button class="btn" type="button" onclick={desfazerTudo}>Desfazer tudo</button>{/if}
        <button class="btn" type="button" onclick={outra}>Gerar outra proposta</button>
      </div>
    {/if}
  {/if}
  {#if podeUsar}
    {#if erro}<p class="msg erro" role="alert" data-testid="ia-erro">{erro}</p>{/if}
    {#if info}<p class="msg" role="status" data-testid="ia-info">{info}</p>{/if}
  {/if}
</section>
  {#if podeUsar && estado !== "carregando"}
      <!-- F5.7: rascunho por fotos e vídeo, ao lado do "Gerar com IA" (dono e projetista; R12: desabilitado sem IA). -->
      <PainelRascunhoFotos {editor} {creditos} disponivel={!!estado?.disponivel} bloqueado={fase === "gerando" || revisando} bind:ocupado={rascunhando} aoTerminar={() => void carregarEstado()} {avisar} {f} />
  {/if}
</div>
<div class="coluna">
  {#if podeUsar && estado !== "carregando"}
      <PainelRevisaoIa {editor} {creditos} disponivel={!!estado?.disponivel} bloqueado={fase === "gerando" || rascunhando} bind:ocupado={revisando} aoTerminar={() => void carregarEstado()} {f} />
  {/if}
  <!-- F5.3: perguntar às fontes (precisa da IA) e as fichas técnicas (só do projeto-svc: funcionam com a IA fora do ar, R12). -->
  <PainelPerguntar {conta} {estado} aoTerminar={() => void carregarEstado()} {f} />
  <PainelFichas {conta} {f} />
</div>
</div>

<style>
  .ia-grade, .coluna { display: grid; gap: 16px; min-width: 0; align-content: start; }
  .ia-grade { grid-template-columns: minmax(0, 1fr); }
  .coluna { grid-template-columns: minmax(0, 1fr); }
  .atalhos { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  @media (min-width: 1200px) { .ia-grade { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; } .coluna { gap: 20px; } .atalhos { display: none; } }
  .ia { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 18px; border: 1px solid var(--line); border-radius: 8px; }
  .ia > .btn { justify-self: start; }
  h3 { margin: 0; }
  h4 { margin: 0; font-size: 17px; }
  h4:focus { outline: none; }
  .form { display: grid; gap: 6px; }
  textarea { width: 100%; min-height: 110px; resize: vertical; box-sizing: border-box; font: inherit; }
  .contador { margin: 0; }
  .creditos { margin: 0; font-size: 13px; color: var(--muted); }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .progresso { margin: 0; min-height: 1.4em; font-size: 14px; }
  .proposta { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
  .obs { margin: 0; white-space: pre-wrap; }
  .resumo { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; margin: 0; }
  .resumo div { padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; }
  .resumo dt { font-size: 12px; color: var(--muted); }
  .resumo dd { margin: 0; font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .diff-titulo { margin-top: 4px; }
  .rolavel { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  th { color: var(--muted); font-weight: 600; font-size: 12px; }
  td.num { font-variant-numeric: tabular-nums; }
  .mais { color: var(--ok); font-weight: 700; }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 0; }
  .msg ul { margin: 4px 0 0; padding-left: 18px; }
  .aviso { border-color: var(--pencil); }
  .erro { border-color: var(--danger); color: var(--danger); }
  @media (max-width: 640px) { .acoes .btn { flex: 1 1 100%; justify-content: center; } }
</style>
