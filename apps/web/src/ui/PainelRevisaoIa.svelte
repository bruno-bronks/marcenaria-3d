<script lang="ts">
  // "Revisar com IA" (F5.2, SPEC-006 R19): a IA lê o projeto por cima da revisão técnica grátis e acrescenta observações.
  // Nunca altera o projeto. Quem monta o painel (PainelIa) só o mostra para dono/projetista logados com a IA disponível.
  import { onDestroy, tick } from "svelte";
  import type { AchadoRevisao, Projeto } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { MAX_MODULOS, ROTULO_ETAPA_REVISAO, dataRenovacao, revisarProjetoIa, type CreditosIa, type ProgressoRevisao, type RevisaoIa } from "../lib/ia";
  import { mesclarAchados, resumoContagem } from "../lib/revisao";
  import ListaAchados from "./ListaAchados.svelte";

  let { editor, creditos = null, disponivel = true, bloqueado = false, ocupado = $bindable(false), aoTerminar, f }: {
    editor: Editor;
    creditos?: CreditosIa | null;
    /** A IA está disponível (plano, consultas e provedor). Indisponível: some a ação, mas um resultado ou erro já na tela continua visível. */
    disponivel?: boolean;
    /** Outra ação da IA (gerar) em andamento: não dispara uma segunda ao mesmo tempo. */
    bloqueado?: boolean;
    ocupado?: boolean;
    /** Chamado ao fim de cada pedido (com sucesso, erro ou cancelamento): o saldo pode ter mudado. */
    aoTerminar?: () => void;
    f?: typeof fetch;
  } = $props();

  interface Resultado { revisao: RevisaoIa; achados: AchadoRevisao[]; idsEnviados: string[]; projeto: Projeto }

  let revisando = $state(false);
  let progresso = $state<ProgressoRevisao | null>(null);
  let resultado = $state.raw<Resultado | null>(null);
  let erro = $state<string | null>(null);
  let info = $state<string | null>(null);
  let controle: AbortController | undefined;
  let titulo = $state<HTMLElement>();
  let botao = $state<HTMLButtonElement>();

  const nModulos = $derived(editor.projeto.modules.length);
  const semModulos = $derived(nModulos === 0);
  const modulosDemais = $derived(nModulos > MAX_MODULOS);
  const semCreditos = $derived(!!creditos && creditos.restantes < 1);
  const conteudo = $derived(revisando || !!resultado || !!erro || !!info);
  const podeRevisar = $derived(disponivel && !revisando && !bloqueado && !semModulos && !modulosDemais && !semCreditos);
  const desatualizada = $derived(!!resultado && resultado.projeto !== editor.projeto);
  const num = (v: number) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(v);

  $effect(() => { ocupado = revisando; });
  onDestroy(() => controle?.abort());

  async function revisar() {
    if (!podeRevisar) return;
    erro = null; info = null; resultado = null; progresso = null;
    // Os achados de regra de agora (Z39): ficam na lista final mesmo que a resposta da IA venha sem eles ou com outra severidade.
    const regras = (editor.resultado?.revisao ?? []).filter((a) => a.origem === "regra");
    const projeto = editor.projeto;
    const modulos = $state.snapshot(projeto.modules) as typeof projeto.modules;
    controle = new AbortController();
    revisando = true;
    const r = await revisarProjetoIa(
      { ambiente: $state.snapshot(projeto.room) as typeof projeto.room, modulos, settings: $state.snapshot(projeto.settings) as typeof projeto.settings },
      { signal: controle.signal, renovaEm: creditos?.renovaEm, f, onProgresso: (p) => (progresso = p) },
    );
    controle = undefined;
    revisando = false;
    if (r.ok) {
      resultado = { revisao: r.revisao, achados: mesclarAchados(regras, r.revisao.achados), idsEnviados: modulos.map((m) => m.id), projeto };
      await tick(); titulo?.focus();
    } else {
      if (r.cancelado) info = r.mensagem; else erro = r.mensagem;
      await tick(); botao?.focus();
    }
    aoTerminar?.();
  }

  function cancelar() { controle?.abort(); }

  async function fechar() {
    resultado = null; info = "Revisão fechada. Nada foi alterado no projeto.";
    await tick(); botao?.focus();
  }
</script>

{#if disponivel || conteudo}
<section class="ia" aria-labelledby="rev-titulo" data-testid="revisao-ia">
  <h3 id="rev-titulo">Revisar com IA</h3>
  {#if disponivel}
  <p class="hint">
    A revisão técnica gratuita (painel "Módulos") sempre aparece. A IA lê o projeto por cima dela e <b>acrescenta</b> observações e um resumo,
    sem remover nem rebaixar nenhum alerta das regras. A revisão não altera o projeto.
  </p>
  {#if creditos}
    <p class="creditos" data-testid="rev-creditos">
      Cada revisão usa <b>1 consulta</b>; se falhar, a consulta volta. Restam <b>{num(creditos.restantes)}</b> de {num(creditos.limite)} neste mês.{#if dataRenovacao(creditos.renovaEm)} Renovam em {dataRenovacao(creditos.renovaEm)}.{/if}
    </p>
  {/if}

  <div class="acoes">
    {#if revisando}
      <button class="btn" type="button" onclick={cancelar}>Cancelar revisão</button>
    {:else}
      <button class="btn pri" type="button" bind:this={botao} disabled={!podeRevisar} onclick={revisar}>Revisar com IA (1 consulta)</button>
    {/if}
  </div>
  {#if semModulos}<p class="hint" data-testid="rev-dica">Adicione ao menos um módulo ao projeto para poder revisá-lo.</p>
  {:else if modulosDemais}<p class="hint" data-testid="rev-dica">A revisão com IA aceita até {MAX_MODULOS} módulos; este projeto tem {nModulos}.</p>
  {:else if semCreditos}<p class="hint" data-testid="rev-dica">{creditos?.plano === null ? "Sem plano ativo: assine um plano para usar a IA." : "Sem consultas de IA neste mês."}</p>{/if}
  {/if}

  <p class="progresso" role="status" aria-live="polite" data-testid="rev-progresso">
    {#if revisando}{progresso ? `${ROTULO_ETAPA_REVISAO[progresso.etapa]}${progresso.tentativa > 1 ? ` (tentativa ${progresso.tentativa})` : ""}…` : "Enviando o projeto…"}{/if}
  </p>

  {#if resultado}
    {@const r = resultado}
    <div class="resultado" data-testid="rev-resultado">
      <h4 id="rev-resultado-titulo" tabindex="-1" bind:this={titulo}>Revisão da IA</h4>
      <p class="resumo" data-testid="rev-resumo">{r.revisao.resumo}</p>
      {#if desatualizada}
        <p class="msg aviso" role="note" data-testid="rev-desatualizada">O projeto mudou depois desta revisão. Os alertas abaixo valem para a versão que foi enviada.</p>
      {/if}
      {#if r.achados.length}
        <p class="hint" data-testid="rev-contagem">{resumoContagem(r.achados)}. O selo mostra se o alerta vem das regras de engenharia ou da IA.</p>
        <ListaAchados rotulo="Achados da revisão" achados={r.achados} modulos={editor.projeto.modules} idsEnviados={r.idsEnviados} mostrarOrigem aoSelecionar={(id) => editor.selecionar(id)} />
      {:else}
        <p class="ok" data-testid="rev-sem-achados"><span aria-hidden="true">✓</span> Nenhum alerta: nem as regras nem a IA encontraram problemas.</p>
      {/if}
      <p class="hint">Revisado pelo modelo {r.revisao.modelo}. O projeto não foi alterado.</p>
      <div class="acoes"><button class="btn" type="button" onclick={fechar}>Fechar revisão</button></div>
    </div>
  {/if}

  {#if erro}<p class="msg erro" role="alert" data-testid="rev-erro">{erro}</p>{/if}
  {#if info}<p class="msg" role="status" data-testid="rev-info">{info}</p>{/if}
</section>
{/if}

<style>
  .ia { display: grid; gap: 10px; max-width: 960px; padding-top: 14px; border-top: 1px solid var(--line); }
  h3 { font-size: 15px; margin: 0; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  h4 { margin: 0; font-size: 17px; }
  h4:focus { outline: none; }
  .creditos { margin: 0; font-size: 13px; color: var(--muted); }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .progresso { margin: 0; min-height: 1.4em; font-size: 14px; }
  .resultado { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
  .resumo { margin: 0; white-space: pre-wrap; }
  .ok { margin: 0; color: var(--ok); }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 0; }
  .aviso { border-color: var(--pencil); }
  .erro { border-color: var(--danger); color: var(--danger); }
  @media (max-width: 640px) { .acoes .btn { flex: 1 1 100%; justify-content: center; } }
</style>
