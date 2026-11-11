<script lang="ts">
  import type { Conta } from "../lib/conta.svelte";

  let { conta }: { conta: Conta } = $props();

  const CHAVE = "esquadro:aviso-demonstracao-fechado";
  const lerFechado = () => { try { return sessionStorage.getItem(CHAVE) === "1"; } catch { return false; } };
  let fechado = $state(lerFechado());

  function fechar() {
    fechado = true;
    try { sessionStorage.setItem(CHAVE, "1"); } catch { /* armazenamento bloqueado: some só nesta visita */ }
  }
</script>

{#if conta.demonstracao && !fechado}
  <div class="demo" role="region" aria-label="Modo demonstração">
    <span class="selo">Demonstração</span>
    <p>Seus projetos ficam só neste navegador. <b>Entre</b> para salvar na nuvem, abrir em outros computadores e exportar.</p>
    <button class="btn pri sm" type="button" onclick={() => conta.entrar()}>Entrar</button>
    <a class="btn sm" href="/cadastro">Criar conta da marcenaria</a>
    <button class="btn ghost sm" type="button" aria-label="Fechar aviso de demonstração" onclick={fechar}>✕</button>
  </div>
{/if}

<style>
  .demo { flex-basis: 100%; display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
    margin: 2px -14px -8px; padding: 6px 14px; border-top: 1px solid var(--line); background: var(--bg); font-size: 14px; }
  .demo p { margin: 0; flex: 1; min-width: 220px; }
  .demo a.btn { text-decoration: none; }
  .selo { font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 2px 8px; border-radius: 999px;
    background: var(--pencil); color: var(--ink); }
</style>
