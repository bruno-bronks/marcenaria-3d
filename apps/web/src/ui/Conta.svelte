<script lang="ts">
  import { onMount } from "svelte";
  import type { Conta } from "../lib/conta.svelte";
  import { faixa } from "../lib/faixa.svelte";
  import Icone from "./Icone.svelte";
  import ItensConta from "./ItensConta.svelte";
  import Suspenso from "./Suspenso.svelte";

  let { conta, avisar, tema, aoTrocarTema, sessaoExpirada = false }: {
    conta: Conta; avisar: (msg: string) => void; tema?: "light" | "dark"; aoTrocarTema?: () => void;
    /** A nuvem pediu novo login: "Entrar" volta à barra (no celular, a situação da nuvem é só texto). */
    sessaoExpirada?: boolean;
  } = $props();

  onMount(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("login") === "recusado") {
      avisar("Seu usuário não tem acesso ao Esquadro. Fale com o dono da conta.");
      params.delete("login");
      history.replaceState(null, "", location.pathname + (params.size ? `?${params}` : "") + location.hash);
    }
    // Se o servidor não responder agora (ex.: 502 passageiro num deploy), a conta tenta de novo sozinha.
    let desmontado = false, parar = () => {};
    void conta.carregar().then(() => { if (!desmontado) parar = conta.vigiar(); });
    return () => { desmontado = true; parar(); };
  });

  const sessao = $derived(conta.estado !== "carregando" && conta.estado?.autenticado ? conta.estado : null);
  const nome = $derived(sessao ? (sessao.usuario?.nome || sessao.usuario?.email || "Conta") : "");
  const iniciais = $derived(nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?");
</script>

<!-- Na faixa ampla, a conta tem menu próprio; nas outras, os mesmos itens ficam na gaveta do botão Menu (BarraTopo). -->
{#if conta.estado !== "carregando"}
  {#if conta.estado === null}
    <span class="off" title="Sem conexão com o servidor: seus projetos ficam neste navegador">Offline</span>
  {:else if !sessao}
    {#if faixa.ampla}<a class="btn criar" href="/cadastro">Criar conta</a>{/if}
    <button class="btn pri entrar" type="button" onclick={() => conta.entrar()}>Entrar</button>
  {:else if sessaoExpirada}
    <button class="btn pri entrar" type="button" onclick={() => conta.entrar()}>Entrar</button>
  {/if}
  {#if faixa.ampla}
    <Suspenso id="menu-conta" nomeAcessivel={sessao ? `Conta de ${nome}` : "Ajuda e tema"} soIcone={!sessao} classe="ghost">
      {#snippet botao()}
        {#if sessao}<span class="av" aria-hidden="true">{iniciais}</span><span class="sr">Conta de</span>{" "}<span class="nome">{nome}</span>{:else}<Icone nome="mais" />{/if}
      {/snippet}
      {#snippet itens(escolher)}<ItensConta {conta} {tema} {aoTrocarTema} {escolher} />{/snippet}
    </Suspenso>
  {/if}
{/if}

<style>
  .off { flex: none; font-size: 12px; color: var(--muted); border: 1px dashed var(--muted); border-radius: 999px; padding: 2px 10px; }
  .entrar, .criar { flex: none; min-height: 38px; }
  .criar { color: inherit; text-decoration: none; }
  .av { display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--pencil); color: var(--pencil-ink); font-size: 11px; font-weight: 700; }
  .nome { max-width: 130px; overflow: hidden; text-overflow: ellipsis; }
</style>
