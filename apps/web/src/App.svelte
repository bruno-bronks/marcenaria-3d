<script lang="ts">
  import { tick, untrack } from "svelte";
  import PainelProducao from "./ui/PainelProducao.svelte";
  import PainelEmpresa from "./ui/PainelEmpresa.svelte";
  import PainelEquipe from "./ui/PainelEquipe.svelte";
  import PainelPlano from "./ui/PainelPlano.svelte";
  import { MENSAGEM_CONFIRMACAO, criarAssinaturaApi, lerRetornoPagamento, textoDaExclusao, textoDaExpirada, textoDoAviso, urlSemRetorno, type Assinatura } from "./lib/assinatura";
  import { criarEmpresaSessao, type EmpresaSessao } from "./lib/empresa-sessao.svelte";
  import type { Editor } from "./lib/editor.svelte";
  import BarraTopo from "./ui/BarraTopo.svelte";
  import type { Conta } from "./lib/conta.svelte";
  import type { Sincronizador } from "./lib/sincronizador.svelte";
  import type { CatalogoNuvem } from "./lib/catalogo-nuvem";
  import type { CompatibilidadeApi } from "./lib/compatibilidade";
  import type { EstadoSessao } from "./lib/sessao";
  import Documentos from "./ui/Documentos.svelte";
  import Inspetor from "./ui/Inspetor.svelte";
  import Palco from "./ui/Palco.svelte";
  import PainelAmbiente from "./ui/PainelAmbiente.svelte";
  import PainelCatalogo from "./ui/PainelCatalogo.svelte";
  import PainelModulos from "./ui/PainelModulos.svelte";
  import FaixaMedidasEstimadas from "./ui/FaixaMedidasEstimadas.svelte";

  let { editor, conta, sync, catalogoNuvem, compatibilidadeApi, temaInicial, aoTrocarTema, empresa = criarEmpresaSessao(), assinaturaApi = criarAssinaturaApi() }: {
    editor: Editor; conta: Conta; sync: Sincronizador; catalogoNuvem?: CatalogoNuvem; compatibilidadeApi?: CompatibilidadeApi; temaInicial: "light" | "dark"; aoTrocarTema: (t: "light" | "dark") => void;
    /** Empresa da sessão (perfil e padrão comercial); injetável para os testes. */
    empresa?: EmpresaSessao;
    /** Plano da empresa (F3.5a): faixa de aviso para o dono e painel Plano; injetável para os testes. */
    assinaturaApi?: ReturnType<typeof criarAssinaturaApi>;
  } = $props();
  let tema = $state(untrack(() => temaInicial));   // só o valor inicial: depois o tema é do App
  let aba = $state<"mod" | "cat" | "amb">("mod");
  let aviso = $state<string | null>(null);
  let timerAviso: ReturnType<typeof setTimeout> | undefined;

  let producaoAberta = $state(false);
  let empresaAberta = $state(false);
  let equipeAberta = $state(false);
  let planoAberto = $state(false);
  let assinatura = $state<Assinatura | null>(null);
  // Conta que será apagada (R11a, F8.2) ou situação expirada (R9c): faixa fixa para todos os papéis; senão, o aviso de
  // cobrança (só vem para o dono). Na faixa da exclusão, só o dono tem botão (Assinar); os outros falam com o dono.
  const souDono = $derived(conta.estado !== "carregando" && !!conta.estado?.papeis?.includes("dono"));
  const exclusao = $derived(assinatura ? textoDaExclusao(assinatura, souDono) : null);
  const expirada = $derived(exclusao ?? (assinatura ? textoDaExpirada(assinatura, souDono) : null));
  const avisoPlano = $derived(expirada ?? (assinatura ? textoDoAviso(assinatura) : null));
  const botaoPlano = $derived(exclusao ? (souDono ? "Assinar" : null) : expirada && souDono ? "Assinar" : "Ver plano");

  /** Os painéis Produção e Empresa ficam abaixo dos Documentos: abre, rola até o painel e põe o foco lá. */
  async function irPara(id: string) {
    await tick();
    const alvo = document.getElementById(id);
    if (!alvo) return;
    const suave = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    alvo.scrollIntoView({ behavior: suave ? "smooth" : "auto", block: "start" });
    alvo.focus({ preventScroll: true });
  }
  function abrirProducao() { producaoAberta = true; return irPara("producao"); }
  function abrirEmpresa() { empresaAberta = true; return irPara("empresa"); }
  function abrirEquipe() { equipeAberta = true; return irPara("equipe"); }
  function abrirPlano() { planoAberto = true; return irPara("plano"); }
  async function carregarAssinatura() { const r = await assinaturaApi.obter(); assinatura = r.ok ? r.assinatura : null; }
  // Volta do Checkout da InfinitePay (R10): confirma no servidor com os dados do retorno e limpa a barra de endereço.
  const retorno = lerRetornoPagamento(location.search);
  if (location.search.includes("retorno=pagamento")) history.replaceState(history.state, "", urlSemRetorno(location.href));
  async function confirmarRetorno() {
    if (!retorno) return;
    const r = await assinaturaApi.confirmar(retorno);
    avisar(r.ok ? MENSAGEM_CONFIRMACAO[r.resultado] : r.mensagem);
    await carregarAssinatura();
    if (r.ok && r.resultado === "creditada") abrirPlano();
  }
  // Empresa da sessão: lida ao entrar (o padrão comercial vale para projetos novos); descartada ao sair.
  $effect(() => {
    const e = conta.estado;
    if (e === "carregando") return;
    untrack(() => {
      if (e?.autenticado) { void empresa.carregar(); if (retorno) void confirmarRetorno(); else void carregarAssinatura(); }
      else if (e) { empresa.limpar(); empresaAberta = false; equipeAberta = false; planoAberto = false; assinatura = null; }
    });
  });
  function avisar(msg: string) { aviso = msg; clearTimeout(timerAviso); timerAviso = setTimeout(() => (aviso = null), 2600); }
  function trocarTema() { tema = tema === "dark" ? "light" : "dark"; aoTrocarTema(tema); }
  $effect(() => { document.documentElement.dataset.theme = tema; });
  $effect(() => { if (editor.ultimoErro) avisar(editor.ultimoErro); });
  // Catálogo da empresa (F2.4): cópia local primeiro (preços certos na hora), depois a nuvem. O mapa de compatibilidade
  // (F5.4) é pedido junto, em paralelo; sem login ou sem rede não há arestas (a revisão segue só com as regras de sempre).
  async function carregarCatalogo(e: EstadoSessao | null) {
    if (!catalogoNuvem) return;
    if (e === null) { editor.definirCompatibilidade([]); const c = await catalogoNuvem.ultimaCopia(); if (c) editor.definirCatalogoEmpresa(c); return; }   // offline
    if (!e.autenticado || !e.organizacao) { editor.definirCompatibilidade([]); editor.definirCatalogoEmpresa([]); return; }                             // demonstração
    const arestas = compatibilidadeApi?.listar();
    const cache = await catalogoNuvem.emCache(e.organizacao);
    if (cache) editor.definirCatalogoEmpresa(cache);
    const r = await catalogoNuvem.carregar(e.organizacao);
    if (Array.isArray(r)) editor.definirCatalogoEmpresa(r);
    const lista = await arestas;
    if (lista?.ok) editor.definirCompatibilidade(lista.arestas, lista.limite);
  }
  $effect(() => { const e = conta.estado; if (e !== "carregando") untrack(() => void carregarCatalogo(e)); });
  // Sincroniza ao entrar/sair e ao trocar de projeto
  $effect(() => { void conta.autenticado; void editor.projeto.id; untrack(() => sync.agendar(0)); });
  $effect(() => {
    const ouvir = (e: Event) => avisar((e as CustomEvent<string>).detail);
    addEventListener("esquadro:aviso", ouvir);
    return () => removeEventListener("esquadro:aviso", ouvir);
  });

  function atalhos(e: KeyboardEvent) {
    const alvo = e.target as HTMLElement;
    if (alvo.closest("input, select, textarea")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) editor.refazer(); else editor.desfazer(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); editor.refazer(); }
    else if ((e.key === "Delete") && editor.selecao.moduloId) editor.removerModulo(editor.selecao.moduloId);
    else if (e.key === "Escape") editor.selecionar(null);
  }
</script>

<svelte:window onkeydown={atalhos} />

<BarraTopo {editor} {tema} aoTrocarTema={trocarTema} {avisar} {conta} {sync} aoAbrirProducao={abrirProducao} aoAbrirEmpresa={abrirEmpresa} aoAbrirEquipe={abrirEquipe} aoAbrirPlano={abrirPlano} {empresa} {assinaturaApi} />
{#if avisoPlano}<div class="faixa-plano" class:expirada={!!expirada} class:exclusao={!!exclusao} role="status"><span>{avisoPlano}</span>{#if botaoPlano} <button class="btn sm" class:pri={!!expirada && souDono} type="button" onclick={abrirPlano}>{botaoPlano}</button>{/if}</div>{/if}
<FaixaMedidasEstimadas {editor} {conta} {avisar} />
<main class="ws">
  <aside class="panel left" aria-label="Montagem do projeto">
    <div class="ptabs" role="tablist" aria-label="Painéis">
      {#each [["mod", "Módulos"], ["cat", "Catálogo"], ["amb", "Ambiente"]] as [id, r] (id)}
        <button type="button" role="tab" id="ptab-{id}" aria-controls="ppane-{id}" aria-selected={aba === id} onclick={() => (aba = id as typeof aba)}>{r}</button>
      {/each}
    </div>
    <div role="tabpanel" id="ppane-{aba}" aria-labelledby="ptab-{aba}">
      {#if aba === "mod"}<PainelModulos {editor} />{:else if aba === "cat"}<PainelCatalogo {editor} {conta} nuvem={catalogoNuvem} compatibilidade={compatibilidadeApi} {avisar} />{:else}<PainelAmbiente {editor} />{/if}
    </div>
  </aside>
  <Palco {editor} {tema} nomeEmpresa={empresa.atual?.perfil.nome ?? null} />
  <aside class="panel right" aria-label="Propriedades"><Inspetor {editor} /></aside>
</main>
<Documentos {editor} {conta} {sync} {avisar} {empresa} />
{#if producaoAberta && conta.autenticado}<PainelProducao {conta} {avisar} aoFechar={() => (producaoAberta = false)} />{/if}
{#if empresaAberta && conta.autenticado}<PainelEmpresa {conta} {empresa} {avisar} aoFechar={() => (empresaAberta = false)} />{/if}
{#if equipeAberta && conta.autenticado}<PainelEquipe {conta} {avisar} aoFechar={() => (equipeAberta = false)} />{/if}
{#if planoAberto && conta.autenticado}<PainelPlano {conta} api={assinaturaApi} aoFechar={() => (planoAberto = false)} aoCarregar={(a) => (assinatura = a)} />{/if}
<div class="toast" class:show={!!aviso} role="status" aria-live="polite">{aviso ?? ""}</div>

<style>
  .faixa-plano { display: flex; align-items: center; justify-content: center; gap: 10px; flex-wrap: wrap; padding: 6px 16px; font-size: 13px;
    background: var(--surface); border-bottom: 2px solid var(--pencil); color: var(--ink); }
  .faixa-plano.expirada { border-bottom-color: var(--danger); font-weight: 600; }
  /* R11a: a faixa da exclusão fica presa no topo enquanto a página rola. */
  .faixa-plano.exclusao { position: sticky; top: 0; z-index: 20; border-bottom-width: 3px; }
</style>
