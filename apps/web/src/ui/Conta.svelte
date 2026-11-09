<script lang="ts">
  import { onMount } from "svelte";
  import { criarServicoSessao, nomePapel, type EstadoSessao, type ServicoSessao } from "../lib/sessao";

  let { avisar, servico = criarServicoSessao() }: { avisar: (msg: string) => void; servico?: ServicoSessao } = $props();

  let estado = $state<EstadoSessao | null | "carregando">("carregando");
  let menu: HTMLDetailsElement | undefined = $state();

  onMount(async () => {
    const params = new URLSearchParams(location.search);
    if (params.get("login") === "recusado") {
      avisar("Seu usuário não tem acesso ao Esquadro. Fale com o dono da conta.");
      params.delete("login");
      history.replaceState(null, "", location.pathname + (params.size ? `?${params}` : "") + location.hash);
    }
    estado = await servico.obter();
  });

  const nome = $derived(estado && estado !== "carregando" && estado.autenticado ? (estado.usuario?.nome || estado.usuario?.email || "Conta") : "");
  const iniciais = $derived(nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?");
</script>

{#if estado === "carregando"}
  <span class="conta" aria-hidden="true"></span>
{:else if estado === null}
  <span class="conta off" title="Sem conexão com o servidor: seus projetos ficam neste navegador">Offline</span>
{:else if !estado.autenticado}
  <button class="btn pri" type="button" onclick={() => servico.entrar(location.pathname)}>Entrar</button>
{:else}
  <details class="conta menu" bind:this={menu}>
    <summary class="btn ghost" aria-label={`Conta de ${nome}`}><span class="av" aria-hidden="true">{iniciais}</span>{nome}</summary>
    <div class="pop" role="group" aria-label="Conta">
      <p><b>{nome}</b>{#if estado.usuario?.email && estado.usuario.email !== nome}<small>{estado.usuario.email}</small>{/if}</p>
      {#if estado.papeis?.length}<p class="papeis">{estado.papeis.map(nomePapel).join(" · ")}</p>{/if}
      <button class="btn sm" type="button" onclick={() => { menu!.open = false; void servico.sair(); }}>Sair</button>
    </div>
  </details>
{/if}

<style>
  .conta { display: inline-flex; align-items: center; min-width: 64px; }
  .off { font-size: 12px; color: var(--muted); border: 1px dashed var(--line); border-radius: 999px; padding: 2px 10px; }
  .menu { position: relative; }
  .menu summary { list-style: none; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .menu summary::-webkit-details-marker { display: none; }
  .av { display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--pencil); color: var(--ink); font-size: 11px; font-weight: 700; }
  .pop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; min-width: 220px; padding: 12px; display: grid; gap: 8px;
    background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: var(--shadow); }
  .pop p { margin: 0; display: grid; gap: 2px; }
  .pop small, .papeis { color: var(--muted); font-size: 12px; }
</style>
