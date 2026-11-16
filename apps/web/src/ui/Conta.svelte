<script lang="ts">
  import { onMount } from "svelte";
  import { nomePapel } from "../lib/sessao";
  import type { Conta } from "../lib/conta.svelte";

  let { conta, avisar }: { conta: Conta; avisar: (msg: string) => void } = $props();

  let menu: HTMLDetailsElement | undefined = $state();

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

{#if conta.estado === "carregando"}
  <span class="conta" aria-hidden="true"></span>
{:else if conta.estado === null}
  <span class="conta off" title="Sem conexão com o servidor: seus projetos ficam neste navegador">Offline</span>
{:else if !sessao}
  <button class="btn pri" type="button" onclick={() => conta.entrar()}>Entrar</button>
{:else}
  <details class="conta menu" bind:this={menu}>
    <summary class="btn ghost" aria-label={`Conta de ${nome}`}><span class="av" aria-hidden="true">{iniciais}</span>{nome}</summary>
    <div class="pop" role="group" aria-label="Conta">
      <p><b>{nome}</b>{#if sessao.usuario?.email && sessao.usuario.email !== nome}<small>{sessao.usuario.email}</small>{/if}</p>
      {#if sessao.papeis?.length}<p class="papeis">{sessao.papeis.map(nomePapel).join(" · ")}</p>{/if}
      <button class="btn sm" type="button" onclick={() => { menu!.open = false; void conta.sair(); }}>Sair</button>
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
