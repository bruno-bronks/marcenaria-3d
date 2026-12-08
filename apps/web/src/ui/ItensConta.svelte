<script lang="ts">
  // Grupo "conta" do menu (SPEC-009 R5): quem está conectado, Ajuda, tema e Sair. O mesmo conteúdo serve ao menu suspenso da
  // faixa ampla e à gaveta das outras.
  import { nomePapel } from "../lib/sessao";
  import type { Conta } from "../lib/conta.svelte";
  import { faixa } from "../lib/faixa.svelte";
  import Icone from "./Icone.svelte";

  let { conta, tema, aoTrocarTema, escolher }: { conta: Conta; tema?: "light" | "dark"; aoTrocarTema?: () => void; escolher: (acao?: () => unknown) => void } = $props();

  const sessao = $derived(conta.estado !== "carregando" && conta.estado?.autenticado ? conta.estado : null);
  const nome = $derived(sessao ? (sessao.usuario?.nome || sessao.usuario?.email || "Conta") : "");
</script>

{#if sessao}
  <div class="quem">
    <b>{nome}</b>
    {#if sessao.usuario?.email && sessao.usuario.email !== nome}<small>{sessao.usuario.email}</small>{/if}
    {#if sessao.papeis?.length}<small>{sessao.papeis.map(nomePapel).join(" · ")}</small>{/if}
  </div>
{:else if conta.demonstracao && !faixa.ampla}
  <a class="item-menu" href="/cadastro"><Icone nome="conta" />Criar conta</a>
{/if}
<a class="item-menu" href="/ajuda" target="_blank" rel="noopener" onclick={() => escolher()}><Icone nome="ajuda" />Ajuda <span class="sr">(abre em nova aba)</span></a>
{#if aoTrocarTema}
  <button class="item-menu" type="button" onclick={() => escolher(aoTrocarTema)}><Icone nome={tema === "dark" ? "sol" : "lua"} />{tema === "dark" ? "Usar tema claro" : "Usar tema escuro"}</button>
{/if}
{#if sessao}
  <button class="item-menu" type="button" onclick={() => escolher(() => conta.sair())}><Icone nome="sair" />Sair</button>
{/if}

<style>
  .quem { display: grid; gap: 1px; padding: 8px 10px 10px; margin-bottom: 6px; border-bottom: 1px solid var(--line); }
  .quem small { color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
</style>
