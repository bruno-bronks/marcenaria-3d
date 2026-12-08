<script lang="ts">
  import Icone from "./Icone.svelte";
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
    <p>Seus projetos ficam só neste navegador. <span class="longo"><b>Entre</b> para salvar na nuvem, abrir em outros computadores e exportar.</span></p>
    <button class="btn pri sm entrar" type="button" onclick={() => conta.entrar()}>Entrar</button>
    <a class="btn sm" href="/cadastro">Criar conta da marcenaria</a>
    <button class="btn ghost sm fechar" type="button" aria-label="Fechar aviso de demonstração" onclick={fechar}><Icone nome="fechar" tamanho={18} /></button>
  </div>
{/if}

<style>
  .demo { position: relative; display: flex; align-items: center; gap: 4px 10px; flex-wrap: wrap; padding: 8px 52px 8px 12px; border-bottom: 1px solid var(--line); background: var(--bg); font-size: 13px; line-height: 1.35; }
  .demo p { margin: 0; flex: 1 1 100%; }
  .demo a.btn { text-decoration: none; color: inherit; }
  .fechar { position: absolute; top: 2px; right: 4px; justify-content: center; min-width: 44px; min-height: 44px; }
  /* Compacta: "Entrar" já está na barra, logo acima; aqui ele só empurraria o 3D para baixo. */
  .entrar, .selo, .longo { display: none; }
  .selo { font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 2px 8px; border-radius: 999px;
    background: var(--pencil); color: var(--pencil-ink); }
  @media (min-width: 768px) {
    .demo { flex-wrap: nowrap; padding: 6px 14px; font-size: 14px; }
    .demo p { flex: 1; min-width: 0; }
    .entrar { display: inline-flex; }
    .selo, .longo { display: inline; }
    .fechar { position: static; min-width: 38px; min-height: 38px; }
  }
</style>
